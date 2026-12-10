import assert from "node:assert/strict";
import test from "node:test";
import { z } from "zod";
import type { ResponseStreamEvent } from "openai/resources/responses/responses";

import { setModelClient, type ModelRequest } from "../ai/config.ts";
import { runLoop } from "../ai/loop.ts";
import type { ModelMessage } from "../ai/model/messages.ts";
import { tool } from "../ai/tools/tool.ts";
import { UIMessageBuilder, type UIChunk } from "../ai/ui-stream.ts";

type Item =
  | { type: "reasoning"; id: string; encrypted: string }
  | { type: "message"; id: string; text: string }
  | {
      type: "function_call";
      id: string;
      callId: string;
      name: string;
      arguments: string;
    };

/** One streamed response, as Meta sends it: each output item added, streamed and done, then the usage. */
function response(items: Item[]): ResponseStreamEvent[] {
  const events: unknown[] = [
    { type: "response.created", response: { model: "muse-test" } },
  ];
  for (const [index, item] of items.entries()) {
    if (item.type === "reasoning") {
      events.push({
        type: "response.output_item.done",
        output_index: index,
        item: {
          type: "reasoning",
          id: item.id,
          summary: [],
          encrypted_content: item.encrypted,
        },
      });
    } else if (item.type === "message") {
      events.push(
        {
          type: "response.output_item.added",
          output_index: index,
          item: { type: "message", id: item.id, content: [] },
        },
        {
          type: "response.output_text.delta",
          item_id: item.id,
          delta: item.text,
        },
        {
          type: "response.output_item.done",
          output_index: index,
          item: {
            type: "message",
            id: item.id,
            content: [{ type: "output_text", text: item.text }],
          },
        },
      );
    } else {
      events.push(
        {
          type: "response.output_item.added",
          output_index: index,
          item: {
            type: "function_call",
            id: item.id,
            call_id: item.callId,
            name: item.name,
            arguments: "",
          },
        },
        {
          type: "response.function_call_arguments.delta",
          item_id: item.id,
          delta: item.arguments,
        },
        {
          type: "response.output_item.done",
          output_index: index,
          item: {
            type: "function_call",
            id: item.id,
            call_id: item.callId,
            name: item.name,
            arguments: item.arguments,
          },
        },
      );
    }
  }
  events.push({
    type: "response.completed",
    response: {
      model: "muse-test",
      usage: {
        input_tokens: 100,
        input_tokens_details: { cached_tokens: 60 },
        output_tokens: 20,
        output_tokens_details: { reasoning_tokens: 5 },
      },
    },
  });
  return events as ResponseStreamEvent[];
}

/** Answers each step with the next scripted response and keeps the requests. */
function fakeModel(t: test.TestContext, steps: Item[][]) {
  const requests: ModelRequest[] = [];
  setModelClient({
    async stream(request) {
      requests.push(JSON.parse(JSON.stringify(request)));
      const events = response(steps[requests.length - 1] ?? []);
      return (async function* () {
        yield* events;
      })();
    },
  });
  t.after(() => setModelClient(undefined));
  return requests;
}

const signal = () => new AbortController().signal;

test("tools run in call order, and their results and reasoning go back on the next step", async (t) => {
  const requests = fakeModel(t, [
    [
      { type: "reasoning", id: "rs_1", encrypted: "enc-1" },
      {
        type: "function_call",
        id: "fc_1",
        callId: "call-edit",
        name: "edit",
        arguments: '{"path":"app/page.tsx"}',
      },
      {
        type: "function_call",
        id: "fc_2",
        callId: "call-look",
        name: "look",
        arguments: '{"path":"app/page.tsx"}',
      },
    ],
    [{ type: "message", id: "msg_1", text: "Done." }],
  ]);
  const order: string[] = [];
  const tools = {
    edit: tool({
      description: "Edit",
      inputSchema: z.strictObject({ path: z.string() }),
      execute: async ({ path }) => {
        await new Promise((resolve) => setTimeout(resolve, 20));
        order.push(`edit ${path}`);
        return { saved: path };
      },
    }),
    look: tool({
      description: "Look",
      inputSchema: z.strictObject({ path: z.string() }),
      execute: async ({ path }) => {
        order.push(`look ${path}`);
        return `looked at ${path}`;
      },
    }),
  };
  const chunks: UIChunk[] = [];
  const result = await runLoop({
    purpose: "agent",
    instructions: "Build it.",
    messages: [{ role: "user", content: "Make a page." }],
    tools,
    maxSteps: 5,
    signal: signal(),
    write: (chunk) => chunks.push(chunk),
  });

  assert.deepEqual(order, ["edit app/page.tsx", "look app/page.tsx"]);
  assert.equal(result.text, "Done.");
  assert.equal(result.finishReason, "stop");
  assert.deepEqual(result.steps[0]!.usage, {
    inputTokens: 40,
    cachedInputTokens: 60,
    outputTokens: 20,
    reasoningTokens: 5,
  });
  // The second request replays the step: encrypted reasoning, both calls, and both results.
  assert.deepEqual(requests[1]!.input, [
    { role: "user", content: [{ type: "input_text", text: "Make a page." }] },
    { type: "reasoning", id: "rs_1", encrypted_content: "enc-1", summary: [] },
    {
      type: "function_call",
      call_id: "call-edit",
      name: "edit",
      arguments: '{"path":"app/page.tsx"}',
    },
    {
      type: "function_call",
      call_id: "call-look",
      name: "look",
      arguments: '{"path":"app/page.tsx"}',
    },
    {
      type: "function_call_output",
      call_id: "call-edit",
      output: '{"saved":"app/page.tsx"}',
    },
    {
      type: "function_call_output",
      call_id: "call-look",
      output: "looked at app/page.tsx",
    },
  ]);
  assert.equal(requests[0]!.instructions, "Build it.");
  // What the run adds to the conversation is exactly what was replayed, plus the answer.
  assert.deepEqual(result.responseMessages, [
    {
      role: "assistant",
      content: [
        { type: "reasoning", id: "rs_1", text: "", encrypted: "enc-1" },
        {
          type: "tool-call",
          toolCallId: "call-edit",
          toolName: "edit",
          input: { path: "app/page.tsx" },
        },
        {
          type: "tool-call",
          toolCallId: "call-look",
          toolName: "look",
          input: { path: "app/page.tsx" },
        },
      ],
    },
    {
      role: "tool",
      content: [
        {
          type: "tool-result",
          toolCallId: "call-edit",
          toolName: "edit",
          output: { type: "json", value: { saved: "app/page.tsx" } },
        },
        {
          type: "tool-result",
          toolCallId: "call-look",
          toolName: "look",
          output: { type: "text", value: "looked at app/page.tsx" },
        },
      ],
    },
    { role: "assistant", content: [{ type: "text", text: "Done." }] },
  ] satisfies ModelMessage[]);

  // The chat sees the same run as parts.
  const builder = new UIMessageBuilder();
  for (const chunk of chunks) builder.apply(chunk);
  assert.deepEqual(
    builder.parts.map((part) => [part.type, part.state]),
    [
      ["step-start", undefined],
      ["tool-edit", "output-available"],
      ["tool-look", "output-available"],
      ["step-start", undefined],
      ["text", "done"],
    ],
  );
  assert.equal(builder.parts.at(-1)!.text, "Done.");
});

test("invalid input is rejected with the reason, and the model sees it", async (t) => {
  fakeModel(t, [
    [
      {
        type: "function_call",
        id: "fc_1",
        callId: "call-1",
        name: "save",
        arguments: '{"files":42}',
      },
    ],
    [{ type: "message", id: "msg_1", text: "Saved." }],
  ]);
  const saved: string[][] = [];
  const chunks: UIChunk[] = [];
  const result = await runLoop({
    purpose: "agent",
    instructions: "",
    messages: [{ role: "user", content: "Save." }],
    tools: {
      save: tool({
        description: "Save",
        inputSchema: z.strictObject({ files: z.array(z.string()) }),
        execute: async ({ files }) => {
          saved.push(files);
          return "ok";
        },
      }),
    },
    maxSteps: 3,
    signal: signal(),
    write: (chunk) => chunks.push(chunk),
  });
  assert.deepEqual(saved, []);
  const rejected = chunks.find((chunk) => chunk.type === "tool-input-error");
  assert.ok(
    rejected &&
      rejected.type === "tool-input-error" &&
      rejected.errorText.startsWith("Invalid input for save: files:"),
  );
  const results = result.responseMessages[1];
  assert.ok(results?.role === "tool");
  assert.match(
    JSON.stringify(results.content[0]!.output),
    /Invalid input for save/,
  );
});

test("a question for the user ends the run until the client answers it", async (t) => {
  fakeModel(t, [
    [
      {
        type: "function_call",
        id: "fc_1",
        callId: "ask",
        name: "ask",
        arguments: '{"question":"Which colour?"}',
      },
    ],
  ]);
  const result = await runLoop({
    purpose: "agent",
    instructions: "",
    messages: [{ role: "user", content: "Make it nice." }],
    tools: {
      ask: tool({
        description: "Ask",
        inputSchema: z.strictObject({ question: z.string() }),
      }),
    },
    maxSteps: 5,
    signal: signal(),
  });
  assert.equal(result.awaitingClient, true);
  assert.equal(result.steps.length, 1);
  // The call is kept; its result arrives with the user's answer.
  assert.deepEqual(result.responseMessages, [
    {
      role: "assistant",
      content: [
        {
          type: "tool-call",
          toolCallId: "ask",
          toolName: "ask",
          input: { question: "Which colour?" },
        },
      ],
    },
  ]);
});
