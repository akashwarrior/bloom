import { z } from "zod";

import type { ToolParams } from "@/ai/tools";
import { readProjectFiles } from "@/lib/runtime/runtime-service.server";
import {
  projectPathSchema,
  toolFailure,
  toolOutputSchema,
} from "@/ai/tools/schemas";
import { tool } from "./tool";

const fileReadSchema = z.strictObject({
  path: projectPathSchema,
  startLine: z
    .number()
    .int()
    .positive()
    .optional()
    .describe("First line to read. Defaults to line 1."),
  endLine: z
    .number()
    .int()
    .positive()
    .optional()
    .describe(
      "Inclusive final line. Defaults to the end of the file, within the response limit.",
    ),
});

const outputSchema = z.strictObject({
  files: z.array(
    z.discriminatedUnion("status", [
      z.strictObject({
        status: z.literal("ok"),
        path: projectPathSchema,
        content: z.string(),
        startLine: z.number().int().positive(),
        endLine: z.number().int().positive(),
        totalLines: z.number().int().nonnegative(),
        truncated: z.boolean(),
        nextStartLine: z.number().int().positive().optional(),
      }),
      z.strictObject({
        status: z.literal("error"),
        path: projectPathSchema,
        error: z.string(),
      }),
    ]),
  ),
});

export const readFiles = ({
  projectId,
  signal,
}: Pick<ToolParams, "projectId" | "signal">) =>
  tool({
    description:
      "Read project text files by line range. Each line starts with its 1-based number and a tab. Use the source text after the tab for oldString in applyChanges. Batch related files and use nextStartLine to continue a truncated read.",
    inputSchema: z.strictObject({
      files: z
        .array(fileReadSchema)
        .min(1)
        .max(10)
        .describe("Files and optional line ranges to read."),
    }),
    outputSchema: toolOutputSchema(outputSchema),
    execute: async ({ files }) => {
      try {
        return await readProjectFiles(projectId, files, signal);
      } catch (error) {
        signal.throwIfAborted();
        return toolFailure(
          "FILE_READ_FAILED",
          error,
          "Confirm the paths with listFiles and use valid line ranges before reading again.",
        );
      }
    },
  });
