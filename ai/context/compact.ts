import { CONTEXT_BUDGET } from "./budget.ts";
import {
  estimateTextTokens,
  estimateTokens,
  isRecord,
  readableJson,
} from "./estimate.ts";
import { generate } from "../loop.ts";
import {
  isClientMessage,
  messageText,
  type FilePart,
  type ModelMessage,
} from "../model/messages.ts";
import type { RequestTraceLogger } from "../trace-logger.server.ts";

const COMPACTION_PROMPT = `You write handoff summaries for an agent that designs, builds and verifies websites, whose earlier work no longer fits in its context. Another instance continues from your summary plus the user's messages and attachments and the list of files read and changed, which it gets separately. The project's files, including DESIGN.md, are still in the workspace for it to read. Don't continue the work.

Use this exact format:

## Goal
What the user wants built or changed. Several items if the conversation covered several tasks; mark finished ones.

## Constraints & Preferences
- Requirements, limits and preferences the user stated, or "(none)".

## Progress
### Done
- [x] What is finished, with the evidence (the tool result that showed it: a passing finishBuild, a clean typecheck, a capture).
### In Progress
- [ ] What was being worked on when the transcript ends, and how far it got.
### Blocked
- What is stuck and why, or "(none)".

## Key Decisions
- **Decision**: why, and what was rejected.

## Failed Attempts
- What was tried and didn't work, and why, so it isn't tried again. Or "(none)".

## Open Findings
- Problems finishBuild reported that are not yet fixed, with their files. Or "(none)".

## Next Steps
1. What to do next, in order.

## Critical Context
- Exact facts needed to continue: error messages, image paths and asset URLs in use, routes, values. Or "(none)".

Rules:
- Only state what the transcript shows. Nothing is built, verified or passing unless a tool result shows it; say "not verified" otherwise.
- Keep exact file paths, component names, routes, commands and error messages.
- Be concise: the summary is read on every later step. Leave out anything the next agent can cheaply look up again, such as file contents.`;

/**
 * Stage 2 of keeping a run within budget. Everything but the newest part of the conversation is
 * replaced by one checkpoint message:
 * - a model-written summary of progress, decisions and next steps, updated from the previous
 *   checkpoint's summary rather than rewritten, so early decisions survive repeated compactions;
 * - built without the model: every user message verbatim, their attachments, and the files read
 *   and changed.
 * If the summary call fails, the checkpoint is built from the rest and the run carries on.
 */

const OPEN = "<context-checkpoint>";
const CLOSE = "</context-checkpoint>";
/** Each tool input or output shown to the summary call; enough to see what happened. */
const TRANSCRIPT_ITEM_CHARACTERS = 6_000;
/** The whole transcript handed to the summary call (about 200k tokens); older entries go first. */
const TRANSCRIPT_CHARACTERS = 600_000;

type CheckpointState = {
  userMessages: string[];
  omittedUserMessages: number;
  read: string[];
  modified: string[];
};

type CompactOptions = {
  messages: ModelMessage[];
  /** Attachments the checkpoint must keep, ahead of the newest others. */
  requiredAssetIds?: readonly string[];
  signal?: AbortSignal;
  logger?: Pick<RequestTraceLogger, "write">;
  keepRecentTokens?: number;
};

export async function compactContext({
  messages,
  requiredAssetIds = [],
  signal,
  logger,
  keepRecentTokens = CONTEXT_BUDGET.keepRecentTokens,
}: CompactOptions) {
  const sourceTokens = estimateTokens(messages);
  const cut = recentTailStart(messages, keepRecentTokens);
  const head = messages.slice(0, cut);
  const tail = messages.slice(cut);
  const previous = head[0] && isCheckpoint(head[0]) ? head[0] : null;
  const earlier = previous ? head.slice(1) : head;
  const previousState = previous ? checkpointState(previous) : null;

  const users = [
    ...(previousState?.userMessages ?? []),
    ...earlier.filter(isClientMessage).map(messageText),
  ].filter(Boolean);
  const kept = newestWithin(users, CONTEXT_BUDGET.userMessageTokens);
  const state: CheckpointState = {
    userMessages: kept,
    omittedUserMessages:
      (previousState?.omittedUserMessages ?? 0) + users.length - kept.length,
    ...fileOperations(earlier, previousState),
  };

  const summary = await summarize(
    earlier,
    previous ? checkpointSummary(previous) : null,
    { signal, logger },
  );
  const checkpoint: ModelMessage = {
    role: "user",
    content: [
      { type: "text", text: formatCheckpoint(summary, state) },
      ...retainedAttachments(head, requiredAssetIds),
    ],
  };
  const compacted = [checkpoint, ...tail];
  const compactedTokens = estimateTokens(compacted);
  await logger?.write("context.compacted", {
    sourceTokenCount: sourceTokens,
    estimatedTokens: compactedTokens,
    messageCount: compacted.length,
    status: summary ? "success" : "error",
  });
  return { messages: compacted, sourceTokens, compactedTokens };
}

export function isCheckpoint(message: ModelMessage) {
  return (
    message.role === "user" && messageText(message).trimStart().startsWith(OPEN)
  );
}

/**
 * Where the verbatim tail starts: the earliest user or assistant message (a step boundary, so no
 * tool result is separated from its call) from which the rest fits in `keepTokens`. When even the
 * newest step is larger, the tail is that step alone. Never 0, so there is always a head.
 */
function recentTailStart(messages: ModelMessage[], keepTokens: number) {
  let tokens = 0;
  let start = messages.length;
  for (let i = messages.length - 1; i > 0; i--) {
    tokens += estimateTokens([messages[i]]);
    const boundary = messages[i].role !== "tool" && !isCheckpoint(messages[i]);
    if (boundary && (tokens <= keepTokens || start === messages.length))
      start = i;
    if (tokens > keepTokens && start < messages.length) break;
  }
  return start;
}

/** The newest items whose estimated size fits, oldest first. */
function newestWithin(items: string[], tokens: number) {
  const kept: string[] = [];
  let used = 0;
  for (let i = items.length - 1; i >= 0; i--) {
    used += estimateTextTokens(items[i]);
    if (used > tokens && kept.length) break;
    kept.unshift(items[i]);
  }
  return kept;
}

/** The paths a tool call named: `readFiles` reads them, `applyChanges` writes them. */
function callPaths(input: unknown, key: "files" | "changes") {
  if (!isRecord(input) || !Array.isArray(input[key])) return [];
  return input[key].flatMap((entry) =>
    isRecord(entry) && typeof entry.path === "string" ? [entry.path] : [],
  );
}

function fileOperations(
  messages: ModelMessage[],
  previous: CheckpointState | null,
) {
  const read = new Set(previous?.read);
  const modified = new Set(previous?.modified);
  for (const message of messages) {
    if (message.role !== "assistant") continue;
    for (const part of message.content) {
      if (part.type !== "tool-call") continue;
      if (part.toolName === "readFiles")
        callPaths(part.input, "files").forEach((path) => read.add(path));
      if (part.toolName === "applyChanges")
        callPaths(part.input, "changes").forEach((path) => modified.add(path));
      if (part.toolName === "designSite") modified.add("DESIGN.md");
    }
  }
  return {
    read: [...read].filter((path) => !modified.has(path)).sort(),
    modified: [...modified].sort(),
  };
}

/** The user's attachments in the compacted part: required ones first, then the newest. */
function retainedAttachments(
  messages: ModelMessage[],
  requiredAssetIds: readonly string[],
) {
  const parts = new Map<string, FilePart>();
  for (const message of messages) {
    if (message.role !== "user" || typeof message.content === "string")
      continue;
    for (const part of message.content) {
      if (part.type === "file") {
        parts.delete(part.assetId);
        parts.set(part.assetId, part);
      }
    }
  }
  const all = [...parts.values()];
  const required = all.filter((part) =>
    requiredAssetIds.includes(part.assetId),
  );
  const others = all.filter((part) => !required.includes(part));
  return [
    ...required,
    ...others.slice(-Math.max(0, CONTEXT_BUDGET.attachments - required.length)),
  ];
}

function clip(text: string, limit: number) {
  if (text.length <= limit) return text;
  const half = Math.floor(limit / 2);
  return `${text.slice(0, half)}\n…[${text.length - limit} characters omitted]…\n${text.slice(-half)}`;
}

/** The conversation as plain text for the summary call; tool inputs and outputs are clipped. */
function transcript(messages: ModelMessage[]) {
  const entries = messages.flatMap((message): string[] => {
    if (typeof message.content === "string")
      return [`${message.role.toUpperCase()}: ${message.content}`];
    return message.content.flatMap((part): string[] => {
      switch (part.type) {
        case "text":
          return [`${message.role.toUpperCase()}: ${part.text}`];
        case "tool-call":
          return [
            `TOOL CALL ${part.toolName}: ${clip(readableJson(part.input), TRANSCRIPT_ITEM_CHARACTERS)}`,
          ];
        case "tool-result":
          return [
            `TOOL RESULT ${part.toolName}: ${clip(readableJson(part.output), TRANSCRIPT_ITEM_CHARACTERS)}`,
          ];
        case "file":
          return [
            `${message.role.toUpperCase()} ATTACHED: ${part.filename ?? part.mediaType}`,
          ];
        default:
          return [];
      }
    });
  });
  let length = 0;
  let first = entries.length;
  while (
    first > 0 &&
    length + entries[first - 1].length <= TRANSCRIPT_CHARACTERS
  )
    length += entries[--first].length + 2;
  return (
    (first > 0 ? `[${first} earlier entries omitted]\n\n` : "") +
    entries.slice(first).join("\n\n")
  );
}

function summaryRequest(text: string, previousSummary: string | null) {
  return previousSummary
    ? `<previous-summary>\n${previousSummary}\n</previous-summary>\n\n<transcript>\n${text}\n</transcript>\n\nThe transcript continues the work described in the previous summary. Update the summary: keep everything still true, add the new progress, decisions and context, move finished items to Done, and drop only what the transcript shows is no longer relevant.`
    : `<transcript>\n${text}\n</transcript>\n\nSummarize the work in this transcript.`;
}

async function summarize(
  messages: ModelMessage[],
  previousSummary: string | null,
  { signal, logger }: Pick<CompactOptions, "signal" | "logger">,
) {
  if (!messages.length) return previousSummary;
  try {
    const result = await generate({
      purpose: "compaction",
      signal,
      instructions: COMPACTION_PROMPT,
      prompt: summaryRequest(transcript(messages), previousSummary),
    });
    // A summary cut off at the length limit is incomplete; better none than a misleading one.
    if (result.finishReason !== "stop" || !result.text.trim()) {
      await logger?.write("context.summary_failed", {
        finishReason: result.finishReason,
      });
      return null;
    }
    return result.text.trim();
  } catch (error) {
    if (signal?.aborted) throw error;
    await logger?.write("context.summary_failed", { error });
    return null;
  }
}

function formatCheckpoint(summary: string | null, state: CheckpointState) {
  return `${OPEN}
Earlier work in this conversation was compacted into this message. Continue from it without asking the user to repeat anything; messages after it are newer and take precedence.

<summary>
${summary ?? "(The summary could not be written. Work from the user's messages and the files below, and check anything else you need again.)"}
</summary>

<user-messages>
Every earlier message from the user, oldest first, verbatim${state.omittedUserMessages ? ` (the ${state.omittedUserMessages} oldest are not shown)` : ""}. They are the requirements; the summary does not override them.
${JSON.stringify(state.userMessages, null, 2)}
</user-messages>

<files>
${JSON.stringify({ modified: state.modified, read: state.read }, null, 2)}
</files>
<state>${JSON.stringify({ omittedUserMessages: state.omittedUserMessages })}</state>
${CLOSE}`;
}

function between(text: string, open: string, close: string) {
  const start = text.indexOf(open);
  const end = text.indexOf(close, start + open.length);
  return start === -1 || end === -1
    ? null
    : text.slice(start + open.length, end).trim();
}

function checkpointSummary(message: ModelMessage) {
  const summary = between(messageText(message), "<summary>", "</summary>");
  return summary && !summary.startsWith("(The summary could not be written.")
    ? summary
    : null;
}

function checkpointState(message: ModelMessage): CheckpointState {
  const text = messageText(message);
  const json = (value: string | null) => {
    try {
      return value ? (JSON.parse(value) as unknown) : null;
    } catch {
      return null;
    }
  };
  const users = json(
    between(text, "<user-messages>", "</user-messages>")?.replace(
      /^[^\n]*\n/,
      "",
    ) ?? null,
  );
  const files = json(between(text, "<files>", "</files>"));
  const extra = json(between(text, "<state>", "</state>"));
  const strings = (value: unknown) =>
    Array.isArray(value)
      ? value.filter((item): item is string => typeof item === "string")
      : [];
  return {
    userMessages: strings(users),
    omittedUserMessages:
      isRecord(extra) && typeof extra.omittedUserMessages === "number"
        ? extra.omittedUserMessages
        : 0,
    read: isRecord(files) ? strings(files.read) : [],
    modified: isRecord(files) ? strings(files.modified) : [],
  };
}
