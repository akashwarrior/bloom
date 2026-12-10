import type { ResponseStreamEvent } from "openai/resources/responses/responses";

import { modelClient, requestSettings, type ModelPurpose } from "./config.ts";
import type {
  AssistantPart,
  ModelMessage,
  ToolCallPart,
  ToolResultPart,
} from "./model/messages.ts";
import {
  responsesInput,
  responsesTools,
  type ReadAsset,
} from "./model/responses.ts";
import { modelOutputOf, type ToolSet } from "./tools/tool.ts";
import type { UIChunk } from "./ui-stream.ts";

/**
 * The agent loop: stream a step from the model, run the tools it calls as each call arrives, add
 * the results, and repeat until the model answers without tools.
 */

export type FinishReason =
  "stop" | "length" | "content-filter" | "tool-calls" | "other";

type StepUsage = {
  inputTokens: number;
  cachedInputTokens: number;
  outputTokens: number;
  reasoningTokens: number;
};

type LoopStep = {
  stepNumber: number;
  modelId: string;
  content: AssistantPart[];
  toolResults: ToolResultPart[];
  finishReason: FinishReason;
  usage: StepUsage;
  /** The visible text the step wrote. */
  text: string;
  durationMs: number;
};

type ToolEnd = {
  toolCall: ToolCallPart;
  /** False when the input was rejected before the tool ran. */
  executed: boolean;
  /** What the tool returned, or undefined when it threw or was rejected. */
  output?: unknown;
  error?: string;
  durationMs: number;
};

type LoopOptions = {
  purpose: ModelPurpose;
  promptCacheKey?: string;
  instructions: string;
  messages: ModelMessage[];
  tools: ToolSet;
  maxSteps: number;
  signal: AbortSignal;
  write?: (chunk: UIChunk) => void;
  readAsset?: ReadAsset;
  /** Returns the context to use from this step on (pruned, compacted, or with a note added). */
  prepareStep?: (context: {
    messages: ModelMessage[];
    steps: LoopStep[];
  }) => Promise<ModelMessage[]>;
  onStepEnd?: (step: LoopStep) => Promise<void> | void;
  onToolStart?: (toolCall: ToolCallPart) => Promise<void> | void;
  onToolEnd?: (event: ToolEnd) => Promise<void> | void;
};

type LoopResult = {
  /** The working context at the end (compacted, if it was). */
  messages: ModelMessage[];
  /** Everything this run added to the conversation, in order: for storing and replaying the turn. */
  responseMessages: ModelMessage[];
  steps: LoopStep[];
  finishReason: FinishReason;
  /** The last step's text: the reply. */
  text: string;
  /** The run stopped on a tool the client answers (a question to the user). */
  awaitingClient: boolean;
};

const EMPTY_USAGE: StepUsage = {
  inputTokens: 0,
  cachedInputTokens: 0,
  outputTokens: 0,
  reasoningTokens: 0,
};

function errorText(error: unknown) {
  return error instanceof Error ? error.message : String(error);
}

export async function runLoop(options: LoopOptions): Promise<LoopResult> {
  const { tools, signal, write = () => {} } = options;
  let messages = options.messages;
  const responseMessages: ModelMessage[] = [];
  const steps: LoopStep[] = [];
  const assetCache = new Map<string, string>();
  const definitions = responsesTools(tools);
  const offered = definitions.map(({ name }) => name);
  const add = (message: ModelMessage) => {
    messages = [...messages, message];
    responseMessages.push(message);
  };

  let finishReason: FinishReason = "other";
  let awaitingClient = false;
  for (let stepNumber = 0; stepNumber < options.maxSteps; stepNumber++) {
    signal.throwIfAborted();
    if (options.prepareStep)
      messages = await options.prepareStep({ messages, steps });
    const stepMessages = messages;

    write({ type: "start-step" });
    const startedAt = Date.now();
    const events = await modelClient().stream(
      {
        ...requestSettings(options.purpose, {
          promptCacheKey: options.promptCacheKey,
        }),
        instructions: options.instructions,
        input: await responsesInput(stepMessages, {
          readAsset: options.readAsset,
          cache: assetCache,
        }),
        ...(definitions.length && {
          tools: definitions,
          tool_choice: "auto" as const,
        }),
      },
      signal,
    );

    // Tools start as their calls arrive but run one at a time in the order called, so an edit
    // lands before the capture that checks it.
    const executions: Array<Promise<ToolResultPart | null>> = [];
    let previous: Promise<unknown> = Promise.resolve();
    const step = await readStep(events, stepNumber, write, (call) => {
      const run = previous.then(() => execute(call, stepMessages));
      previous = run.catch(() => undefined);
      executions.push(run);
    });
    const results = (await Promise.all(executions)).filter(
      (result): result is ToolResultPart => result !== null,
    );
    step.toolResults = results;
    step.durationMs = Date.now() - startedAt;
    write({ type: "finish-step" });

    if (step.content.length) add({ role: "assistant", content: step.content });
    if (results.length) add({ role: "tool", content: results });
    steps.push(step);
    finishReason = step.finishReason;
    await options.onStepEnd?.(step);

    const calls = step.content.filter(
      (part): part is ToolCallPart => part.type === "tool-call",
    );
    // A call to a tool the client answers (a question for the user) ends the run until it does.
    if (
      calls.some(
        (call) => tools[call.toolName] && !tools[call.toolName].execute,
      )
    ) {
      awaitingClient = true;
      break;
    }
    if (!calls.length) break;
  }

  return {
    messages,
    responseMessages,
    steps,
    finishReason,
    text: steps.at(-1)?.text ?? "",
    awaitingClient,
  };

  async function execute(
    call: ToolCallPart,
    stepMessages: ModelMessage[],
  ): Promise<ToolResultPart | null> {
    const tool = Object.hasOwn(tools, call.toolName)
      ? tools[call.toolName]
      : undefined;
    const startedAt = Date.now();
    const result = (output: ToolResultPart["output"]): ToolResultPart => ({
      type: "tool-result",
      toolCallId: call.toolCallId,
      toolName: call.toolName,
      output,
    });
    const reject = async (error: string) => {
      write({
        type: "tool-input-error",
        toolCallId: call.toolCallId,
        toolName: call.toolName,
        input: call.input,
        errorText: error,
      });
      await options.onToolEnd?.({
        toolCall: call,
        executed: false,
        error,
        durationMs: 0,
      });
      return result({ type: "text", value: error });
    };
    if (!tool)
      return reject(
        `No tool named ${call.toolName} is available. Use one of: ${offered.join(", ")}.`,
      );

    const parsed = await tool.inputSchema.safeParseAsync(call.input);
    if (!parsed.success) {
      const issues = parsed.error.issues
        .slice(0, 5)
        .map((issue) => `${issue.path.join(".") || "input"}: ${issue.message}`)
        .join("; ");
      return reject(`Invalid input for ${call.toolName}: ${issues}`);
    }
    call.input = parsed.data;
    write({
      type: "tool-input-available",
      toolCallId: call.toolCallId,
      toolName: call.toolName,
      input: parsed.data,
    });
    if (!tool.execute) return null;

    signal.throwIfAborted();
    await options.onToolStart?.(call);
    try {
      const output = await tool.execute(parsed.data, {
        toolCallId: call.toolCallId,
        signal,
        messages: stepMessages,
      });
      signal.throwIfAborted();
      if (tool.outputSchema) {
        const valid = await tool.outputSchema.safeParseAsync(output);
        if (!valid.success) throw valid.error;
      }
      const modelOutput = await modelOutputOf(
        tool,
        parsed.data,
        output,
        call.toolCallId,
      );
      write({
        type: "tool-output-available",
        toolCallId: call.toolCallId,
        output,
      });
      await options.onToolEnd?.({
        toolCall: call,
        executed: true,
        output,
        durationMs: Date.now() - startedAt,
      });
      return result(modelOutput);
    } catch (error) {
      if (signal.aborted) throw error;
      const message = errorText(error);
      write({
        type: "tool-output-error",
        toolCallId: call.toolCallId,
        errorText: message,
      });
      await options.onToolEnd?.({
        toolCall: call,
        executed: true,
        error: message,
        durationMs: Date.now() - startedAt,
      });
      return result({ type: "text", value: `The tool failed: ${message}` });
    }
  }
}

/** Parses a tool call's arguments; a call that isn't valid JSON goes through as its raw text. */
function parseArguments(text: string): unknown {
  if (!text.trim()) return {};
  try {
    return JSON.parse(text);
  } catch {
    return text;
  }
}

/** Reads one streamed response: writes it to the user as it arrives and returns the finished step. */
async function readStep(
  events: AsyncIterable<ResponseStreamEvent>,
  stepNumber: number,
  write: (chunk: UIChunk) => void,
  onToolCall: (call: ToolCallPart) => void,
): Promise<LoopStep> {
  const content: AssistantPart[] = [];
  const callIds = new Map<string, string>();
  let modelId = "";
  let usage = EMPTY_USAGE;
  let incomplete: string | null = null;
  let text = "";

  for await (const event of events) {
    switch (event.type) {
      case "response.created":
        modelId = event.response.model;
        break;
      case "response.output_item.added": {
        const item = event.item;
        if (item.type === "reasoning")
          write({ type: "reasoning-start", id: item.id });
        else if (item.type === "message")
          write({ type: "text-start", id: item.id });
        else if (item.type === "function_call") {
          callIds.set(item.id ?? item.call_id, item.call_id);
          write({
            type: "tool-input-start",
            toolCallId: item.call_id,
            toolName: item.name,
          });
        }
        break;
      }
      case "response.reasoning_summary_part.added":
        if (event.summary_index > 0)
          write({ type: "reasoning-delta", id: event.item_id, delta: "\n\n" });
        break;
      case "response.reasoning_summary_text.delta":
        write({
          type: "reasoning-delta",
          id: event.item_id,
          delta: event.delta,
        });
        break;
      case "response.output_text.delta":
        write({ type: "text-delta", id: event.item_id, delta: event.delta });
        break;
      case "response.function_call_arguments.delta": {
        const toolCallId = callIds.get(event.item_id);
        if (toolCallId)
          write({
            type: "tool-input-delta",
            toolCallId,
            inputTextDelta: event.delta,
          });
        break;
      }
      case "response.output_item.done": {
        const item = event.item;
        if (item.type === "reasoning") {
          const summary = (item.summary ?? [])
            .map((part) => part.text)
            .join("\n\n");
          content.push({
            type: "reasoning",
            id: item.id,
            text: summary,
            ...(item.encrypted_content && {
              encrypted: item.encrypted_content,
            }),
          });
          write({ type: "reasoning-end", id: item.id });
        } else if (item.type === "message") {
          const itemText = item.content
            .map((part) =>
              part.type === "output_text" ? part.text : part.refusal,
            )
            .join("");
          if (itemText) content.push({ type: "text", text: itemText });
          text += itemText;
          write({ type: "text-end", id: item.id });
        } else if (item.type === "function_call") {
          const call: ToolCallPart = {
            type: "tool-call",
            toolCallId: item.call_id,
            toolName: item.name,
            input: parseArguments(item.arguments),
          };
          content.push(call);
          onToolCall(call);
        }
        break;
      }
      case "response.completed":
      case "response.incomplete": {
        const reported = event.response.usage;
        if (reported) {
          const cached = reported.input_tokens_details?.cached_tokens ?? 0;
          usage = {
            inputTokens: Math.max(0, reported.input_tokens - cached),
            cachedInputTokens: cached,
            outputTokens: reported.output_tokens,
            reasoningTokens:
              reported.output_tokens_details?.reasoning_tokens ?? 0,
          };
        }
        modelId = event.response.model || modelId;
        if (event.type === "response.incomplete")
          incomplete = event.response.incomplete_details?.reason ?? "other";
        break;
      }
      case "response.failed":
        throw new Error(
          event.response.error?.message ?? "The model failed to respond.",
        );
      case "error":
        throw new Error(event.message || "The model stream failed.");
    }
  }

  const hasCalls = content.some((part) => part.type === "tool-call");
  return {
    stepNumber,
    modelId,
    content,
    toolResults: [],
    finishReason: hasCalls
      ? "tool-calls"
      : incomplete === "max_output_tokens"
        ? "length"
        : incomplete === "content_filter"
          ? "content-filter"
          : incomplete
            ? "other"
            : "stop",
    usage,
    text,
    durationMs: 0,
  };
}

/** One model call without tools, for its text: summaries. */
export async function generate(options: {
  purpose: ModelPurpose;
  instructions: string;
  prompt: string;
  signal?: AbortSignal;
}) {
  const result = await runLoop({
    purpose: options.purpose,
    instructions: options.instructions,
    messages: [{ role: "user", content: options.prompt }],
    tools: {},
    maxSteps: 1,
    signal: options.signal ?? new AbortController().signal,
  });
  return { text: result.text, finishReason: result.finishReason };
}
