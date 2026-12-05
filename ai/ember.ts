import OpenAI from "openai";
import type {
  ResponseCreateParamsStreaming,
  ResponseStreamEvent,
} from "openai/resources/responses/responses";

/**
 * Muse Ember on Meta's OpenAI-compatible Responses API, through the official OpenAI client.
 * Settings follow Meta's model docs (https://dev.meta.ai/docs/muse-ember, /docs/reasoning,
 * /docs/tool-calling, /docs/protocols/responses).
 */

const MODEL = "muse-ember-1.1";
export const imageModel = "muse-image-2.0";

type ReasoningEffort = "minimal" | "low" | "medium" | "high" | "xhigh";

type ModelSettings = {
  reasoningEffort: ReasoningEffort;
  /** Lets one step ask for several tools at once. */
  parallelToolCalls: boolean;
  /** Asks for summaries of the reasoning, for calls whose thinking the user watches. */
  showThinking: boolean;
};

/** Each kind of model call Bloom makes, and how it should think. */
const SETTINGS = {
  /** The builder: designs, writes and verifies the site. */
  agent: {
    reasoningEffort: "high",
    parallelToolCalls: true,
    showThinking: true,
  },
  /** Condensing a long transcript into a handoff summary (ai/context/compact.ts): no tools. */
  compaction: {
    reasoningEffort: "high",
    parallelToolCalls: false,
    showThinking: false,
  },
} satisfies Record<string, ModelSettings>;

export type ModelPurpose = keyof typeof SETTINGS;

/** The request fields for one kind of call. */
export function requestSettings(
  purpose: ModelPurpose,
  { promptCacheKey }: { promptCacheKey?: string } = {},
) {
  const settings: ModelSettings = SETTINGS[purpose];
  return {
    model: MODEL,
    reasoning: {
      effort: settings.reasoningEffort,
      ...(settings.showThinking && { summary: "detailed" as const }),
    },
    // Stateless replay, the mode Meta recommends for tool loops: with store off, each response carries
    // its reasoning encrypted, and the next step sends it back instead of pointing at a stored response.
    store: false,
    include: ["reasoning.encrypted_content" as const],
    parallel_tool_calls: settings.parallelToolCalls,
    // Keeps a conversation's requests on the backend that already holds its prompt prefix.
    ...(promptCacheKey && {
      prompt_cache_key: promptCacheKey,
      prompt_cache_retention: "24h" as const,
    }),
  };
}

export type ModelRequest = Omit<ResponseCreateParamsStreaming, "stream">;

/** Streams one model response. Tests swap in a fake. */
type ModelClient = {
  stream(
    request: ModelRequest,
    signal?: AbortSignal,
  ): Promise<AsyncIterable<ResponseStreamEvent>>;
};

let openai: OpenAI | undefined;

/** The OpenAI client on Meta's endpoint; image generation uses it directly. */
export function metaClient() {
  const apiKey = process.env.MUSE_API_KEY;
  if (!apiKey) throw new Error("MUSE_API_KEY is not set");

  return (openai ??= new OpenAI({
    apiKey,
    baseURL: "https://api.meta.ai/v1",
    fetch: (input, init) => fetch(input, init),
    // Long runs meet rate limits and transient provider errors; retry the request rather than fail the run.
    maxRetries: 4,
    timeout: 10 * 60_000,
  }));
}

let client: ModelClient | undefined;

export function modelClient(): ModelClient {
  return (client ??= {
    stream: (request, signal) =>
      metaClient().responses.create({ ...request, stream: true }, { signal }),
  });
}

/** For tests: use `fake` for every model call until reset with `undefined`. */
export function setModelClient(fake: ModelClient | undefined) {
  client = fake;
}
