import { z } from "zod";

import type { FilePart, TextPart } from "@/ai/model/messages";
import type { ToolParams } from "@/ai/tools";
import {
  scrapeRenderedPage,
  type RenderedPageScrape,
} from "@/lib/runtime/web-scrape.server";
import { toolFailure, toolOutputSchema } from "@/ai/tools/schemas";
import { storeGeneratedImageAsset } from "@/ai/generated-assets.server";
import { getAssetIdFromUrl } from "@/lib/assets";
import { tool } from "./tool";

/** `limit` items spread evenly over the list, always including the last. */
export function evenlySelectItems<T>(items: readonly T[], limit: number) {
  const safeLimit = Math.max(0, Math.trunc(limit));
  if (safeLimit === 0) return [];
  if (items.length <= safeLimit) return [...items];
  if (safeLimit === 1) return [items.at(-1)!];

  return Array.from({ length: safeLimit }, (_, index) => {
    const sourceIndex = Math.round(
      (index * (items.length - 1)) / (safeLimit - 1),
    );
    return items[sourceIndex]!;
  });
}

const INITIAL_MODEL_SCREENSHOTS = 10;
const PUBLIC_REF_SCREENSHOTS = 5;
const PREVIEW_SCREENSHOTS = 6;

const screenshotSchema = z.strictObject({
  name: z.string(),
  url: z.string().startsWith("/api/assets/"),
});

const capturedColorsSchema = z.array(z.string()).max(24);

const browserDiagnosticSchema = z.strictObject({
  kind: z.enum(["console", "runtime", "request-failed", "http"]),
  severity: z.literal("error"),
  message: z.string().min(1).max(800),
  url: z.string().max(500).optional(),
  status: z.number().int().min(100).max(599).optional(),
});

const publicOutputSchema = z.strictObject({
  fonts: z.array(z.string()).max(80),
  colors: capturedColorsSchema,
  screenshots: z.array(screenshotSchema).max(INITIAL_MODEL_SCREENSHOTS),
});

const previewOutputSchema = z.strictObject({
  brokenImages: z.array(z.string()).max(6).optional(),
  horizontalOverflowPx: z.number().int().nonnegative().optional(),
  /** Set when an action cannot run. */
  interactionError: z.string().optional(),
  diagnostics: z.array(browserDiagnosticSchema).max(10).nullable(),
  screenshots: z.array(screenshotSchema).max(INITIAL_MODEL_SCREENSHOTS),
});

const outputSchema = toolOutputSchema(
  z.union([publicOutputSchema, previewOutputSchema]),
);

type PreviewContext = Pick<ToolParams, "projectId" | "signal" | "session">;

function pageIsUsable({ status, blocked }: RenderedPageScrape) {
  return status > 0 && status < 400 && !blocked;
}

function previewProblems(scrape: RenderedPageScrape) {
  const { brokenImages, horizontalOverflowPx } = scrape;
  return { brokenImages, horizontalOverflowPx };
}

/** Captures a project route without interaction and records it as the current preview of that viewport. */
export async function capturePreview(
  { projectId, signal, session }: PreviewContext,
  url: string,
  viewport: "desktop" | "mobile",
) {
  const version = session.editVersion;
  const scrape = await scrapeRenderedPage({
    projectId,
    signal,
    url,
    theme: "light",
    viewport,
  });
  if (!pageIsUsable(scrape) || !scrape.fullPage) return false;
  signal.throwIfAborted();
  const asset = await storeGeneratedImageAsset({
    projectId,
    filename: "current-preview-full-page.webp",
    mediaType: scrape.fullPage.mimeType,
    bytes: scrape.fullPage.bytes,
  });
  if (version !== session.editVersion) return false;
  session.recordPreview(
    viewport,
    [{ url: asset.url, label: scrape.fullPage.name }],
    url,
    previewProblems(scrape),
  );
  return true;
}

/** Replays the builder's recorded interaction steps on the current source. */
export async function replayInteraction({
  projectId,
  signal,
  session,
}: PreviewContext) {
  const { interaction } = session;
  if (!interaction) return false;
  const { theme = "light", ...target } = interaction;
  const version = session.editVersion;
  const scrape = await scrapeRenderedPage({
    projectId,
    signal,
    theme,
    ...target,
  });
  if (scrape.interactionError) throw new Error(scrape.interactionError);
  if (!pageIsUsable(scrape)) {
    throw new Error("The preview route is unavailable.");
  }
  if (version !== session.editVersion) return false;
  session.recordInteraction();
  return true;
}

/** One step of an interaction on a project page. */
const scrapeActionSchema = z.strictObject({
  selector: z
    .string()
    .trim()
    .min(1)
    .max(300)
    .describe(
      "CSS selector for a visible control from the project source, such as #email, [data-slot='dialog-trigger'] or input[type='email']; or the control's exact visible text, such as Open account.",
    ),
  fill: z
    .string()
    .max(400)
    .nullable()
    .default(null)
    .describe("Fill this value, or use null to click the control."),
  gesture: z
    .enum(["hover", "drag"])
    .nullable()
    .default(null)
    .describe(
      "Null clicks the control, or fills it when fill is set. hover moves the pointer onto it; drag presses on it and moves by dragBy.",
    ),
  dragBy: z
    .strictObject({
      x: z.number().int().min(-2000).max(2000),
      y: z.number().int().min(-2000).max(2000),
    })
    .nullable()
    .default(null)
    .describe("How far to drag, in px. Null unless gesture is drag."),
});

export const webScrape = ({ projectId, signal, session }: PreviewContext) =>
  tool({
    description:
      "Inspect a rendered page. A project route returns diagnostics and a page overview, plus the opening and first scroll when the page spans multiple screens. Ask for desktop and mobile in the same step. Use deep_scrape for content revealed by scrolling. With `actions` it operates the page and shows the state it reaches. A public URL returns fonts, colors and screenshots for a requested reference.",
    inputSchema: z.strictObject({
      url: z
        .string()
        .min(1)
        .max(2_000)
        .describe(
          "Target page. For the CURRENT PROJECT preview, pass ONLY the relative pathname, e.g. `/`, `/login`, or `/dashboard?tab=settings` never include `localhost`, `127.0.0.1`, a port, or a local origin. For an EXTERNAL PUBLIC website, pass its full URL or domain, e.g. `https://example.com` or `example.com`.",
        ),
      theme: z
        .enum(["light", "dark"])
        .default("light")
        .describe("Color scheme used while rendering the page."),
      viewport: z
        .enum(["mobile", "tablet", "desktop"])
        .default("desktop")
        .describe("Viewport for this capture."),
      deep_scrape: z
        .boolean()
        .default(false)
        .describe(
          "Scroll the page and attach one screenshot per viewport instead of a single full-page image. Use only for scroll-animated, scroll-revealed, canvas or WebGL pages whose content renders blank or unrevealed in the full-page capture.",
        ),
      actions: z
        .array(scrapeActionSchema)
        .max(8)
        .default([])
        .describe(
          "Optional steps on the current project only. Use fictional input to inspect a task's result. Each capture starts in a fresh browser context.",
        ),
    }),
    outputSchema,
    execute: async ({ url, theme, viewport, deep_scrape, actions }) => {
      try {
        const version = session.editVersion;
        const scrape = await scrapeRenderedPage({
          projectId,
          signal,
          url,
          theme,
          viewport,
          deep: deep_scrape,
          inspectOpening: true,
          actions,
        });

        const pageUsable = pageIsUsable(scrape);
        if (scrape.targetKind === "public" && !pageUsable) {
          return toolFailure(
            "WEB_SCRAPE_UNAVAILABLE",
            `The page returned ${scrape.status > 0 ? `HTTP ${scrape.status}` : "no HTTP response"}${scrape.blocked ? " and was blocked" : ""}, so it is not usable design evidence.`,
            "Retry once, or choose a different reference site.",
          );
        }

        const screenshotLabel =
          scrape.targetKind === "public"
            ? "public-reference"
            : "current-preview";

        const frames = evenlySelectItems(
          scrape.screenshots,
          scrape.targetKind === "public"
            ? PUBLIC_REF_SCREENSHOTS
            : PREVIEW_SCREENSHOTS,
        );
        if (scrape.fullPage) frames.push(scrape.fullPage);
        signal.throwIfAborted();
        const screenshots = await Promise.all(
          frames.map(async (frame, index) => {
            const suffix =
              frame === scrape.fullPage ? "full-page" : String(index + 1);
            const asset = await storeGeneratedImageAsset({
              projectId,
              filename: `${screenshotLabel}-${suffix}.webp`,
              mediaType: frame.mimeType,
              bytes: frame.bytes,
            });
            return { name: frame.name, url: asset.url };
          }),
        );

        if (scrape.targetKind === "preview") {
          if (
            pageUsable &&
            screenshots.length &&
            version === session.editVersion
          ) {
            if (actions.length && !scrape.interactionError) {
              session.recordInteraction({
                url,
                theme,
                viewport,
                actions,
              });
            } else if (
              !actions.length &&
              (viewport === "desktop" || viewport === "mobile")
            ) {
              session.recordPreview(
                viewport,
                screenshots.map((frame) => ({
                  url: frame.url,
                  label: frame.name,
                })),
                url,
                previewProblems(scrape),
              );
            }
          }
          return {
            ...(scrape.brokenImages?.length
              ? { brokenImages: scrape.brokenImages }
              : {}),
            ...(scrape.horizontalOverflowPx
              ? { horizontalOverflowPx: scrape.horizontalOverflowPx }
              : {}),
            ...(scrape.interactionError
              ? { interactionError: scrape.interactionError }
              : {}),
            diagnostics: scrape.diagnostics,
            screenshots,
          } satisfies z.infer<typeof previewOutputSchema>;
        }

        if (screenshots.length === 0) {
          return toolFailure(
            "WEB_SCRAPE_UNAVAILABLE",
            `The page at ${scrape.url} produced no screenshots, so it is not usable design evidence.`,
            "Retry once with deep_scrape, or choose a different reference site.",
          );
        }

        // Keep the public reference so the next direction can cite it.
        session.requestedReference = {
          url: scrape.url,
          screenshotUrl: screenshots[0].url,
        };
        return {
          fonts: scrape.design?.fonts ?? [],
          colors: scrape.design?.colors ?? [],
          screenshots,
        } satisfies z.infer<typeof publicOutputSchema>;
      } catch (error) {
        signal.throwIfAborted();
        return toolFailure(
          "WEB_SCRAPE_FAILED",
          error,
          actions.length
            ? "Check the route and the selectors. Each capture begins from the initial page state."
            : "Check that the URL is valid and reachable. A public website may block Chromium or the server IP.",
        );
      }
    },
    toModelOutput: ({ input, output }) => {
      if ("error" in output) {
        return { type: "text" as const, value: JSON.stringify(output) };
      }

      const publicCapture = "fonts" in output;
      const interacted = Boolean(input.actions?.length);
      const fullPageCapture =
        !interacted &&
        input.deep_scrape !== true &&
        output.screenshots.length <= 1;
      const evidence = publicCapture
        ? { url: input.url, fonts: output.fonts, colors: output.colors }
        : {
            url: input.url,
            viewport: input.viewport,
            interacted,
            diagnostics: output.diagnostics,
            ...(output.brokenImages?.length
              ? { brokenImages: output.brokenImages }
              : {}),
            ...(output.horizontalOverflowPx
              ? { horizontalOverflowPx: output.horizontalOverflowPx }
              : {}),
            ...(output.interactionError
              ? { interactionFailed: output.interactionError }
              : {}),
          };

      const value: Array<TextPart | FilePart> = [
        { type: "text", text: JSON.stringify(evidence) },
      ];
      output.screenshots.forEach((screenshot, index) => {
        const assetId = getAssetIdFromUrl(screenshot.url);
        if (!assetId) return;
        const label = fullPageCapture
          ? "Full page"
          : publicCapture
            ? `Screenshot ${index + 1}/${output.screenshots.length}: ${screenshot.name}`
            : `Preview screenshot ${index + 1}/${output.screenshots.length}: ${screenshot.name}`;
        value.push(
          { type: "text", text: label },
          { type: "file", mediaType: "image/webp", assetId },
        );
      });
      return value.length > 1
        ? { type: "content" as const, value }
        : { type: "text" as const, value: JSON.stringify(evidence) };
    },
  });
