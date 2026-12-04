import "server-only";

import { randomUUID } from "node:crypto";

import { AssetSource, AssetStatus } from "@/generated/prisma/enums";
import type { Asset } from "@/generated/prisma/client";
import {
  getAssetIdFromUrl,
  getAssetUrl,
  isSupportedChatAttachmentType,
  MAX_CHAT_ATTACHMENT_SIZE,
  MAX_CHAT_ATTACHMENTS,
  MAX_CHAT_ATTACHMENTS_SIZE,
  type SupportedChatAttachmentType,
} from "@/lib/assets";
import type { ProjectChatMessage } from "@/lib/project-chat/protocol";
import prisma from "@/lib/prisma";
import {
  createAssetObjectKey,
  createAssetUploadUrl,
  deleteStoredObjects,
  validateStoredAttachment,
} from "@/lib/storage";

const staleAfterMs = 24 * 60 * 60 * 1_000;

export async function discardProjectUpload(
  asset: Pick<Asset, "id" | "projectId" | "objectKey" | "status" | "updatedAt">,
) {
  const where = {
    id: asset.id,
    projectId: asset.projectId,
    source: AssetSource.UPLOAD,
    claimedAt: null,
  };
  const reserved = await prisma.asset.updateMany({
    where: { ...where, status: asset.status, updatedAt: asset.updatedAt },
    data: { status: AssetStatus.DELETING },
  });
  if (!reserved.count) return false;
  try {
    await deleteStoredObjects([asset.objectKey]);
  } catch (error) {
    await prisma.asset
      .updateMany({
        where: { ...where, status: AssetStatus.DELETING },
        data: { status: AssetStatus.FAILED },
      })
      .catch(() => undefined);
    throw error;
  }
  await prisma.asset.deleteMany({
    where: { ...where, status: AssetStatus.DELETING },
  });
  return true;
}

export async function expireProjectUploads(projectId: string) {
  const assets = await prisma.asset.findMany({
    where: {
      projectId,
      source: AssetSource.UPLOAD,
      claimedAt: null,
      updatedAt: { lt: new Date(Date.now() - staleAfterMs) },
    },
    orderBy: { updatedAt: "asc" },
    take: 8,
    select: {
      id: true,
      projectId: true,
      objectKey: true,
      status: true,
      updatedAt: true,
    },
  });
  await Promise.allSettled(assets.map(discardProjectUpload));
}

type UploadRequest = {
  filename: string;
  mediaType: SupportedChatAttachmentType;
  size: number;
};

/** Reserves pending assets and returns a signed upload URL for each. */
export async function createProjectUploads(
  projectId: string,
  files: UploadRequest[],
) {
  const assets = files.map((file) => {
    const id = randomUUID();
    return {
      ...file,
      id,
      objectKey: createAssetObjectKey(projectId, id, file.mediaType),
    };
  });
  const uploadUrls = await Promise.all(
    assets.map((asset) =>
      createAssetUploadUrl(asset.objectKey, asset.mediaType, asset.size),
    ),
  );
  await prisma.asset.createMany({
    data: assets.map(({ id, objectKey, filename, mediaType, size }) => ({
      id,
      projectId,
      objectKey,
      filename,
      mediaType,
      size,
    })),
  });
  return assets.map((asset, index) => ({
    id: asset.id,
    uploadUrl: uploadUrls[index],
    headers: { "Content-Type": asset.mediaType },
  }));
}

/**
 * Checks each uploaded object against what was reserved (type signature, size, total size) and marks
 * the assets ready. Returns null, marking bad uploads failed, when any of them does not match.
 */
export async function finalizeProjectUploads(
  projectId: string,
  assetIds: string[],
) {
  const requested = {
    id: { in: assetIds },
    projectId,
    source: AssetSource.UPLOAD,
  };
  const assets = await prisma.asset.findMany({
    where: {
      ...requested,
      status: { in: [AssetStatus.PENDING, AssetStatus.READY] },
    },
    select: {
      id: true,
      objectKey: true,
      filename: true,
      mediaType: true,
      size: true,
      status: true,
    },
  });
  if (
    assets.length !== assetIds.length ||
    assets.reduce((total, asset) => total + asset.size, 0) >
      MAX_CHAT_ATTACHMENTS_SIZE
  ) {
    return null;
  }

  const pending = assets.filter(
    (asset) => asset.status === AssetStatus.PENDING,
  );
  const checked = await Promise.all(
    pending.map(async ({ id, objectKey, mediaType, size }) => {
      const stored = await validateStoredAttachment(objectKey, mediaType);
      return stored?.size === size && size <= MAX_CHAT_ATTACHMENT_SIZE
        ? null
        : id;
    }),
  );
  const failedIds = checked.filter((id) => id !== null);
  const unclaimed = {
    projectId,
    source: AssetSource.UPLOAD,
    status: AssetStatus.PENDING,
    claimedAt: null,
  };
  if (failedIds.length) {
    await prisma.asset.updateMany({
      where: { ...unclaimed, id: { in: failedIds } },
      data: { status: AssetStatus.FAILED },
    });
    return null;
  }

  if (pending.length) {
    await prisma.$transaction(async (tx) => {
      const updated = await tx.asset.updateMany({
        where: { ...unclaimed, id: { in: pending.map(({ id }) => id) } },
        data: { status: AssetStatus.READY },
      });
      if (updated.count === pending.length) return;
      // A concurrent finalize can already have made some of the same uploads ready.
      const ready = await tx.asset.count({
        where: { ...requested, status: AssetStatus.READY },
      });
      if (ready !== assetIds.length)
        throw new Error("Attachments are no longer available");
    });
  }

  const byId = new Map(assets.map((asset) => [asset.id, asset]));
  return assetIds.map((id) => {
    const { filename, mediaType, size } = byId.get(id)!;
    return {
      type: "file" as const,
      filename,
      mediaType,
      url: getAssetUrl(id),
      size,
    };
  });
}

/** A submitted message's attachments, checked against this project's ready uploads and described as stored. */
export async function normalizeSubmittedMessageAssets(
  projectId: string,
  message: ProjectChatMessage,
): Promise<ProjectChatMessage | null> {
  const fileParts = message.parts.filter((part) => part.type === "file");
  if (fileParts.length === 0) return message;
  if (fileParts.length > MAX_CHAT_ATTACHMENTS) return null;

  const assetIds = fileParts.map((part) => getAssetIdFromUrl(part.url));
  if (
    assetIds.some((assetId) => !assetId) ||
    new Set(assetIds).size !== assetIds.length
  ) {
    return null;
  }

  const trustedAssetIds = assetIds as string[];
  const assets = await prisma.asset.findMany({
    where: {
      id: { in: trustedAssetIds },
      projectId,
      status: AssetStatus.READY,
    },
    select: {
      id: true,
      filename: true,
      mediaType: true,
      size: true,
    },
  });

  if (
    assets.length !== trustedAssetIds.length ||
    assets.some((asset) => !isSupportedChatAttachmentType(asset.mediaType)) ||
    assets.reduce((total, asset) => total + asset.size, 0) >
      MAX_CHAT_ATTACHMENTS_SIZE
  ) {
    return null;
  }

  const assetById = new Map(assets.map((asset) => [asset.id, asset]));
  return {
    ...message,
    parts: message.parts.map((part) => {
      if (part.type !== "file") return part;

      const assetId = getAssetIdFromUrl(part.url)!;
      const asset = assetById.get(assetId)!;
      return {
        ...part,
        url: getAssetUrl(asset.id),
        filename: asset.filename,
        mediaType: asset.mediaType,
        size: asset.size,
      };
    }),
  };
}
