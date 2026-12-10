import { z } from "zod";

import { FILE_STATUS, STATUS, type DataPart } from "@/ai/message/data-part";
import type { ToolParams } from "@/ai/tools";
import { normalizeProjectPath } from "@/lib/projects/path";
import { applyProjectChanges } from "@/lib/runtime/runtime-service.server";
import type {
  AtomicFileChange,
  SourceFiles,
} from "@/lib/runtime/source-files.server";
import {
  parseTypeScriptErrorLocations,
  typeScriptErrorTextFor,
  type TypeScriptValidationDiagnostic,
  type TypeScriptValidationReport,
} from "@/lib/runtime/typecheck-diagnostics";
import {
  projectPathSchema,
  toolError,
  toolErrorSchema,
} from "@/ai/tools/schemas";
import { isSiteSource } from "@/ai/client-artwork";
import { projectImageIndex } from "@/ai/generated-assets.server";
import { imageReferenceNote } from "@/ai/image-references";
import { tool } from "./tool";

const createFile = z.strictObject({
  type: z
    .literal("create")
    .describe("Create a new file or completely rewrite an existing one."),
  path: projectPathSchema,
  content: z.string().describe("Complete file content."),
});

const replaceFile = z.strictObject({
  type: z
    .literal("replace")
    .describe("Replace exact text in an existing file."),
  path: projectPathSchema,
  oldString: z
    .string()
    .min(1)
    .describe(
      "Exact text to find, including indentation and excluding readFiles line-number prefixes. It must appear exactly once in the current file.",
    ),
  newString: z
    .string()
    .describe(
      "Text that replaces oldString; an empty string deletes it. No line-number prefixes.",
    ),
});

const deleteFile = z.strictObject({
  type: z.literal("delete").describe("Delete an existing file."),
  path: projectPathSchema,
});

export const applyChangesInputSchema = z.strictObject({
  changes: z
    .array(z.discriminatedUnion("type", [createFile, replaceFile, deleteFile]))
    .min(1)
    .max(40)
    .describe(
      "Array of files to create, exact text to replace, or files to delete.",
    ),
});

type ApplyChange = z.infer<typeof applyChangesInputSchema>["changes"][number];

const LINE_NUMBER_PREFIX = /^\s*\d+\t/;

/** Accept numbered excerpts pasted from readFiles. */
function stripLineNumbers(content: string) {
  const lines = content.split("\n");
  if (lines.some((line) => line && !LINE_NUMBER_PREFIX.test(line)))
    return content;
  return lines.map((line) => line.replace(LINE_NUMBER_PREFIX, "")).join("\n");
}

export function groupApplyChanges(changes: ApplyChange[]): AtomicFileChange[] {
  const creates: AtomicFileChange[] = [];
  const editsByPath = new Map<
    string,
    Extract<AtomicFileChange, { type: "edit" }>
  >();
  const deletes: AtomicFileChange[] = [];
  for (const change of changes) {
    const path = normalizeProjectPath(change.path);
    if (change.type === "create") {
      creates.push({
        type: "create",
        path,
        content: stripLineNumbers(change.content),
      });
    } else if (change.type === "replace") {
      const edit = editsByPath.get(path) ?? { type: "edit", path, edits: [] };
      edit.edits.push({
        oldString: stripLineNumbers(change.oldString),
        newString: stripLineNumbers(change.newString),
      });
      editsByPath.set(path, edit);
    } else {
      deletes.push({ type: "delete", path });
    }
  }
  return [...creates, ...editsByPath.values(), ...deletes];
}

type AppliedFile = ReturnType<SourceFiles["applyAtomic"]>["files"][number];

type AppliedContent = {
  path: string;
  after: string | null;
};

type ApplyChangesFile = {
  path: string;
  status: "success" | "error";
  addedLines?: number;
  deletedLines?: number;
  totalLines?: number;
  validation?: TypeScriptValidationReport;
  tscError?: string;
};

/**
 * One result per changed file. Validation and diagnostics are attached only
 * where they help the model repair the change: per file when tsc named that
 * file, on the first file when the failure has no usable location.
 */
export function buildApplyChangesFiles(
  applied: AppliedFile[],
  contents: AppliedContent[],
  diagnostic: TypeScriptValidationDiagnostic,
): ApplyChangesFile[] {
  const { validation, tscError: fullTscError } = diagnostic;
  const showValidation =
    validation.status !== "passed" && validation.status !== "skipped";
  const afterByPath = new Map(
    contents.map((content) => [content.path, content.after]),
  );
  const pathsWithErrors = new Set(
    parseTypeScriptErrorLocations(fullTscError).map(({ path }) => path),
  );

  const files: ApplyChangesFile[] = applied.map((file) => {
    const after = afterByPath.get(file.path) ?? null;
    const output: ApplyChangesFile = {
      path: file.path,
      status: "success",
      ...(file.operation === "created"
        ? { addedLines: file.addedLines }
        : file.operation === "deleted"
          ? { deletedLines: file.deletedLines }
          : {
              addedLines: file.addedLines,
              deletedLines: file.deletedLines,
            }),
      ...(after === null ? {} : { totalLines: after.split("\n").length }),
    };
    if (validation.status === "failed" && pathsWithErrors.has(file.path)) {
      const tscError = typeScriptErrorTextFor(fullTscError, file.path);
      return {
        ...output,
        validation,
        ...(tscError ? { tscError } : {}),
      };
    }
    return output;
  });

  const changedFileHasErrors = files.some((file) =>
    pathsWithErrors.has(file.path),
  );
  if (
    showValidation &&
    (validation.status !== "failed" || !changedFileHasErrors)
  ) {
    const first = files[0];
    if (first) {
      first.validation = validation;
      if (fullTscError) first.tscError = fullTscError;
    }
  }

  return files;
}

const typeScriptValidationSchema = z.strictObject({
  status: z.enum(["skipped", "passed", "failed", "timed-out", "unavailable"]),
  exitCode: z.number().int().nullable(),
  durationMs: z.number().int().nonnegative(),
  timedOut: z.boolean(),
  outputTruncated: z.boolean(),
});

const outputFileSchema = z.strictObject({
  path: projectPathSchema,
  status: z.enum(["success", "error"]),
  addedLines: z.number().int().nonnegative().optional(),
  deletedLines: z.number().int().nonnegative().optional(),
  totalLines: z.number().int().nonnegative().optional(),
  validation: typeScriptValidationSchema.optional(),
  tscError: z.string().max(6_000).optional(),
  error: z.string().max(2_000).optional(),
});

const outputSchema = z.strictObject({
  files: z.array(outputFileSchema),
  validation: typeScriptValidationSchema.optional(),
  tscError: z.string().max(6_000).nullable().optional(),
  imageNote: z.string().max(3_000).optional(),
  error: toolErrorSchema.optional(),
});

const IMAGE_REFERENCE =
  /\/(?:bloom-generated-assets|api\/assets)\/[^\s"'`)\\]+/g;

/** Written image paths that cannot load: an uninstalled /bloom-generated-assets path or any /api/assets URL in site source. */
async function imageNoteFor(
  projectId: string,
  contents: { path: string; after: string | null }[],
) {
  const found = contents.flatMap(({ path, after }) =>
    after !== null && isSiteSource(path)
      ? [...new Set(after.match(IMAGE_REFERENCE) ?? [])].map((ref) => ({
          ref,
          file: path,
        }))
      : [],
  );
  if (found.length === 0) return undefined;
  try {
    const index = await projectImageIndex(projectId);
    const installed = new Set(
      index.flatMap((candidate) =>
        candidate.localPath ? [candidate.localPath] : [],
      ),
    );
    const problems = found.filter(
      ({ ref }) => ref.startsWith("/api/assets/") || !installed.has(ref),
    );
    return problems.length > 0
      ? imageReferenceNote(problems, index)
      : undefined;
  } catch {
    return undefined;
  }
}

export const applyChanges = ({
  projectId,
  write,
  signal,
  session,
}: ToolParams) =>
  tool({
    description:
      "Edit project files in one batch of up to 40 changes. Use create for a new file or a full rewrite, replace for an exact text edit, and delete to remove a file. Replacements to the same file run in order. The batch typechecks once.",
    inputSchema: applyChangesInputSchema,
    outputSchema,
    execute: async ({ changes: entries }, { toolCallId }) => {
      let paths = [...new Set(entries.map(({ path }) => path))];
      const publish = (data: DataPart["file-changes"]) =>
        write({
          id: toolCallId,
          type: "data-file-changes",
          data,
        });
      const rejectBatch = (reason: unknown) => {
        const error = toolError(
          "FILE_CHANGE_REJECTED",
          reason,
          "Reread the path and submit corrected changes. For replace, oldString must match the current file exactly once.",
        );
        const files = paths.map((path) => ({
          path,
          status: FILE_STATUS.ERROR,
          error: error.message,
        }));
        publish({
          status: STATUS.ERROR,
          files,
          error: { message: error.message },
        });
        return { files, error };
      };

      let changes: ReturnType<typeof groupApplyChanges>;
      try {
        changes = groupApplyChanges(entries);
      } catch (error) {
        return rejectBatch(error);
      }
      paths = [...new Set(changes.map(({ path }) => path))];
      publish({
        status: STATUS.LOADING,
        files: paths.map((path) => ({ path, status: FILE_STATUS.PENDING })),
      });

      let result: Awaited<ReturnType<typeof applyProjectChanges>>;
      try {
        result = await applyProjectChanges(projectId, changes, { signal });
      } catch (error) {
        signal.throwIfAborted();
        return rejectBatch(error);
      }

      if (result.changedPaths.length) session.recordEdit();
      if (result.validation.status === "passed")
        session.recordTypecheckPassed();
      publish({
        status: STATUS.COMPLETE,
        files: paths.map((path) => ({ path, status: FILE_STATUS.SUCCESS })),
        ...(result.tscError ? { warning: result.tscError.slice(0, 500) } : {}),
      });

      const { contents, validation, tscError } = result;
      for (const { path, after } of contents) {
        session.recordPagePath(path, after !== null);
        session.editedPaths.add(path);
      }

      const imageNote = await imageNoteFor(projectId, contents);
      return {
        files: buildApplyChangesFiles(result.files, contents, {
          validation,
          tscError,
        }),
        validation,
        tscError,
        ...(imageNote ? { imageNote: imageNote.slice(0, 3_000) } : {}),
      };
    },
  });
