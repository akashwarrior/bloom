import "server-only";

import {
  DeleteObjectsCommand,
  GetObjectCommand,
  HeadObjectCommand,
  PutObjectCommand,
  S3Client,
} from "@aws-sdk/client-s3";
import { getSignedUrl } from "@aws-sdk/s3-request-presigner";
import {
  type SupportedChatAttachmentType,
  IMAGE_FILE_EXTENSIONS,
  isSupportedChatAttachmentType,
  sniffImageType,
} from "@/lib/assets";

const UPLOAD_URL_TTL_SECONDS = 5 * 60;
const DOWNLOAD_URL_TTL_SECONDS = 24 * 60 * 60;

const FILE_EXTENSIONS = { ...IMAGE_FILE_EXTENSIONS, "text/plain": "txt" };

const globalForStorage = globalThis as typeof globalThis & {
  bloomStorage?: { bucket: string; client: S3Client };
};

function storage() {
  if (globalForStorage.bloomStorage) return globalForStorage.bloomStorage;

  const {
    S3_BUCKET: bucket = "project-assets",
    S3_ENDPOINT: endpoint,
    S3_REGION: region = "us-east-1",
    S3_ACCESS_KEY_ID: accessKeyId,
    S3_SECRET_ACCESS_KEY: secretAccessKey,
  } = process.env;
  if (!bucket || !endpoint || !region || !accessKeyId || !secretAccessKey) {
    const missing = Object.entries({
      S3_BUCKET: bucket,
      S3_ENDPOINT: endpoint,
      S3_REGION: region,
      S3_ACCESS_KEY_ID: accessKeyId,
      S3_SECRET_ACCESS_KEY: secretAccessKey,
    }).flatMap(([key, value]) => (value ? [] : [key]));
    throw new Error(
      `Missing object storage configuration: ${missing.join(", ")}`,
    );
  }

  const client = new S3Client({
    endpoint,
    region,
    forcePathStyle: true,
    requestChecksumCalculation: "WHEN_REQUIRED",
    credentials: { accessKeyId, secretAccessKey },
  });
  return (globalForStorage.bloomStorage = { bucket, client });
}

export function createAssetObjectKey(
  projectId: string,
  assetId: string,
  mediaType: keyof typeof FILE_EXTENSIONS,
) {
  return `${projectId}/${assetId}.${FILE_EXTENSIONS[mediaType]}`;
}

export async function createAssetUploadUrl(
  objectKey: string,
  mediaType: SupportedChatAttachmentType,
  size: number,
) {
  const { bucket, client } = storage();

  return getSignedUrl(
    client,
    new PutObjectCommand({
      Bucket: bucket,
      Key: objectKey,
      ContentType: mediaType,
      ContentLength: size,
    }),
    { expiresIn: UPLOAD_URL_TTL_SECONDS },
  );
}

export async function createAssetDownloadUrl(
  objectKey: string,
): Promise<string> {
  const { bucket, client } = storage();
  return getSignedUrl(
    client,
    new GetObjectCommand({
      Bucket: bucket,
      Key: objectKey,
    }),
    { expiresIn: DOWNLOAD_URL_TTL_SECONDS },
  );
}

export function createProjectFileObjectKey(projectId: string, sha256: string) {
  return `project-files/${projectId}/blobs/${sha256}`;
}

export async function putStoredObject(
  objectKey: string,
  content: string | Uint8Array,
  mediaType: string,
) {
  const { bucket, client } = storage();
  await client.send(
    new PutObjectCommand({
      Bucket: bucket,
      Key: objectKey,
      Body: content,
      ContentType: mediaType,
      ContentLength: Buffer.byteLength(content),
    }),
  );
}

async function getObjectBody(objectKey: string, range?: string) {
  const { bucket, client } = storage();
  const { Body } = await client.send(
    new GetObjectCommand({ Bucket: bucket, Key: objectKey, Range: range }),
  );
  return Body;
}

export async function getProjectFile(
  objectKey: string,
  encoding: "utf-8" | "base64" = "utf-8",
) {
  const body = await getObjectBody(objectKey);
  if (!body) throw new Error("Project file has no content");
  return body.transformToString(encoding);
}

export async function validateStoredAttachment(
  objectKey: string,
  expectedMediaType: string,
) {
  if (!isSupportedChatAttachmentType(expectedMediaType)) return null;
  const { bucket, client } = storage();
  const head = await client.send(
    new HeadObjectCommand({
      Bucket: bucket,
      Key: objectKey,
    }),
  );

  const mediaType = head.ContentType?.split(";", 1)[0]?.toLowerCase();
  const size = head.ContentLength;
  if (!size || mediaType !== expectedMediaType) {
    return null;
  }

  if (expectedMediaType === "text/plain") {
    return { size };
  }

  const body = await getObjectBody(objectKey, "bytes=0-15");
  const bytes = await body?.transformToByteArray();

  if (!bytes || sniffImageType(bytes) !== expectedMediaType) {
    return null;
  }

  return { size };
}

export async function deleteStoredObjects(objectKeys: string[]) {
  if (objectKeys.length === 0) return;

  const { bucket, client } = storage();

  const batches: string[][] = [];
  for (let index = 0; index < objectKeys.length; index += 1000) {
    batches.push(objectKeys.slice(index, index + 1000));
  }

  const results = await Promise.all(
    batches.map((batch) =>
      client.send(
        new DeleteObjectsCommand({
          Bucket: bucket,
          Delete: {
            Objects: batch.map((Key) => ({ Key })),
            Quiet: true,
          },
        }),
      ),
    ),
  );

  for (const result of results) {
    if (result.Errors && result.Errors.length > 0) {
      throw new Error("Object storage failed to delete one or more assets");
    }
  }
}

export async function getAssetObjectBytes(objectKey: string) {
  const body = await getObjectBody(objectKey);
  if (!body) throw new Error("Stored asset has no content");
  return body.transformToByteArray();
}
