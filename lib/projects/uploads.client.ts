"use client";

import { z } from "zod";

import { getAssetIdFromUrl, type ChatFilePart } from "@/lib/assets";

const preparedUploadSchema = z.object({
  assets: z.array(
    z.object({
      id: z.string(),
      uploadUrl: z.string().refine((url) => URL.canParse(url)),
      headers: z.record(z.string(), z.string()),
    }),
  ),
});

const finalizedUploadSchema = z.object({
  files: z.array(
    z.object({
      type: z.literal("file"),
      filename: z.string(),
      mediaType: z.string(),
      url: z.string(),
      size: z.number().nonnegative().optional(),
    }),
  ),
});

type UploadProjectAssetsOptions = {
  signal?: AbortSignal;
  onProgress?: (progress: number) => void;
};

async function discardAsset(projectId: string, assetId: string) {
  const response = await fetch(`/api/projects/${projectId}/assets/${assetId}`, {
    method: "DELETE",
    keepalive: true,
  });
  if (!response.ok && response.status !== 404) {
    throw new Error("Failed to discard attachment");
  }
}

function uploadWithProgress(
  url: string,
  headers: Record<string, string>,
  file: File,
  signal: AbortSignal | undefined,
  onProgress: (loaded: number) => void,
): Promise<void> {
  return new Promise((resolve, reject) => {
    const request = new XMLHttpRequest();
    let settled = false;

    const finish = (callback: () => void) => {
      if (settled) return;
      settled = true;
      signal?.removeEventListener("abort", abort);
      callback();
    };
    const abort = () => {
      request.abort();
      finish(() => reject(new DOMException("Upload aborted", "AbortError")));
    };

    request.open("PUT", url);
    for (const [name, value] of Object.entries(headers)) {
      request.setRequestHeader(name, value);
    }
    request.upload.onprogress = (event) => {
      if (settled || !event.lengthComputable) return;
      onProgress(event.loaded);
    };
    request.onload = () => {
      if (request.status >= 200 && request.status < 300) {
        finish(resolve);
      } else {
        finish(() =>
          reject(new Error(`Attachment upload failed (${request.status})`)),
        );
      }
    };
    request.onerror = () => {
      finish(() => reject(new Error("Failed to upload attachments")));
    };
    request.onabort = () => {
      finish(() => reject(new DOMException("Upload aborted", "AbortError")));
    };

    if (signal?.aborted) {
      finish(() => reject(new DOMException("Upload aborted", "AbortError")));
      return;
    }

    signal?.addEventListener("abort", abort, { once: true });
    request.send(file);
  });
}

export async function discardProjectAsset(
  projectId: string,
  file: ChatFilePart,
) {
  const assetId = getAssetIdFromUrl(file.url);
  if (assetId) await discardAsset(projectId, assetId);
}

export async function uploadProjectAssets(
  projectId: string,
  files: File[],
  { signal, onProgress }: UploadProjectAssetsOptions = {},
): Promise<ChatFilePart[]> {
  const createResponse = await fetch(`/api/projects/${projectId}/assets`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      files: files.map((file) => ({
        filename: file.name,
        mediaType: file.type,
        size: file.size,
      })),
    }),
    signal,
  });

  if (!createResponse.ok) {
    throw new Error("Failed to prepare attachments");
  }

  const prepared = preparedUploadSchema.safeParse(
    await createResponse.json().catch(() => undefined),
  );
  if (!prepared.success) {
    throw new Error("Invalid attachment upload response");
  }

  const { assets } = prepared.data;
  const assetIds = assets.map(({ id }) => id);
  const loadedBytes = files.map(() => 0);
  const totalBytes = files.reduce((total, file) => total + file.size, 0);
  const reportProgress = () => {
    if (!onProgress || totalBytes <= 0) return;
    const loaded = loadedBytes.reduce((total, bytes) => total + bytes, 0);
    onProgress(Math.min(99, Math.round((loaded / totalBytes) * 100)));
  };
  let completed = false;

  try {
    if (assets.length !== files.length)
      throw new Error("Invalid attachment upload response");
    const uploadResults = await Promise.allSettled(
      assets.map((asset, index) =>
        uploadWithProgress(
          asset.uploadUrl,
          asset.headers,
          files[index],
          signal,
          (loaded) => {
            loadedBytes[index] = loaded;
            reportProgress();
          },
        ),
      ),
    );

    if (uploadResults.some((result) => result.status === "rejected")) {
      throw new Error("Failed to upload attachments");
    }

    const finalizeResponse = await fetch(`/api/projects/${projectId}/assets`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ assetIds }),
      signal,
    });

    if (!finalizeResponse.ok) {
      throw new Error("Failed to finalize attachments");
    }

    const finalized = finalizedUploadSchema.safeParse(
      await finalizeResponse.json().catch(() => undefined),
    );
    if (
      !finalized.success ||
      finalized.data.files.length !== files.length ||
      finalized.data.files.some(
        (file, index) => getAssetIdFromUrl(file.url) !== assets[index].id,
      )
    ) {
      throw new Error("Invalid finalized attachment response");
    }

    onProgress?.(100);
    completed = true;
    return finalized.data.files;
  } finally {
    if (!completed) {
      await Promise.allSettled(
        assetIds.map((id) => discardAsset(projectId, id)),
      );
    }
  }
}
