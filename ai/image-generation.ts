import { once } from "node:events";
import { setTimeout as sleep } from "node:timers/promises";
import { APIConnectionError, APIError } from "openai";
import type { ImagesResponse } from "openai/resources/images";
import sharp from "sharp";

import { sniffImageType } from "../lib/assets.ts";
import type { RequestTraceLogger } from "./trace-logger.server.ts";
import { imageModel, metaClient } from "./config.ts";

/** A rate limit clears with time, so a failed image is tried again after this long. */
const CAPACITY_RETRY_MS = 30_000;
/** How many times an image waits and is tried again before it is reported as failed. */
const CAPACITY_RETRIES = 4;

function objectValue(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};
}

/** Returns true only for provider capacity/rate-limit failures worth waiting out. */
export function isModelCapacityError(error: unknown, depth = 0): boolean {
  if (depth > 4) return false;
  const record = objectValue(error);
  const statusCode = record.statusCode ?? record.status;
  if (statusCode === 429) return true;

  const message =
    typeof record.message === "string"
      ? record.message
      : typeof error === "string"
        ? error
        : "";
  if (
    /\b(?:429|resource exhausted|resource has been exhausted|quota)\b/i.test(
      message,
    )
  ) {
    return true;
  }

  return record.cause !== undefined
    ? isModelCapacityError(record.cause, depth + 1)
    : false;
}

const imageRequestTimeoutMs = 180_000;
const imageConcurrency = 6;
const transientRetryMs = 2_000;

const slots = new EventTarget();
let active = 0;
/** Until when no request starts after the provider reported a rate limit. */
let coolUntil = 0;

type ImageRequest = {
  prompt: string | { text: string; images: Uint8Array[] };
  aspectRatio?: `${number}:${number}`;
  abortSignal: AbortSignal;
};
type ImageTrace = Pick<RequestTraceLogger, "write">;

/** The model takes its aspect ratio from a pixel size and picks the real dimensions itself. */
function sizeFor(aspectRatio: ImageRequest["aspectRatio"]) {
  if (!aspectRatio) return undefined;
  const [width, height] = aspectRatio.split(":").map(Number);
  const scale = 1536 / Math.max(width, height);
  return `${Math.round(width * scale)}x${Math.round(height * scale)}` as const;
}

/** The types the image model reads and writes; anything else is converted to PNG first. */
function imageMediaType(
  bytes: Uint8Array,
): "image/png" | "image/jpeg" | "image/webp" | undefined {
  const type = sniffImageType(bytes);
  return type === "image/gif" ? undefined : type;
}

class EmptyImageError extends Error {}

async function createImage(
  prompt: ImageRequest["prompt"],
  size: string | undefined,
  signal: AbortSignal,
) {
  const client = metaClient();
  const options = { maxRetries: 0, signal };
  let response: ImagesResponse;
  if (typeof prompt === "string" || prompt.images.length === 0) {
    response = await client.images.generate(
      {
        model: imageModel,
        prompt: typeof prompt === "string" ? prompt : prompt.text,
        output_format: "webp",
        size,
      },
      options,
    );
  } else {
    // The SDK's convenience method encodes arrays as image[]. Meta expects indexed fields.
    const body = new FormData();
    body.set("model", imageModel);
    body.set("prompt", prompt.text);
    body.set("output_format", "webp");
    if (size) body.set("size", size);
    for (const [index, bytes] of prompt.images.entries()) {
      const detectedType = imageMediaType(bytes);
      const source = detectedType
        ? bytes
        : await sharp(bytes).rotate().png().toBuffer();
      signal.throwIfAborted();
      const field = prompt.images.length === 1 ? "image" : `image[${index}]`;
      const mediaType = detectedType ?? "image/png";
      body.append(
        field,
        new Blob([Uint8Array.from(source)], { type: mediaType }),
        `source-${index}.${mediaType.split("/")[1]}`,
      );
    }
    response = await client.post<ImagesResponse>("/images/edits", {
      ...options,
      body,
    });
  }
  const image = response.data?.[0];
  if (!image) throw new EmptyImageError("Meta returned no generated image");
  let uint8Array: Uint8Array;
  if (image.b64_json) {
    uint8Array = new Uint8Array(Buffer.from(image.b64_json, "base64"));
  } else if (image.url) {
    const download = await fetch(image.url, { signal });
    if (!download.ok)
      throw new EmptyImageError(
        `Could not download the generated image (${download.status})`,
      );
    uint8Array = new Uint8Array(await download.arrayBuffer());
  } else {
    throw new EmptyImageError("Meta returned an empty generated image");
  }
  const mediaType = imageMediaType(uint8Array);
  if (!mediaType) throw new EmptyImageError("Meta returned no supported image");
  return { bytes: uint8Array, mediaType };
}

/** One request. A batch shares a fixed number of slots, and nothing starts while a rate limit is resting. */
async function requestImage(
  { prompt, aspectRatio, abortSignal }: ImageRequest,
  assetIndex: number,
  attempt: number,
  logger?: ImageTrace,
) {
  for (;;) {
    const restMs = coolUntil - Date.now();
    if (restMs > 0) await sleep(restMs, undefined, { signal: abortSignal });
    else if (active >= imageConcurrency)
      await once(slots, "release", { signal: abortSignal });
    else break;
  }
  abortSignal.throwIfAborted();
  active++;

  try {
    await logger?.write("model.image_started", {
      modelId: imageModel,
      assetIndex,
      attempt,
    });
    const deadline = AbortSignal.timeout(imageRequestTimeoutMs);
    try {
      return await createImage(
        prompt,
        sizeFor(aspectRatio),
        AbortSignal.any([abortSignal, deadline]),
      );
    } catch (error) {
      abortSignal.throwIfAborted();
      deadline.throwIfAborted();
      // Set the cooldown before waking workers waiting for a slot.
      if (isModelCapacityError(error))
        coolUntil = Date.now() + CAPACITY_RETRY_MS;
      throw error;
    }
  } finally {
    active--;
    slots.dispatchEvent(new Event("release"));
  }
}

function isTransientFailure(error: unknown) {
  return (
    error instanceof EmptyImageError ||
    error instanceof APIConnectionError ||
    (error instanceof Error && error.name === "TimeoutError") ||
    (error instanceof APIError &&
      (error.status === 408 ||
        error.status === 409 ||
        (error.status ?? 0) >= 500))
  );
}

/**
 * Generates one image. A rate limit rests every image before this one is tried
 * again, because it clears with time and not with fast retries. A timeout, an
 * empty response or a server error is tried once more.
 */
export async function generateProjectImage(
  request: ImageRequest,
  assetIndex: number,
  logger?: ImageTrace,
) {
  let rateLimits = 0;
  let failures = 0;
  for (let attempt = 0; ; attempt++) {
    try {
      return await requestImage(request, assetIndex, attempt, logger);
    } catch (error) {
      request.abortSignal.throwIfAborted();
      if (isModelCapacityError(error)) {
        if (rateLimits++ >= CAPACITY_RETRIES) throw error;
        await logger?.write("model.capacity_backoff", {
          modelId: imageModel,
          assetIndex,
          attempt,
          delayMs: CAPACITY_RETRY_MS,
        });
      } else {
        if (!isTransientFailure(error) || failures++ >= 1) throw error;
        await logger?.write("model.image_retry", {
          modelId: imageModel,
          assetIndex,
          attempt,
          error,
        });
        await sleep(transientRetryMs, undefined, {
          signal: request.abortSignal,
        });
      }
    }
  }
}
