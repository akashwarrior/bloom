import { createHash } from "node:crypto";
import { matchesGlob } from "node:path";
import "server-only";

import { normalizeProjectPath } from "../projects/path.ts";
import type { RuntimeFile } from "./protocol.ts";
import {
  MAX_SOURCE_BYTES,
  MAX_SOURCE_FILE_BYTES,
  MAX_SOURCE_FILES,
  MODEL_HIDDEN_FILE_PATTERNS,
  MODEL_VISIBLE_ENV_EXAMPLE,
  SOURCE_EXCLUDED_SEGMENTS,
} from "./source-limits.ts";
import { diffLines } from "diff";

type TextEdit = { oldString: string; newString: string };

function occurrences(haystack: string, needle: string) {
  let count = 0;
  let index = 0;
  while (true) {
    const found = haystack.indexOf(needle, index);
    if (found === -1) return count;
    count++;
    index = found + 1;
  }
}

/** Where the file comes closest to a missed anchor, shown so the next attempt needs no extra read. */
function nearestText(content: string, anchor: string) {
  const lines = content.split("\n");
  const wanted = anchor
    .split("\n")
    .map((line) => line.trim())
    .filter((line) => line.length >= 12);
  for (const line of wanted) {
    const at = lines.findIndex((candidate) => candidate.trim() === line);
    if (at === -1) continue;
    const from = Math.max(0, at - 2);
    const shown = lines
      .slice(from, at + 6)
      .join("\n")
      .slice(0, 900);
    return ` The closest text starts at line ${from + 1}:\n${shown}`;
  }
  return "";
}

/**
 * Replaces exact text anchors in order. Each anchor must appear exactly once
 * in the file as it exists when that replacement is applied. Later edits see
 * the result of earlier edits.
 */
export function applyTextEdits(
  path: string,
  content: string,
  edits: TextEdit[],
) {
  let next = content;

  for (const [index, edit] of edits.entries()) {
    const label = `replacement ${index + 1}`;

    if (edit.oldString.length === 0) {
      throw new Error(`${path}: ${label} oldString must not be empty.`);
    }

    const first = next.indexOf(edit.oldString);
    if (first === -1) {
      throw new Error(
        `${path}: ${label} oldString was not found. Copy the exact current text, including indentation.${nearestText(next, edit.oldString) || " Reread the file first."}`,
      );
    }

    const count = occurrences(next, edit.oldString);
    if (count > 1) {
      throw new Error(
        `${path}: ${label} oldString appears ${count} times. Include more surrounding text so it matches exactly once.`,
      );
    }

    if (edit.oldString === edit.newString) {
      throw new Error(
        `${path}: ${label} newString is identical to oldString; make an actual change.`,
      );
    }

    next = `${next.slice(0, first)}${edit.newString}${next.slice(first + edit.oldString.length)}`;
  }

  if (next === content) {
    throw new Error(`${path}: replacement made no change.`);
  }

  return next;
}

const MAX_READ_FILE_BYTES = 80_000;
const MAX_READ_TOTAL_BYTES = 250_000;
const EXCLUDED_SEGMENTS = new Set<string>(SOURCE_EXCLUDED_SEGMENTS);

type WorkspaceFile = {
  content: string;
  bytes: number;
};

export type FileListInput = {
  patterns: string[];
  exclude?: string[];
  limit: number;
  cursor?: string;
};

export type FileReadInput = {
  path: string;
  startLine?: number;
  endLine?: number;
};

export type CodeSearchInput = {
  query: string;
  mode: "literal" | "regex";
  globs?: string[];
  caseSensitive: boolean;
  contextLines: number;
  maxResults: number;
};

export type AtomicFileChange =
  | { type: "create"; path: string; content: string }
  | { type: "edit"; path: string; edits: TextEdit[] }
  | { type: "delete"; path: string };

function workspaceFile(content: string): WorkspaceFile {
  return {
    content,
    bytes: Buffer.byteLength(content),
  };
}

function lineCount(content: string) {
  return content.length === 0 ? 0 : content.split("\n").length;
}

export function normalizeGlob(input: string) {
  const value = input
    .trim()
    .replaceAll("\\", "/")
    .replace(/^\.\/+/, "");
  if (
    !value ||
    value.startsWith("/") ||
    value === ".." ||
    value.startsWith("../") ||
    value.includes("/../") ||
    value.includes("\0")
  ) {
    throw new Error(`Invalid project glob: ${input}`);
  }
  return value;
}

export function isModelVisiblePath(path: string) {
  const segments = path.split("/");
  if (segments.some((segment) => EXCLUDED_SEGMENTS.has(segment))) return false;
  const name = segments.at(-1)?.toLowerCase() ?? "";
  return (
    name === MODEL_VISIBLE_ENV_EXAMPLE ||
    !MODEL_HIDDEN_FILE_PATTERNS.some((pattern) => pattern.test(name))
  );
}

function cursorKey(input: Omit<FileListInput, "cursor">) {
  return createHash("sha256")
    .update(JSON.stringify(input))
    .digest("hex")
    .slice(0, 16);
}

function encodeCursor(key: string, offset: number) {
  return Buffer.from(JSON.stringify({ key, offset }), "utf8").toString(
    "base64url",
  );
}

function decodeCursor(cursor: string, expectedKey: string) {
  try {
    const value = JSON.parse(
      Buffer.from(cursor, "base64url").toString("utf8"),
    ) as { key?: unknown; offset?: unknown };
    if (
      value.key !== expectedKey ||
      !Number.isInteger(value.offset) ||
      Number(value.offset) < 0
    ) {
      throw new Error("mismatch");
    }
    return Number(value.offset);
  } catch {
    throw new Error(
      "The listFiles cursor is invalid or belongs to another query",
    );
  }
}

/** Paginate the sorted runtime metadata after its inclusion globs have been applied. */
export function listSourceFiles(
  entries: RuntimeFile[],
  { patterns, exclude = [], limit, cursor }: FileListInput,
) {
  const key = cursorKey({ patterns, exclude, limit });
  const offset = cursor ? decodeCursor(cursor, key) : 0;
  const matching = entries.filter(
    ({ path }) =>
      isModelVisiblePath(path) &&
      !exclude.some((glob) => matchesGlob(path, glob)),
  );
  const files = matching
    .slice(offset, offset + limit)
    .map(({ path, size, content }) => ({
      path,
      bytes: size ?? Buffer.byteLength(content),
    }));
  const nextOffset = offset + files.length;
  const truncated = nextOffset < matching.length;
  return {
    files,
    truncated,
    ...(truncated ? { nextCursor: encodeCursor(key, nextOffset) } : {}),
  };
}

export function assertSafeRegex(source: string) {
  if (source.length > 300) {
    throw new Error("Regex queries are limited to 300 characters");
  }
  if (/\\[1-9]|\(\?<[=!]|\(\?[=!]/.test(source)) {
    throw new Error("Regex backreferences and lookarounds are not supported");
  }
  if (/\([^)]*[+*][^)]*\)[+*{]|(?:\.\*|\.\+)[+*{]/.test(source)) {
    throw new Error("Regex contains a potentially expensive nested quantifier");
  }
  if (/\([^)]*\|[^)]*\)[+*{]/.test(source)) {
    throw new Error("Regex cannot quantify an alternation group");
  }
  const quantifiers =
    source.match(/(?:[*+]\??|\{\d+(?:,\d*)?\}\??)/g)?.length ?? 0;
  if (quantifiers > 20) throw new Error("Regex contains too many quantifiers");
}

function validateSnapshot(files: Map<string, WorkspaceFile>) {
  // Targeted reads and create/delete batches can have no matching files.
  if (files.size > MAX_SOURCE_FILES) {
    throw new Error("Project exceeds the source file limit");
  }
  let total = 0;
  for (const [path, file] of files) {
    normalizeProjectPath(path);
    if (file.bytes > MAX_SOURCE_FILE_BYTES) {
      throw new Error(`${path} exceeds the 1 MB source-file limit`);
    }
    total += file.bytes;
  }
  if (total > MAX_SOURCE_BYTES) {
    throw new Error("Project exceeds the 20 MB source limit");
  }
}

function changedPathsBetween(
  before: Map<string, WorkspaceFile>,
  after: Map<string, WorkspaceFile>,
) {
  const paths = new Set([...before.keys(), ...after.keys()]);
  return [...paths]
    .filter((path) => before.get(path)?.content !== after.get(path)?.content)
    .sort();
}

export class SourceFiles {
  #files: Map<string, WorkspaceFile>;

  constructor(files: RuntimeFile[]) {
    this.#files = new Map(
      files.map((file) => [
        normalizeProjectPath(file.path),
        file.size === undefined
          ? workspaceFile(file.content)
          : { content: file.content, bytes: file.size },
      ]),
    );
    validateSnapshot(this.#files);
  }

  readBounded(requests: FileReadInput[]) {
    let remainingBytes = MAX_READ_TOTAL_BYTES;
    return {
      files: requests.map((request) => {
        const path = normalizeProjectPath(request.path);
        if (!isModelVisiblePath(path)) {
          return {
            status: "error" as const,
            path,
            error: "This path is unavailable to the coding agent",
          };
        }
        const file = this.#files.get(path);
        if (!file)
          return { status: "error" as const, path, error: "File not found" };

        const lines = file.content ? file.content.split("\n") : [];
        const startLine = request.startLine ?? 1;
        const requestedEnd = request.endLine ?? Math.max(lines.length, 1);
        if (requestedEnd < startLine) {
          return {
            status: "error" as const,
            path,
            error: "endLine must be greater than or equal to startLine",
          };
        }
        if (startLine > Math.max(lines.length, 1)) {
          return {
            status: "error" as const,
            path,
            error: `startLine exceeds the file's ${lines.length} lines`,
          };
        }

        const endLimit = Math.min(requestedEnd, lines.length);
        const selected: string[] = [];
        let usedBytes = 0;
        let endLine = startLine - 1;
        const byteLimit = Math.min(MAX_READ_FILE_BYTES, remainingBytes);
        for (let line = startLine; line <= endLimit; line++) {
          const value = `${line}\t${lines[line - 1]}`;
          const bytes =
            Buffer.byteLength(value) + (selected.length > 0 ? 1 : 0);
          if (usedBytes + bytes > byteLimit) break;
          selected.push(value);
          usedBytes += bytes;
          endLine = line;
        }
        if (selected.length === 0 && startLine <= endLimit) {
          return {
            status: "error" as const,
            path,
            error:
              "The requested line exceeds the remaining read response budget",
          };
        }
        remainingBytes -= usedBytes;
        const truncated = endLine < endLimit;
        return {
          status: "ok" as const,
          path,
          content: selected.join("\n"),
          startLine,
          endLine: Math.max(endLine, startLine),
          totalLines: lines.length,
          truncated,
          ...(truncated ? { nextStartLine: endLine + 1 } : {}),
        };
      }),
    };
  }

  applyAtomic(changes: AtomicFileChange[]) {
    const before = this.#files;
    const next = new Map(before);
    const occupied = new Set<string>();
    const normalized = changes.map((change) => {
      const source = normalizeProjectPath(change.path);
      if (!isModelVisiblePath(source)) {
        throw new Error(`${source} is unavailable to the coding agent`);
      }
      if (occupied.has(source)) {
        throw new Error(
          `${source} appears more than once in this mutation batch`,
        );
      }
      occupied.add(source);
      return { ...change, path: source };
    });

    const summaries: Array<{
      path: string;
      operation: "created" | "edited" | "deleted";
      addedLines: number;
      deletedLines: number;
    }> = [];
    for (const change of normalized) {
      const { path } = change;
      const existing = before.get(path);
      if (change.type === "create") {
        next.set(path, workspaceFile(change.content));
        summaries.push({
          path,
          operation: "created",
          addedLines: lineCount(change.content),
          deletedLines: existing ? lineCount(existing.content) : 0,
        });
        continue;
      }

      if (!existing) throw new Error(`${path} does not exist`);
      if (change.type === "delete") {
        next.delete(path);
        summaries.push({
          path,
          operation: "deleted",
          addedLines: 0,
          deletedLines: lineCount(existing.content),
        });
      } else {
        const content = applyTextEdits(path, existing.content, change.edits);
        next.set(path, workspaceFile(content));
        summaries.push({
          path,
          operation: "edited",
          ...lineChanges(existing.content, content),
        });
      }
    }
    validateSnapshot(next);
    this.#files = next;
    return {
      files: summaries,
      changedPaths: changedPathsBetween(before, next),
    };
  }

  toSourceFiles() {
    return [...this.#files.entries()]
      .map(([path, file]) => ({ path, content: file.content }))
      .sort((a, b) => a.path.localeCompare(b.path));
  }
}

function lineChanges(before: string, after: string) {
  let addedLines = 0;
  let deletedLines = 0;

  for (const change of diffLines(before, after)) {
    if (change.added) {
      addedLines += change.count ?? 0;
    } else if (change.removed) {
      deletedLines += change.count ?? 0;
    }
  }

  return { addedLines, deletedLines };
}

function sourceContentSha256(file: RuntimeFile) {
  return createHash("sha256")
    .update(file.content, file.encoding ?? "utf8")
    .digest("hex");
}

/** Compares a snapshot against revision file hashes without loading file contents. */
export function changedSourcePathsByHash(
  before: Array<{ path: string; sha256: string }>,
  after: RuntimeFile[],
) {
  const beforeByPath = new Map(before.map((file) => [file.path, file.sha256]));
  const afterByPath = new Map(
    after.map((file) => [file.path, sourceContentSha256(file)]),
  );
  const paths = new Set([...beforeByPath.keys(), ...afterByPath.keys()]);
  return [...paths]
    .filter((path) => beforeByPath.get(path) !== afterByPath.get(path))
    .sort();
}
