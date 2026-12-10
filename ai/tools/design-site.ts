import fontData from "next/dist/compiled/@next/font/dist/google/font-data.json" with { type: "json" };
import { z } from "zod";

import { FILE_STATUS, STATUS, type DataPart } from "@/ai/message/data-part";
import type { ToolParams } from "@/ai/tools";
import {
  toolFailure,
  toolOutputSchema,
  type toolError,
} from "@/ai/tools/schemas";
import {
  colorProblems,
  designSelectionSchema,
  designSystemProblems,
  resolveFonts,
  storedDirection,
  type DesignDirection,
  type DesignSelection,
  type FontCatalog,
  type ResolvedFonts,
} from "@/ai/design/direction";
import type { LiveReferenceSource } from "@/ai/design/live-references";
import { writeDesignSystem } from "@/ai/design/write-design-system.server";
import { requestImages } from "@/ai/model/messages";
import { reuseUploadedArtwork } from "@/ai/generated-assets.server";
import { materializeGeneratedProjectAssets } from "@/lib/runtime/runtime-service.server";
import { getAssetUrl } from "@/lib/assets";
import { tool } from "./tool";

const GOOGLE_FONT_CATALOG = fontData as FontCatalog;

type DesignContext = Pick<
  ToolParams,
  "projectId" | "signal" | "write" | "logger" | "session"
>;

type PreparedDesign = {
  direction: DesignDirection;
  fonts: ResolvedFonts;
};

type DesignOutput =
  | { status: "applied"; files: string[] }
  | { status: "error"; error: ReturnType<typeof toolError> };

const outputSchema = toolOutputSchema(
  z.strictObject({
    status: z.literal("success"),
    designDoc: z.literal("DESIGN.md"),
    replacedExistingDesign: z.boolean(),
    files: z.array(z.string()),
    /** The full DESIGN.md, so the builder starts from the direction without another read. */
    brief: z.string(),
    suppliedImages: z.array(
      z.object({
        name: z.string(),
        reference_url: z.string(),
        localPath: z.string().optional(),
      }),
    ),
  }),
);

const focusSchema = z
  .string()
  .trim()
  .min(1)
  .max(800)
  .describe(
    "Who arrives at the entry screen, in what state, and what they need there. Separate later screens and signed-in content from the entry. For a working product, specify the first real step a visitor can perform. Include only content the brief supplies or implies.",
  );

const inputSchema = designSelectionSchema.extend({
  focus: focusSchema,
});

function prepareDesign(
  input: DesignSelection,
  imageCount: number,
): PreparedDesign | { failure: ReturnType<typeof toolFailure> } {
  const fonts = resolveFonts(input.direction.typography, GOOGLE_FONT_CATALOG);
  const problems = [
    ...colorProblems(input.direction.color),
    ...("problems" in fonts ? fonts.problems : []),
    ...designSystemProblems(
      input.direction.system,
      "fonts" in fonts ? fonts.fonts : null,
    ),
    ...input.direction.clientImages
      .filter((number) => number > imageCount)
      .map(
        (number) =>
          `clientImages: there is no attached image number ${number}; the client attached ${imageCount}.`,
      ),
  ];

  if ("fonts" in fonts && problems.length === 0) {
    return {
      fonts: fonts.fonts,
      direction: storedDirection({
        ...input.direction,
        openingLine: input.openingLine,
      }),
    };
  }

  return {
    failure: toolFailure(
      "DESIGN_DIRECTION_INVALID",
      problems.join(" "),
      "Fix the listed colors or font names and call designSite again.",
    ),
  };
}

async function applyDesign(
  { projectId, signal, write, session }: DesignContext,
  toolCallId: string,
  { direction, fonts }: PreparedDesign,
  liveReferences: LiveReferenceSource[],
): Promise<DesignOutput> {
  const publish = (data: DataPart["file-changes"]) =>
    write({
      id: toolCallId,
      type: "data-file-changes",
      data,
    });
  let plannedPaths: string[] = [];
  try {
    const { paths, contents, brief } = await writeDesignSystem({
      projectId,
      signal,
      notes: {
        requestedReference: session.requestedReference,
        liveReferences,
      },
      direction,
      fonts,
      onPlanned: (paths) => {
        plannedPaths = paths;
        publish({
          status: STATUS.LOADING,
          files: paths.map((path) => ({ path, status: FILE_STATUS.PENDING })),
        });
      },
    });
    for (const content of contents) {
      session.editedPaths.add(content.path);
    }
    session.recordEdit();
    session.appliedDirection = direction;
    session.designedThisRun = true;
    session.designDoc = brief;
    publish({
      status: STATUS.COMPLETE,
      files: paths.map((path) => ({ path, status: FILE_STATUS.SUCCESS })),
    });
    return { status: "applied", files: paths };
  } catch (error) {
    signal.throwIfAborted();
    const failure = toolFailure(
      "DESIGN_APPLY_FAILED",
      error,
      "If the message names fonts, change them. For a transient service failure, submit the same direction once more.",
    );
    if (plannedPaths.length) {
      const { message } = failure.error;
      publish({
        status: STATUS.ERROR,
        files: plannedPaths.map((path) => ({
          path,
          status: FILE_STATUS.ERROR,
          error: message,
        })),
        error: { message },
      });
    }
    return failure;
  }
}

async function installArtwork(
  { projectId, signal, logger }: DesignContext,
  artwork: ReturnType<typeof requestImages>,
  selected: number[],
) {
  const chosen = selected.flatMap((number) => artwork[number - 1] ?? []);
  const placed = new Map<string, { name: string; localPath: string }>();
  if (!chosen.length) return placed;

  try {
    const originals = await Promise.all(
      chosen.map((image) => reuseUploadedArtwork(projectId, image)),
    );
    await materializeGeneratedProjectAssets(
      projectId,
      originals.map(({ assetId }) => assetId),
      signal,
    );
    chosen.forEach(({ assetId, name }, index) => {
      placed.set(assetId, { name, localPath: originals[index].localPath });
    });
  } catch (error) {
    signal.throwIfAborted();
    await logger.write("design_site.artwork_install_failed", { error });
  }
  return placed;
}

export const designSite = (context: DesignContext) => {
  const { session, signal, logger } = context;

  return tool({
    description:
      "New builds and full redesigns. Submit the finished design. Bloom validates color contrast, Google Fonts and client artwork indices, then writes DESIGN.md and the theme. Call it by itself after searching for references.",
    inputSchema,
    outputSchema,
    execute: async (input, { messages, toolCallId }) => {
      const replacedExistingDesign = Boolean(session.appliedDirection);
      const artwork = requestImages(messages);
      try {
        const result = await logger.measurePhase(
          "designSite.apply_design",
          async () => {
            const prepared = prepareDesign(
              { direction: input.direction, openingLine: input.openingLine },
              artwork.length,
            );
            if ("failure" in prepared) return prepared.failure;
            return applyDesign(
              context,
              toolCallId,
              prepared,
              session.liveReferences,
            );
          },
        );

        if (result.status === "error") {
          if (result.error.code === "DESIGN_DIRECTION_INVALID") return result;
          return toolFailure(
            "DESIGN_SITE_INCOMPLETE",
            result.error.message.slice(0, 1_800),
            "Retry designSite once. If it still fails, report the failure before building.",
          );
        }

        const placed = await logger.measurePhase(
          "designSite.artwork_install",
          () => installArtwork(context, artwork, input.direction.clientImages),
        );
        const suppliedImages = artwork.map(({ name, assetId }) => ({
          name,
          reference_url: getAssetUrl(assetId),
          localPath: placed.get(assetId)?.localPath,
        }));
        session.placedArtwork = [...placed.values()];
        session.previewImages.clear();
        return {
          status: "success" as const,
          designDoc: "DESIGN.md" as const,
          replacedExistingDesign,
          files: result.files,
          brief: session.designDoc ?? "",
          suppliedImages,
        };
      } catch (error) {
        signal.throwIfAborted();
        return toolFailure(
          "DESIGN_SITE_FAILED",
          error,
          "Retry designSite once. If it still fails, report the failure before building.",
        );
      }
    },
    toModelOutput: ({ output }) => {
      if ("error" in output)
        return { type: "text" as const, value: JSON.stringify(output) };

      const { brief, ...summary } = output;

      const installed = output.suppliedImages.flatMap(({ name, localPath }) =>
        localPath ? [`${name} at ${localPath}`] : [],
      );

      const artwork = installed.length
        ? `\n\nThe client's own artwork is installed in the project: ${installed.join("; ")}. Show these files themselves wherever the page shows them. Never redraw a mark as an SVG path or retype a wordmark in a font; to enlarge one part of a mark, crop it from its reference_url with generateAsset.`
        : "";

      return {
        type: "text" as const,
        value: `${JSON.stringify(summary)}\n\n${brief}${artwork}\n\nThis is DESIGN.md in full. Nothing has to be read or listed before building: write the theme and the page from it.`,
      };
    },
  });
};
