import { createHash } from "node:crypto";
import sharp from "sharp";
import { z } from "zod";

import { themeColorEntries } from "@/ai/design/direction";
import {
  findGeneratedProjectAsset,
  ProjectImageNotFoundError,
  projectImageIndex,
  resolveGeneratedImageForModel,
  storeGeneratedProjectAsset,
  type ProjectGeneratedImageMediaType,
} from "@/ai/generated-assets.server";
import { generateProjectImage } from "@/ai/image-generation";
import { nearestImage } from "@/ai/image-references";
import type { ToolParams } from "@/ai/tools";
import { getAssetIdFromUrl } from "@/lib/assets";
import { materializeGeneratedProjectAssets } from "@/lib/runtime/runtime-service.server";

import type { FilePart, TextPart } from "@/ai/model/messages";
import { tool } from "./tool";
import { toolError, toolErrorSchema } from "./schemas";

export const MAX_ASSETS_PER_CALL = 10;

const assetNameSchema = z
  .string()
  .trim()
  .min(1)
  .max(61)
  .regex(/^[a-z0-9][a-z0-9-]*$/, "Use a kebab-case name such as hero-orbit.")
  .describe(
    "Short kebab-case filename stem, such as hero-orbit or pricing-texture. Unique within the batch.",
  );

const coordinate = z.number().int().min(0).max(1000);

const assetInputSchema = z.strictObject({
  name: assetNameSchema,
  crop: z
    .strictObject({
      left: coordinate,
      top: coordinate,
      right: coordinate,
      bottom: coordinate,
    })
    .nullable()
    .default(null)
    .describe(
      "Bounds around just the artwork in the source image, on a 0–1000 scale. Use null to generate an image.",
    ),
  reference_url: z
    .string()
    .startsWith("/api/assets/")
    .max(180)
    .nullable()
    .default(null)
    .describe(
      "Project image URL for a crop or visual reference. Use null for fresh artwork.",
    ),
  aspect_ratio: z
    .enum([
      "1:1",
      "2:3",
      "3:2",
      "3:4",
      "4:3",
      "4:5",
      "5:4",
      "9:16",
      "16:9",
      "21:9",
    ])
    .default("1:1")
    .describe("Aspect ratio for image generation. Defaults to square."),
  transparent: z
    .boolean()
    .default(false)
    .describe(
      "Request a transparent background for layering. Crops retain the source image's transparency.",
    ),
  placement_surface: z
    .string()
    .trim()
    .max(40)
    .nullable()
    .default(null)
    .describe(
      "DESIGN.md color name for a flat generated background, such as canvas. Use null for photos and full-bleed scenes.",
    ),
  prompt: z
    .string()
    .trim()
    .min(1)
    .max(4_000)
    .describe(
      "Brief one image with its subject, moment, viewpoint, framing, light, focus, and any space needed for text. Use the subject's real colors.",
    ),
});

export const generateAssetInputSchema = z.strictObject({
  assets: z
    .array(assetInputSchema)
    .min(1)
    .max(MAX_ASSETS_PER_CALL)
    .describe("Independent images and crops to process together."),
});

type AssetInput = z.infer<typeof assetInputSchema>;
type GenerateAssetInput = z.infer<typeof generateAssetInputSchema>;

/** Returns a human-readable reason when the batch is invalid. */
export function validateGenerateAssetInput(input: GenerateAssetInput) {
  const names = new Set<string>();
  for (const asset of input.assets) {
    if (names.has(asset.name)) {
      return `Asset names must be unique within a batch; "${asset.name}" appears more than once.`;
    }
    names.add(asset.name);
  }
  return null;
}

const generatedAssetSuccessSchema = z.object({
  status: z.literal("success"),
  name: z.string().min(1).max(61),
  url: z.string().startsWith("/api/assets/"),
  localPath: z.string().startsWith("/bloom-generated-assets/"),
});

const generatedAssetFailureSchema = z.strictObject({
  status: z.literal("error"),
  name: z.string().min(1).max(61),
  error: toolErrorSchema,
});

const generatedAssetResultSchema = z.discriminatedUnion("status", [
  generatedAssetSuccessSchema,
  generatedAssetFailureSchema,
]);

export const generateAssetOutputSchema = z.union([
  z.strictObject({ assets: z.array(generatedAssetResultSchema) }),
  z.strictObject({ error: toolErrorSchema }),
]);

type GeneratedAssetResult = z.infer<typeof generatedAssetResultSchema>;

type ModelAssetResult =
  | (Omit<Extract<GeneratedAssetResult, { status: "success" }>, "url"> & {
      assetId?: string;
    })
  | Extract<GeneratedAssetResult, { status: "error" }>;

/**
 * Model-facing result. The chat preview URL is dropped so it can never reach
 * site code; the project-local browser path stays available.
 */
export function buildModelAssetResult(
  asset: GeneratedAssetResult,
): ModelAssetResult {
  if (asset.status === "error") return asset;

  const assetId = getAssetIdFromUrl(asset.url);
  return {
    status: "success" as const,
    name: asset.name,
    ...(assetId ? { assetId } : {}),
    localPath: asset.localPath,
  };
}

export function generationPrompt(
  input: AssetInput,
  surfaceColor: string | null,
  artDirection: string | null = null,
) {
  const background = input.transparent
    ? "Isolate the subject on a transparent background for layering. If alpha is unavailable, use a plain uniform background. Never paint a checkerboard to represent transparency."
    : surfaceColor
      ? `Use a seamless, completely flat edge-to-edge solid background matching ${surfaceColor} with zero card border, vignette box, or inner picture frame so the subject blends invisibly onto the page.`
      : "Follow the requested background treatment edge-to-edge with zero decorative border or inner frame.";
  return [
    "Create one original production-ready website visual asset.",
    "Strictly visual artwork only: zero text, words, letters, callout labels, stickers, badges, watermarks, UI chrome, or decorative inner borders inside the image.",
    `Aspect ratio: ${input.aspect_ratio}. Follow the requested framing, subject position, lighting and negative space.`,
    background,
    artDirection && `Visual treatment: ${artDirection}`,
    input.prompt,
    input.reference_url &&
      "Preserve the referenced subject and any supplied branding. Render only the requested asset. Omit surrounding interface text and controls.",
  ]
    .filter(Boolean)
    .join("\n");
}

type ArtworkRegion = {
  left: number;
  top: number;
  right: number;
  bottom: number;
};

/** Coordinates are measured on the displayed image, including EXIF orientation. */
export async function cropArtwork(bytes: Uint8Array, region: ArtworkRegion) {
  const image = sharp(bytes).autoOrient();
  const {
    autoOrient: { width, height },
  } = await image.metadata();
  const left = Math.round((region.left * width) / 1000);
  const top = Math.round((region.top * height) / 1000);
  const right = Math.round((region.right * width) / 1000);
  const bottom = Math.round((region.bottom * height) / 1000);
  if (right <= left || bottom <= top)
    throw new Error("Artwork crop must have a positive width and height.");
  return image
    .extract({ left, top, width: right - left, height: bottom - top })
    .png()
    .toBuffer();
}

type AssetContext = Pick<
  ToolParams,
  "projectId" | "signal" | "logger" | "session"
>;

function referenceReader(projectId: string) {
  const references = new Map<
    string,
    ReturnType<typeof resolveGeneratedImageForModel>
  >();
  let imageIndex: ReturnType<typeof projectImageIndex> | undefined;

  return (url: string) => {
    const existing = references.get(url);
    if (existing) return existing;

    const pending = resolveGeneratedImageForModel(projectId, url, true).catch(
      async (error: unknown) => {
        if (!(error instanceof ProjectImageNotFoundError)) throw error;

        imageIndex ??= projectImageIndex(projectId).catch(() => []);
        const match = nearestImage(url, await imageIndex);
        const suggestion = match
          ? ` Try ${match.name} at \`${match.url}\`.`
          : "";
        throw new ProjectImageNotFoundError(
          `No project image matches \`${url}\`.${suggestion}`,
          { cause: error },
        );
      },
    );
    references.set(url, pending);
    return pending;
  };
}

function assetFailure(
  name: string,
  code: string,
  error: unknown,
  recovery: string,
): GeneratedAssetResult {
  return {
    status: "error",
    name,
    error: toolError(code, error, recovery),
  };
}

async function generateOneAsset(
  { projectId, signal, logger, session }: AssetContext,
  asset: AssetInput,
  assetIndex: number,
  readReference: ReturnType<typeof referenceReader>,
  colors: ReadonlyMap<string, string>,
): Promise<GeneratedAssetResult> {
  const {
    name,
    crop,
    placement_surface: surface,
    reference_url: sourceUrl,
  } = asset;

  try {
    signal.throwIfAborted();
    const color = surface ? (colors.get(surface)?.toUpperCase() ?? null) : null;
    const text = generationPrompt(
      asset,
      color,
      session.appliedDirection?.artworkTreatment ?? null,
    );
    const cacheKey = createHash("sha256")
      .update(JSON.stringify({ ...asset, prompt: text }))
      .digest("hex")
      .slice(0, 24);
    let generated = await findGeneratedProjectAsset({ projectId, cacheKey });
    const cached = generated !== null;
    if (!generated) {
      const reference = sourceUrl ? await readReference(sourceUrl) : null;
      let bytes: Uint8Array;
      let mediaType: ProjectGeneratedImageMediaType;

      if (crop) {
        if (!reference) {
          throw new Error(
            "Choose a source image before extracting its artwork.",
          );
        }
        bytes = await cropArtwork(reference.data, crop);
        mediaType = "image/png";
      } else {
        const image = await generateProjectImage(
          {
            prompt: reference ? { images: [reference.data], text } : text,
            aspectRatio: asset.aspect_ratio,
            abortSignal: signal,
          },
          assetIndex,
          logger,
        );
        ({ bytes, mediaType } = image);
      }

      signal.throwIfAborted();
      generated = await storeGeneratedProjectAsset({
        projectId,
        cacheKey,
        suggestedName: name,
        bytes,
        mediaType,
      });
    }

    await logger.write("generate_asset.completed", { assetIndex, cached });

    return {
      status: "success",
      name,
      url: generated.previewUrl,
      localPath: generated.localPath,
    };
  } catch (error) {
    signal.throwIfAborted();
    await logger.write("generate_asset.failed", { assetIndex, error });
    if (error instanceof ProjectImageNotFoundError) {
      return assetFailure(
        name,
        "ASSET_REFERENCE_NOT_FOUND",
        error,
        "Use a reference_url from designSite or webScrape, or use /api/assets/<assetId> for a generated image.",
      );
    }
    return assetFailure(
      name,
      "ASSET_GENERATION_FAILED",
      error,
      sourceUrl && !crop
        ? `If the source contains suitable artwork for "${name}", extract its region with crop. Otherwise reuse an existing photo or simplify the section.`
        : `Check the source and crop for "${name}", reuse a suitable existing asset, or simplify the section.`,
    );
  }
}

export function generateAsset(
  context: AssetContext & Pick<ToolParams, "write">,
) {
  const { projectId, signal, logger, write, session } = context;
  return tool({
    description:
      "Generate images in a batch or crop artwork from a project image. Request each distinct image once. Bloom applies the artwork treatment from DESIGN.md. Use placement_surface to match a flat page background. Insert each chosen image using its localPath as the image src or CSS URL. Build interface text and controls in code.",
    inputSchema: generateAssetInputSchema,
    outputSchema: generateAssetOutputSchema,
    execute: async (input, { toolCallId }) => {
      const problem = validateGenerateAssetInput(input);
      if (problem) {
        await logger.write("generate_asset.rejected", { detail: problem });
        return {
          error: toolError(
            "ASSET_BATCH_REJECTED",
            problem,
            "Resubmit with unique kebab-case names.",
          ),
        };
      }

      const total = input.assets.length;
      await logger.write("generate_asset.batch_started", { batchSize: total });
      const readReference = referenceReader(projectId);
      const direction = session.appliedDirection;
      const colors = new Map(
        direction ? themeColorEntries(direction.color) : [],
      );
      let processed = 0;
      const assets = await Promise.all(
        input.assets.map(async (asset, assetIndex) => {
          const result = await generateOneAsset(
            context,
            asset,
            assetIndex,
            readReference,
            colors,
          );
          write({
            type: "data-asset-progress",
            id: toolCallId,
            data: { toolCallId, processed: ++processed, total },
          });
          return result;
        }),
      );

      const assetIds = assets.flatMap((asset) =>
        asset.status === "success" ? (getAssetIdFromUrl(asset.url) ?? []) : [],
      );
      if (!assetIds.length) return { assets };

      try {
        await materializeGeneratedProjectAssets(projectId, assetIds, signal);
        return { assets };
      } catch (error) {
        signal.throwIfAborted();
        await logger.write("generate_asset.materialize_failed", { error });
        return {
          assets: assets.map((asset) => {
            if (asset.status === "error") return asset;
            return assetFailure(
              asset.name,
              "ASSET_MATERIALIZATION_FAILED",
              error,
              "The image was generated but could not be installed in the project runtime. Retry this batch to reuse cached images.",
            );
          }),
        };
      }
    },
    toModelOutput: async ({ input, output }) => {
      if ("error" in output) {
        return {
          type: "text" as const,
          value: JSON.stringify({ error: output.error }),
        };
      }

      const transparentNames = new Set(
        input.assets
          .filter((asset) => asset.transparent)
          .map((asset) => asset.name),
      );
      const previews = await Promise.all(
        output.assets.map(async (asset) => {
          const summary: Record<string, unknown> = {
            ...buildModelAssetResult(asset),
          };
          if (asset.status === "error") return { summary };

          try {
            const resolved = await resolveGeneratedImageForModel(
              projectId,
              asset.url,
            );
            if (resolved.mediaType === "image/svg+xml") return { summary };

            const image = sharp(resolved.data);
            const { autoOrient, hasAlpha } = await image.metadata();
            summary.width = autoOrient.width;
            summary.height = autoOrient.height;
            if (transparentNames.has(asset.name)) {
              const opaque = !hasAlpha || (await image.stats()).isOpaque;
              summary.transparency = opaque
                ? "Opaque. The background is part of the image and will cover anything underneath."
                : "Contains transparent pixels.";
            }
            const file: FilePart = {
              type: "file",
              mediaType: resolved.mediaType,
              assetId: resolved.assetId,
            };
            return { summary, file };
          } catch (error) {
            signal.throwIfAborted();
            summary.previewDeliveryError =
              error instanceof Error ? error.message : String(error);
            return { summary };
          }
        }),
      );

      const value: Array<TextPart | FilePart> = [
        {
          type: "text",
          text: JSON.stringify({
            assets: previews.map(({ summary }) => summary),
          }),
        },
        ...previews.flatMap(({ file }) => file ?? []),
      ];
      return { type: "content" as const, value };
    },
  });
}
