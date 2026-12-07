import { z } from "zod";

import { chatBranchSchema } from "../../lib/project-chat/branch.ts";

const errorSchema = z.object({
  message: z.string(),
});

export enum STATUS {
  LOADING = "LOADING",
  COMPLETE = "COMPLETE",
  ERROR = "ERROR",
}

export const FILE_STATUS = {
  PENDING: "pending",
  SUCCESS: "success",
  ERROR: "error",
} as const;

const changedFileEntrySchema = z.object({
  path: z.string(),
  status: z.enum(FILE_STATUS),
  error: z.string().optional(),
});

const fileChangesSchema = z.object({
  status: z.enum(STATUS),
  files: changedFileEntrySchema.array(),
  warning: z.string().optional(),
  error: errorSchema.optional(),
});

export const dataPartSchemas = {
  run: z.object({ id: z.uuid(), requestId: z.uuid(), branch: chatBranchSchema.optional() }),
  activity: z.object({ runId: z.uuid(), startedAt: z.number(), finishedAt: z.number().nullable(), hasDetails: z.boolean().optional() }),
  "context-usage": z.object({
    used: z.number(),
    limit: z.number(),
    model: z.string().optional(),
    breakdown: z.object({
      input: z.number(),
      cached: z.number(),
      output: z.number(),
      reasoning: z.number(),
    }).optional(),
  }),
  "context-compaction": z.object({
    sourceTokenCount: z.number().int().nonnegative(),
    compactedTokenCount: z.number().int().nonnegative(),
  }),
  "file-changes": fileChangesSchema,
  "asset-progress": z.object({
    toolCallId: z.string(),
    processed: z.number().int().nonnegative(),
    total: z.number().int().positive(),
  }),
  "shell": z.object({
    commandId: z.string().optional(),
    command: z.string(),
    args: z.array(z.string()),
    purpose: z.string().optional(),
    status: z.enum([STATUS.LOADING, STATUS.COMPLETE, STATUS.ERROR]),
    exitCode: z.number().int().optional(),
    durationMs: z.number().int().nonnegative().optional(),
    outputTruncated: z.boolean().optional(),
    error: errorSchema.optional(),
  }),
};

export type DataPart = z.infer<z.ZodObject<typeof dataPartSchemas>>;
