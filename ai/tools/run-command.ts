import { z } from "zod";

import { STATUS, type DataPart } from "@/ai/message/data-part";
import type { ToolParams } from "@/ai/tools";
import {
  projectPathSchema,
  toolError,
  toolErrorSchema,
} from "@/ai/tools/schemas";
import { RuntimeCommandRejectedError } from "@/lib/runtime/command-policy";
import { RUNTIME_EXECUTABLES } from "@/lib/runtime/protocol";
import { runProjectCommand } from "@/lib/runtime/runtime-service.server";
import { tool } from "./tool";

const outputSchema = z.strictObject({
  status: z.enum(["success", "error"]),
  exitCode: z.number().int(),
  stdout: z.string(),
  stderr: z.string(),
  durationMs: z.number().int().nonnegative(),
  timedOut: z.boolean(),
  outputTruncated: z.boolean(),
  changedFiles: z.array(
    z.strictObject({
      path: projectPathSchema,
      type: z.enum(["create", "write", "delete"]),
    }),
  ),
  error: toolErrorSchema.optional(),
});

const MODEL_OUTPUT_LIMIT = 12_000;

function outputTail(text: string) {
  return text.length <= MODEL_OUTPUT_LIMIT
    ? text
    : `… earlier output omitted …\n${text.slice(-MODEL_OUTPUT_LIMIT)}`;
}

export const runCommand = ({ projectId, signal, write, session }: ToolParams) =>
  tool({
    description:
      "Run one foreground pnpm or Node.js command in the project runtime. Pass arguments as an array. Use webScrape for the preview. Source changes are preserved even when a command fails.",
    inputSchema: z.strictObject({
      executable: z.enum(RUNTIME_EXECUTABLES),
      args: z
        .array(z.string().max(2_000))
        .min(1)
        .max(50)
        .describe(
          "Arguments as separate strings. For pnpm, use ['add', 'package'] to add dependencies and ['install'] to restore declared dependencies.",
        ),
      cwd: z
        .string()
        .min(1)
        .max(500)
        .default(".")
        .describe("Project-relative working directory. Defaults to the root."),
      timeoutMs: z
        .number()
        .int()
        .min(1_000)
        .max(300_000)
        .default(120_000)
        .describe("Maximum execution time in milliseconds."),
      purpose: z
        .string()
        .min(1)
        .max(160)
        .describe("Short user-facing reason for the command."),
    }),
    outputSchema,
    execute: async ({ purpose, ...command }, { toolCallId }) => {
      const shell = {
        commandId: toolCallId,
        command: command.executable,
        args: command.args,
        purpose,
      };
      const publish = (data: Omit<DataPart["shell"], keyof typeof shell>) =>
        write({
          id: toolCallId,
          type: "data-shell",
          data: { ...shell, ...data },
        });
      publish({ status: STATUS.LOADING });

      let result: Awaited<ReturnType<typeof runProjectCommand>>;
      // Commands can change installed dependencies without changing tracked source files.
      session.invalidateTypecheck();
      try {
        result = await runProjectCommand(projectId, command, signal);
      } catch (reason) {
        signal.throwIfAborted();
        const rejected = reason instanceof RuntimeCommandRejectedError;
        const error = toolError(
          rejected ? "COMMAND_REJECTED" : "COMMAND_INFRASTRUCTURE_FAILURE",
          reason,
          rejected
            ? "Correct the command arguments."
            : "Use another tool or report the runtime blocker.",
        );
        publish({ status: STATUS.ERROR, error: { message: error.message } });
        return {
          status: "error" as const,
          exitCode: -1,
          stdout: "",
          stderr: error.message,
          durationMs: 0,
          timedOut: false,
          outputTruncated: false,
          changedFiles: [],
          error,
        };
      }

      if (result.changedFiles.length) {
        session.recordEdit();
        for (const { path, type } of result.changedFiles) {
          session.recordFileChange(path, type !== "delete");
        }
      }
      const { exitCode, durationMs, outputTruncated } = result;
      const shellResult = { exitCode, durationMs, outputTruncated };
      if (exitCode === 0 && !result.timedOut) {
        publish({ ...shellResult, status: STATUS.COMPLETE });
        return { ...result, status: "success" as const };
      }

      const summary = result.timedOut
        ? "Command timed out"
        : `Command exited with code ${exitCode}`;
      const detail = (result.stderr.trim() || result.stdout.trim()).slice(
        -(2_000 - summary.length - 1),
      );
      const error = toolError(
        result.timedOut ? "COMMAND_TIMED_OUT" : "COMMAND_EXITED_NONZERO",
        detail ? `${summary}\n${detail}` : summary,
        "Inspect the output and correct the command or source before retrying.",
      );
      publish({
        ...shellResult,
        status: STATUS.ERROR,
        error: { message: error.message },
      });
      return { ...result, status: "error" as const, error };
    },
    toModelOutput: ({ output }) => ({
      type: "text" as const,
      value: JSON.stringify({
        ...output,
        stdout: outputTail(output.stdout),
        stderr: outputTail(output.stderr),
        modelOutputCompacted:
          output.stdout.length > MODEL_OUTPUT_LIMIT ||
          output.stderr.length > MODEL_OUTPUT_LIMIT,
      }),
    }),
  });
