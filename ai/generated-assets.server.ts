import "server-only";

import { createHash, randomUUID } from "node:crypto";

import { AssetSource, AssetStatus } from "@/generated/prisma/enums";
import {
  getAssetIdFromUrl,
  getAssetUrl,
  IMAGE_FILE_EXTENSIONS,
  MAX_CHAT_ATTACHMENT_SIZE,
} from "@/lib/assets";
import prisma from "@/lib/prisma";
import {
  createAssetObjectKey,
  deleteStoredObjects,
  getAssetObjectBytes,
  putStoredObject,
} from "@/lib/storage";

const PROJECT_GENERATED_ASSET_DIRECTORY = "bloom-generated-assets";
const readyImages = {
  status: AssetStatus.READY,
  mediaType: { in: Object.keys(IMAGE_FILE_EXTENSIONS) },
};
const CAPTURE_FILENAME = /^(?:current-preview-|public-reference-|reference-)/;

export type ProjectGeneratedImageMediaType = keyof typeof IMAGE_FILE_EXTENSIONS;

function isProjectGeneratedImageMediaType(
  mediaType: string,
): mediaType is ProjectGeneratedImageMediaType {
  return Object.hasOwn(IMAGE_FILE_EXTENSIONS, mediaType);
}

function projectImagePath(
  assetId: string,
  mediaType: ProjectGeneratedImageMediaType,
) {
  const filename = `${assetId}.${IMAGE_FILE_EXTENSIONS[mediaType]}`;
  return `/${PROJECT_GENERATED_ASSET_DIRECTORY}/${filename}`;
}

function projectImage(
  assetId: string,
  mediaType: ProjectGeneratedImageMediaType,
) {
  return {
    assetId,
    previewUrl: getAssetUrl(assetId),
    localPath: projectImagePath(assetId, mediaType),
  };
}

type GeneratedImageInput = {
  projectId: string;
  filename: string;
  mediaType: ProjectGeneratedImageMediaType;
  bytes: Uint8Array;
  cacheKey?: string;
};

export async function storeGeneratedImageAsset({
  projectId,
  filename,
  mediaType,
  bytes,
  cacheKey,
}: GeneratedImageInput) {
  if (bytes.byteLength === 0 || bytes.byteLength > MAX_CHAT_ATTACHMENT_SIZE) {
    throw new Error("Generated image exceeds the supported asset size");
  }

  const id = randomUUID();
  const objectKey = createAssetObjectKey(projectId, id, mediaType);
  await putStoredObject(objectKey, bytes, mediaType);

  try {
    await prisma.asset.create({
      data: {
        id,
        projectId,
        objectKey,
        filename,
        mediaType,
        size: bytes.byteLength,
        source: AssetSource.GENERATED,
        status: AssetStatus.READY,
        claimedAt: new Date(),
        cacheKey,
      },
    });
  } catch (error) {
    await deleteStoredObjects([objectKey]).catch(() => undefined);
    throw error;
  }

  return { id, url: getAssetUrl(id) };
}

export async function findGeneratedProjectAsset({
  projectId,
  cacheKey,
}: {
  projectId: string;
  cacheKey: string;
}) {
  const asset = await prisma.asset.findFirst({
    where: {
      projectId,
      source: AssetSource.GENERATED,
      status: AssetStatus.READY,
      cacheKey,
    },
    orderBy: { createdAt: "desc" },
    select: { id: true, mediaType: true },
  });

  if (!asset || !isProjectGeneratedImageMediaType(asset.mediaType)) return null;
  return projectImage(asset.id, asset.mediaType);
}

export async function storeGeneratedProjectAsset({
  projectId,
  cacheKey,
  suggestedName,
  mediaType,
  bytes,
}: {
  projectId: string;
  cacheKey: string;
  suggestedName: string;
  mediaType: ProjectGeneratedImageMediaType;
  bytes: Uint8Array;
}) {
  if (!/^[a-f0-9]{24}$/.test(cacheKey)) {
    throw new Error("Generated asset cache key is invalid");
  }

  const stored = await storeGeneratedImageAsset({
    projectId,
    filename: `${suggestedName}.${IMAGE_FILE_EXTENSIONS[mediaType]}`,
    mediaType,
    bytes,
    cacheKey,
  });

  return projectImage(stored.id, mediaType);
}

/** Install only the originals selected for public display, using the same durable paths as generated art. */
export async function reuseUploadedArtwork(
  projectId: string,
  source: {
    assetId: string;
    name: string;
    mediaType: string;
  },
) {
  if (!isProjectGeneratedImageMediaType(source.mediaType)) {
    throw new Error("Unsupported image attachment");
  }
  const cacheKey = createHash("sha256")
    .update("placed-upload:" + source.assetId)
    .digest("hex")
    .slice(0, 24);
  const cached = await findGeneratedProjectAsset({ projectId, cacheKey });
  if (cached) return cached;
  const upload = await prisma.asset.findFirst({
    where: { id: source.assetId, projectId, ...readyImages },
    select: { objectKey: true },
  });
  if (!upload)
    throw new ProjectImageNotFoundError("The attached image is unavailable");
  return storeGeneratedProjectAsset({
    projectId,
    cacheKey,
    suggestedName: source.name.replace(/\.[^.]+$/, ""),
    mediaType: source.mediaType,
    bytes: await getAssetObjectBytes(upload.objectKey),
  });
}

/** Ready artwork and its paths for resolving image references. */
export async function projectImageIndex(projectId: string) {
  const assets = await prisma.asset.findMany({
    where: { projectId, ...readyImages },
    orderBy: { createdAt: "asc" },
    select: {
      id: true,
      filename: true,
      mediaType: true,
      source: true,
      cacheKey: true,
    },
  });
  return assets
    .filter(({ filename }) => !CAPTURE_FILENAME.test(filename))
    .map(({ id, filename, source, cacheKey, mediaType }) => {
      const localPath =
        source === AssetSource.GENERATED &&
        cacheKey &&
        isProjectGeneratedImageMediaType(mediaType)
          ? projectImagePath(id, mediaType)
          : undefined;
      return {
        assetId: id,
        name: filename,
        url: getAssetUrl(id),
        ...(localPath ? { localPath } : {}),
      };
    });
}

export async function generatedProjectRuntimeFiles(
  projectId: string,
  assetIds?: string[],
) {
  const assets = await prisma.asset.findMany({
    where: {
      projectId,
      ...readyImages,
      ...(assetIds ? { id: { in: assetIds } } : {}),
      source: AssetSource.GENERATED,
      cacheKey: { not: null },
    },
    orderBy: { createdAt: "asc" },
    select: {
      id: true,
      objectKey: true,
      mediaType: true,
    },
  });

  const files = assets.flatMap(({ id, objectKey, mediaType }) => {
    if (!isProjectGeneratedImageMediaType(mediaType)) return [];
    const path = `public${projectImagePath(id, mediaType)}`;
    return [
      getAssetObjectBytes(objectKey).then((bytes) => ({
        path,
        content: Buffer.from(bytes).toString("base64"),
        encoding: "base64" as const,
      })),
    ];
  });
  return Promise.all(files);
}

export class ProjectImageNotFoundError extends Error {
  override name = "ProjectImageNotFoundError";
}

export async function resolveGeneratedImageForModel(
  projectId: string,
  assetUrl: string,
  allowUploadedImage = false,
) {
  const assetId = getAssetIdFromUrl(assetUrl);
  if (!assetId)
    throw new ProjectImageNotFoundError(
      "Generated image has an invalid asset URL",
    );

  const asset = await prisma.asset.findFirst({
    where: {
      id: assetId,
      projectId,
      source: allowUploadedImage ? undefined : AssetSource.GENERATED,
      ...readyImages,
    },
    select: {
      objectKey: true,
      filename: true,
      mediaType: true,
    },
  });

  if (!asset)
    throw new ProjectImageNotFoundError("Generated image is unavailable");

  return {
    assetId,
    filename: asset.filename,
    mediaType: asset.mediaType,
    data: await getAssetObjectBytes(asset.objectKey),
  };
}
