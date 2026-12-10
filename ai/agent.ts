import type { BuildSession } from "@/ai/build-session";
import { CONTEXT_BUDGET } from "@/ai/context/budget";
import { compactContext } from "@/ai/context/compact";
import { estimateTokens } from "@/ai/context/estimate";
import { pruneToolOutputs } from "@/ai/context/prune";
import { runLoop, type FinishReason } from "@/ai/loop";
import { projectAssets } from "@/ai/model/assets.server";
import {
  harnessNote,
  type FilePart,
  type ModelMessage,
  type UserMessage,
} from "@/ai/model/messages";
import basePrompt from "@/ai/prompts/base.md";
import buildPrompt from "@/ai/prompts/build.md";
import designPrompt from "@/ai/prompts/design.md";
import explainInterfacePrompt from "@/ai/prompts/explain-interface.md";
import interfaceDesignPrompt from "@/ai/prompts/interface-design.md";
import { tools as buildTools } from "@/ai/tools";
import type { RequestTraceLogger } from "@/ai/trace-logger.server";
import type { UIChunk } from "@/ai/ui-stream";

function buildSystemPrompt() {
  const currentDate = new Date().toISOString().slice(0, 10);
  return [
    basePrompt.trim().replace("{{CURRENT_DATE}}", currentDate),
    buildPrompt.trim(),
    designPrompt.trim(),
    interfaceDesignPrompt.trim(),
    explainInterfacePrompt.trim(),
  ].join("\n\n");
}

/**
 * Keeps only reasoning the API will accept back. Meta rejects a reasoning item that has no
 * encrypted content or is not followed by the assistant's text or a tool call (a run stopped
 * while thinking). Dropping one is allowed; that step just loses its chain of thought.
 */
export function replayableReasoning(messages: ModelMessage[]): ModelMessage[] {
  return messages.flatMap((message): ModelMessage[] => {
    if (message.role !== "assistant") return [message];
    const content = message.content.filter(
      (part, index, parts) =>
        part.type !== "reasoning" ||
        (Boolean(part.encrypted) &&
          parts
            .slice(index + 1)
            .some(
              (later) => later.type === "text" || later.type === "tool-call",
            )),
    );
    if (content.length === message.content.length) return [message];
    return content.length > 0 ? [{ ...message, content }] : [];
  });
}

const clip = (value: unknown, length: number) =>
  String(value ?? "")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, length);
const asObject = (value: unknown): Record<string, unknown> =>
  value && typeof value === "object" ? (value as Record<string, unknown>) : {};
const asList = (value: unknown): unknown[] =>
  Array.isArray(value) ? value : [];

function summarizeToolCall(
  toolName: string,
  rawInput: unknown,
  rawOutput: unknown,
) {
  const input = asObject(rawInput);
  const output = asObject(rawOutput);
  const error = asObject(output.error);
  const failure =
    typeof error.code === "string"
      ? `${error.code}: ${clip(error.message, 160)}`
      : null;
  switch (toolName) {
    case "applyChanges": {
      const changes = asList(input.changes).map(
        (change) =>
          `${clip(asObject(change).type, 10)} ${clip(asObject(change).path, 60)}`,
      );
      const notes = ["imageNote"].filter((key) => key in output);
      const tsc =
        typeof output.tscError === "string"
          ? `tsc: ${clip(output.tscError.split("\n")[0], 160)}`
          : null;
      return {
        input: clip(changes.join(", "), 400),
        output: clip(
          [
            failure ?? "ok",
            tsc,
            notes.length ? `notes: ${notes.join(", ")}` : null,
          ]
            .filter(Boolean)
            .join("; "),
          400,
        ),
      };
    }
    case "webScrape": {
      const extras = [
        asList(input.actions).length
          ? `${asList(input.actions).length} actions`
          : null,
        input.motion ? "motion" : null,
        input.deep_scrape ? "deep" : null,
      ].filter(Boolean);
      const diagnostics = asList(output.diagnostics);
      const parts = [
        failure,
        diagnostics.length
          ? `${diagnostics.length} diagnostics, first: ${clip(asObject(diagnostics[0]).message, 160)}`
          : null,
        asList(output.brokenImages).length
          ? `brokenImages: ${asList(output.brokenImages).join(", ")}`
          : null,
        output.interactionError
          ? `interactionError: ${clip(output.interactionError, 160)}`
          : null,
      ].filter(Boolean);
      return {
        input: clip(
          `${input.url ?? ""} ${input.viewport ?? "desktop"}${extras.length ? `, ${extras.join(", ")}` : ""}`,
          400,
        ),
        output: clip(parts.join("; ") || "ok", 400),
      };
    }
    case "generateAsset": {
      const assets = asList(input.assets).map(
        (asset) =>
          `${clip(asObject(asset).name, 40)}${asObject(asset).crop ? " (crop)" : ""}${asObject(asset).reference_url ? " (ref)" : ""}`,
      );
      const results = asList(output.assets).map((asset) => {
        const entry = asObject(asset);
        const code = asObject(entry.error).code;
        return `${clip(entry.name, 40)}: ${entry.status === "success" ? "success" : clip(code ?? "error", 60)}`;
      });
      return {
        input: clip(assets.join(", "), 400),
        output: clip(failure ?? results.join("; "), 400),
      };
    }
    case "runCommand": {
      const stderr = clip(
        String(output.stderr ?? "")
          .split("\n")
          .find((line) => line.trim()),
        160,
      );
      return {
        input: clip([input.executable, ...asList(input.args)].join(" "), 200),
        output: clip(
          `exit ${output.exitCode ?? "?"}${stderr ? `: ${stderr}` : ""}`,
          400,
        ),
      };
    }
    case "readFiles":
      return {
        input: clip(
          asList(input.files)
            .map((file) => asObject(file).path)
            .join(", "),
          400,
        ),
        output: clip(failure ?? `${asList(output.files).length} files`, 400),
      };
    case "listFiles":
      return {
        input: clip(asList(input.patterns).join(", "), 400),
        output: clip(failure ?? `${asList(output.files).length} files`, 400),
      };
    case "searchCode":
      return {
        input: clip(
          `${input.query ?? ""}${asList(input.globs).length ? ` in ${asList(input.globs).join(", ")}` : ""}`,
          400,
        ),
        output: clip(
          failure ?? `${asList(output.matches).length} matches`,
          400,
        ),
      };
    case "finishBuild": {
      const blocking = asList(output.blocking)
        .slice(0, 3)
        .map((line) => clip(line, 100));
      return {
        input: "",
        output: clip(
          output.status === "passed"
            ? "passed"
            : `failed: ${blocking.join(" | ")}`,
          400,
        ),
      };
    }
    default:
      return {
        input: clip(
          Array.isArray(rawInput)
            ? ""
            : Object.entries(input)
                .map(([key, value]) =>
                  Array.isArray(value)
                    ? `${key}: ${value.map((item) => (typeof item === "string" ? item : clip(asObject(item).name ?? "…", 30))).join(", ")}`
                    : key,
                )
                .join("; "),
          400,
        ),
        output: clip(failure ?? "ok", 400),
      };
  }
}

/** A build includes the design pass, writing pages and assets, and browser verification. */
const STEP_LIMIT = 100;
/** From here on the agent is told to finish instead of being cut off mid-edit. */
const WRAP_UP_STEPS = 10;
/** Tools whose failure means the source may be half-written; the run then cannot be committed as is. */
const SOURCE_TOOLS = new Set(["designSite", "applyChanges"]);

const SCAFFOLD_FILES = new Set([
  "app/globals.css",
  "app/layout.tsx",
  "app/page.tsx",
  "app/icon.svg",
  "lib/utils.ts",
]);

/** What the project already is, so the first step is the work instead of a look around. */
function projectState(paths: string[], designed: boolean) {
  const authored = paths
    .filter(
      (path) =>
        /^(?:app|components|lib)\//.test(path) && path !== "app/icon.svg",
    )
    .sort();
  if (!designed && authored.every((path) => SCAFFOLD_FILES.has(path))) {
    return "The project is an empty scaffold. `app/page.tsx` is a placeholder. Submit the design with `designSite` before writing the UI.";
  }
  const listed = authored.slice(0, 80).join(", ");
  const more = authored.length > 80 ? `, and ${authored.length - 80} more` : "";
  return designed
    ? `Project state: it has an applied design, described in DESIGN.md. Source files: ${listed}${more}.`
    : `This project has no applied design. Submit the design with \`designSite\` before editing the UI. Source files: ${listed}${more}.`;
}

/**
 * This turn's facts, sent just before the user's message and stored with it, so later turns
 * resend the same history and the cached prefix still matches. A regenerated design also gets
 * the reply it replaces, to compare against.
 */
export function turnContext({
  paths,
  designed,
  replaced,
}: {
  paths: string[];
  designed: boolean;
  replaced: { focus: string; screenshotAssetId: string | null } | null;
}): UserMessage {
  const state = projectState(paths, designed);
  if (!replaced) return harnessNote(state);
  const screenshot: FilePart[] = replaced.screenshotAssetId
    ? [
        {
          type: "file",
          mediaType: "image/webp",
          assetId: replaced.screenshotAssetId,
        },
      ]
    : [];
  return harnessNote(
    `${state}\n\nThe user regenerated an answer that created a design. Use the previous design as a comparison. Choose a different composition and content hierarchy within the original brief. Preserve any layout or reference the user explicitly required. A palette or font change alone repeats the previous layout.\nPrevious design being replaced. Its recorded direction: ${replaced.focus || "(unavailable)"}`,
    screenshot,
  );
}

export type AgentOutcome = {
  /** The model or the stream failed (not a stop). */
  generationFailed: boolean;
  /** Source tools whose last call failed. */
  failedSourceTools: Set<string>;
  /** The working context at the end, for storing as a checkpoint. */
  finalMessages: ModelMessage[];
  /** Everything the run added to the conversation, in order: stored and replayed as the turn. */
  responseMessages: ModelMessage[];
  completedStep: boolean;
  compacted: boolean;
  awaitingUserInput: boolean;
  /** The reply: the last step's text. */
  text: string;
  finishReason?: FinishReason;
};

export async function runAgent({
  projectId,
  session,
  logger,
  signal,
  write,
  messages: history,
  requiredAssetIds,
}: {
  projectId: string;
  session: BuildSession;
  logger: RequestTraceLogger;
  signal: AbortSignal;
  write: (chunk: UIChunk) => void;
  /** The conversation so far, ending with the message to act on. */
  messages: ModelMessage[];
  /** Attachments compaction must keep: the ones the latest message sent. */
  requiredAssetIds: string[];
}): Promise<AgentOutcome> {
  const tools = buildTools({ projectId, write, signal, logger, session });
  const messages = replayableReasoning(history);
  const outcome: AgentOutcome = {
    generationFailed: false,
    failedSourceTools: new Set(),
    finalMessages: messages,
    responseMessages: [],
    completedStep: false,
    compacted: false,
    awaitingUserInput: false,
    text: "",
  };

  await logger.write("generation.started", { messageCount: messages.length });
  try {
    const result = await runLoop({
      purpose: "agent",
      promptCacheKey: projectId,
      instructions: buildSystemPrompt(),
      messages,
      tools,
      maxSteps: STEP_LIMIT,
      signal,
      write,
      readAsset: projectAssets(projectId).read,

      prepareStep: async ({ messages: stepMessages, steps }) => {
        let prepared = stepMessages;
        const stepsLeft = STEP_LIMIT - steps.length;
        const estimatedTokens = estimateTokens(prepared);
        const previous = steps.at(-1);
        const reportedInputTokens = previous
          ? previous.usage.inputTokens + previous.usage.cachedInputTokens
          : 0;
        // The provider's count covers the last step; the estimate also covers its new tool results.
        const sourceTokenCount = Math.max(estimatedTokens, reportedInputTokens);
        await logger.write("context.token_check", {
          stepNumber: steps.length,
          estimatedTokens,
          reportedInputTokens,
          sourceTokenCount,
          tokenLimit: CONTEXT_BUDGET.compactAt,
        });

        if (sourceTokenCount >= CONTEXT_BUDGET.compactAt) {
          try {
            const compacted = await compactContext({
              messages: prepared,
              requiredAssetIds,
              signal,
              logger,
            });
            prepared = compacted.messages;
            outcome.compacted = true;
            write({
              type: "data-context-compaction",
              data: {
                sourceTokenCount: compacted.sourceTokens,
                compactedTokenCount: compacted.compactedTokens,
              },
            });
          } catch (error) {
            if (signal.aborted) throw error;
            await logger.write("context.compaction_bypassed", {
              error,
              sourceTokenCount,
            });
          }
        } else if (sourceTokenCount >= CONTEXT_BUDGET.pruneAt) {
          const pruned = pruneToolOutputs(prepared);
          if (pruned.clearedCount) {
            prepared = pruned.messages;
            await logger.write("context.pruned", {
              sourceTokenCount,
              estimatedTokens: estimateTokens(prepared),
              messageCount: pruned.clearedCount,
            });
          }
        }

        // Sent once, and kept by later steps like any other message.
        if (stepsLeft === WRAP_UP_STEPS) {
          prepared = [
            ...prepared,
            harnessNote(
              `Only ${WRAP_UP_STEPS} steps remain in this run before it is cut off. Stop revising. Make sure the page builds, capture desktop and mobile, call finishBuild once, then write the final message and report anything unfinished plainly.`,
            ),
          ];
        }
        outcome.finalMessages = prepared;
        return prepared;
      },

      onStepEnd: async (step) => {
        outcome.completedStep = true;
        const {
          inputTokens,
          cachedInputTokens,
          outputTokens,
          reasoningTokens,
        } = step.usage;
        await logger.write("generation.step", {
          stepNumber: step.stepNumber,
          modelId: step.modelId,
          finishReason: step.finishReason,
          durationMs: step.durationMs,
          reportedInputTokens: inputTokens + cachedInputTokens,
          inputTokens,
          cachedTokens: cachedInputTokens,
          outputTokens,
          reasoningTokens,
        });
      },

      onToolStart: (call) =>
        logger.write("tool.execution_started", {
          toolCallId: call.toolCallId,
          toolName: call.toolName,
        }),
      onToolEnd: async ({ toolCall, executed, output, error, durationMs }) => {
        if (!executed) {
          // Which rule the input broke, without the input itself.
          await logger.write("tool.call_rejected", {
            toolCallId: toolCall.toolCallId,
            toolName: toolCall.toolName,
            detail: error?.replace(/\s+/g, " ").trim(),
          });
          return;
        }
        const object =
          output && typeof output === "object"
            ? (output as Record<string, unknown>)
            : null;
        const failure = object?.error;
        const failed =
          Boolean(error) ||
          Boolean(failure) ||
          object?.status === "error" ||
          object?.status === "failed";
        if (SOURCE_TOOLS.has(toolCall.toolName)) {
          if (failed) outcome.failedSourceTools.add(toolCall.toolName);
          else outcome.failedSourceTools.delete(toolCall.toolName);
        }
        const code =
          failure && typeof failure === "object" && "code" in failure
            ? (failure as { code: unknown }).code
            : undefined;
        const summary = summarizeToolCall(
          toolCall.toolName,
          toolCall.input,
          output,
        );
        await logger.write("tool.execution_finished", {
          toolCallId: toolCall.toolCallId,
          toolName: toolCall.toolName,
          durationMs,
          input: summary.input,
          output: summary.output,
          status: failed ? "error" : "success",
          errorCode:
            typeof code === "string" && /^[A-Z][A-Z0-9_]{0,79}$/.test(code)
              ? code
              : undefined,
        });
      },
    });
    outcome.finalMessages = result.messages;
    outcome.responseMessages = result.responseMessages;
    outcome.text = result.text;
    outcome.finishReason = result.finishReason;
    outcome.awaitingUserInput = result.awaitingClient;
  } catch (error) {
    if (signal.aborted) throw error;
    outcome.generationFailed = true;
    await logger.write("generation.source_error", { error });
  }
  await logger.write("generation.finished", {
    finishReason: outcome.finishReason,
    finalTextCharacters: outcome.text.length,
  });
  return outcome;
}
