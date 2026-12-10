import assert from "node:assert/strict";
import test from "node:test";
import type { ResponseStreamEvent } from "openai/resources/responses/responses";

import { setModelClient, type ModelRequest } from "../ai/config.ts";
import { compactContext, isCheckpoint } from "../ai/context/compact.ts";
import { CLEARED_TOOL_OUTPUT, pruneToolOutputs } from "../ai/context/prune.ts";
import {
  harnessNote,
  requestImages,
  type ModelMessage,
} from "../ai/model/messages.ts";
import { responsesInput } from "../ai/model/responses.ts";
import {
  answeredQuestions,
  rowModelMessages,
} from "../lib/project-chat/messages.server.ts";

test("attachments are read once per run, text files are inlined and tool results carry images", async () => {
  const reads: string[] = [];
  const readAsset = async (id: string) => {
    reads.push(id);
    return new TextEncoder().encode(
      id === "notes" ? "Open 9 to 5." : "png-bytes",
    );
  };
  const messages: ModelMessage[] = [
    {
      role: "user",
      content: [
        { type: "text", text: "Use the logo." },
        {
          type: "file",
          mediaType: "image/png",
          assetId: "logo",
          filename: "logo.png",
        },
        {
          type: "file",
          mediaType: "text/plain",
          assetId: "notes",
          filename: "hours.txt",
        },
      ],
    },
    {
      role: "assistant",
      content: [
        { type: "reasoning", text: "", id: "rs_1" },
        {
          type: "tool-call",
          toolCallId: "c1",
          toolName: "webScrape",
          input: { url: "/" },
        },
      ],
    },
    {
      role: "tool",
      content: [
        {
          type: "tool-result",
          toolCallId: "c1",
          toolName: "webScrape",
          output: {
            type: "content",
            value: [
              { type: "text", text: "Full page" },
              { type: "file", mediaType: "image/png", assetId: "logo" },
            ],
          },
        },
      ],
    },
  ];
  const cache = new Map<string, string>();
  const input = await responsesInput(messages, { readAsset, cache });
  await responsesInput(messages, { readAsset, cache });
  assert.deepEqual(reads, ["logo", "notes"]);
  const logo = `data:image/png;base64,${Buffer.from("png-bytes").toString("base64")}`;
  assert.deepEqual(input, [
    {
      role: "user",
      content: [
        { type: "input_text", text: "Use the logo." },
        { type: "input_image", image_url: logo, detail: "auto" },
        {
          type: "input_text",
          text: 'Attached file "hours.txt":\n\nOpen 9 to 5.\n\n[End of attached file "hours.txt"]',
        },
      ],
    },
    // Reasoning without its encrypted form is not sent back.
    {
      type: "function_call",
      call_id: "c1",
      name: "webScrape",
      arguments: '{"url":"/"}',
    },
    {
      type: "function_call_output",
      call_id: "c1",
      output: [
        { type: "input_text", text: "Full page" },
        { type: "input_image", image_url: logo, detail: "auto" },
      ],
    },
  ]);
});

test("Bloom's own notes are not the client's request or artwork", () => {
  const messages: ModelMessage[] = [
    harnessNote("Project state: empty scaffold.", [
      { type: "file", mediaType: "image/webp", assetId: "old-design" },
    ]),
    {
      role: "user",
      content: [
        { type: "text", text: "A site for a ramen bar." },
        {
          type: "file",
          mediaType: "image/png",
          assetId: "menu",
          filename: "menu.png",
        },
      ],
    },
    harnessNote("Only 10 steps remain."),
  ];
  assert.deepEqual(requestImages(messages), [
    { assetId: "menu", name: "menu.png", mediaType: "image/png" },
  ]);
});

test("stored turns replay as sent, and answers to questions become the tool results", () => {
  const turn: ModelMessage[] = [
    {
      role: "assistant",
      content: [
        {
          type: "tool-call",
          toolCallId: "ask",
          toolName: "requestUserInput",
          input: {},
        },
      ],
    },
  ];
  assert.deepEqual(
    rowModelMessages({
      role: "ASSISTANT",
      parts: [],
      metadata: null,
      modelParts: turn,
    }),
    turn,
  );
  // A user message without stored model parts reads from its parts.
  assert.deepEqual(
    rowModelMessages({
      role: "USER",
      parts: [{ type: "text", text: "Hi" }],
      metadata: null,
      modelParts: null,
    }),
    [{ role: "user", content: [{ type: "text", text: "Hi" }] }],
  );
  const answer = { answers: [{ questionId: "colour", text: "Blue" }] };
  const parts = [
    {
      type: "tool-requestUserInput",
      toolCallId: "ask",
      state: "output-available",
      input: {},
      output: answer,
    },
  ] as never;
  assert.deepEqual(answeredQuestions(turn, parts), {
    role: "tool",
    content: [
      {
        type: "tool-result",
        toolCallId: "ask",
        toolName: "requestUserInput",
        output: { type: "json", value: answer },
      },
    ],
  });
  assert.equal(
    answeredQuestions([...turn, answeredQuestions(turn, parts)!], parts),
    null,
  );
});

/** A run of `count` reads, each returning `size` characters. */
function reads(
  count: number,
  size: number,
  toolName = "readFiles",
): ModelMessage[] {
  return Array.from({ length: count }, (_, index): ModelMessage[] => [
    {
      role: "assistant",
      content: [
        { type: "reasoning", text: "", id: `rs_${index}`, encrypted: "enc" },
        {
          type: "tool-call",
          toolCallId: `${toolName}-${index}`,
          toolName,
          input: { files: [{ path: `file-${index}.ts` }] },
        },
      ],
    },
    {
      role: "tool",
      content: [
        {
          type: "tool-result",
          toolCallId: `${toolName}-${index}`,
          toolName,
          output: { type: "text", value: "x".repeat(size) },
        },
      ],
    },
  ]).flat();
}

test("old tool output and its reasoning are cleared, the newest output and the user's answers are kept", () => {
  const messages: ModelMessage[] = [
    { role: "user", content: "Build it." },
    ...reads(1, 30_000, "requestUserInput"),
    ...reads(10, 30_000),
  ];
  const pruned = pruneToolOutputs(messages, {
    keepTokens: 25_000,
    minGain: 10_000,
  });
  const outputs = pruned.messages.flatMap((message) =>
    message.role === "tool" ? message.content.map((part) => part.output) : [],
  );
  assert.equal(outputs.length, 11);
  assert.notEqual(outputs[0], undefined);
  assert.notDeepEqual(outputs[0], { type: "text", value: CLEARED_TOOL_OUTPUT });
  assert.deepEqual(
    outputs.slice(1, -2),
    Array(8).fill({ type: "text", value: CLEARED_TOOL_OUTPUT }),
  );
  assert.equal(
    JSON.stringify(outputs.slice(-2)).includes(CLEARED_TOOL_OUTPUT),
    false,
  );
  const oldReasoning = pruned.messages
    .slice(0, 15)
    .some(
      (message) =>
        message.role === "assistant" &&
        message.content.some((part) => part.type === "reasoning"),
    );
  assert.equal(oldReasoning, false);
  // Too little to gain leaves the context, and its cached prefix, untouched.
  assert.equal(
    pruneToolOutputs(messages, { keepTokens: 25_000, minGain: 1_000_000 })
      .messages,
    messages,
  );
});

test("compaction keeps the user's words, the files touched, the attachments and the recent tail, with one summary call", async (t) => {
  const requests: ModelRequest[] = [];
  setModelClient({
    async stream(request) {
      requests.push(request);
      const events = [
        {
          type: "response.output_item.done",
          item: {
            type: "message",
            id: "m",
            content: [{ type: "output_text", text: "## Goal\nA ramen site." }],
          },
        },
        { type: "response.completed", response: { model: "muse-test" } },
      ] as unknown as ResponseStreamEvent[];
      return (async function* () {
        yield* events;
      })();
    },
  });
  t.after(() => setModelClient(undefined));
  const messages: ModelMessage[] = [
    {
      role: "user",
      content: [
        { type: "text", text: "A site for a ramen bar." },
        { type: "file", mediaType: "image/png", assetId: "menu" },
      ],
    },
    harnessNote("Project state: empty scaffold."),
    {
      role: "assistant",
      content: [
        {
          type: "tool-call",
          toolCallId: "edit",
          toolName: "applyChanges",
          input: {
            changes: [{ type: "create", path: "app/page.tsx", content: "…" }],
          },
        },
      ],
    },
    {
      role: "tool",
      content: [
        {
          type: "tool-result",
          toolCallId: "edit",
          toolName: "applyChanges",
          output: { type: "json", value: { files: [] } },
        },
      ],
    },
    ...reads(6, 30_000),
    { role: "user", content: "Make the menu bigger." },
    { role: "assistant", content: [{ type: "text", text: "On it." }] },
  ];
  const result = await compactContext({
    messages,
    requiredAssetIds: ["menu"],
    keepRecentTokens: 1_000,
  });
  assert.equal(requests.length, 1);
  const [checkpoint, ...tail] = result.messages;
  assert.ok(isCheckpoint(checkpoint!));
  assert.deepEqual(tail, messages.slice(-2));
  const text = JSON.stringify(checkpoint);
  assert.ok(text.includes("A ramen site."));
  assert.ok(text.includes("A site for a ramen bar."));
  assert.ok(!text.includes("Project state: empty scaffold."));
  assert.ok(text.includes("app/page.tsx") && text.includes("file-0.ts"));
  assert.ok(
    checkpoint!.role === "user" &&
      Array.isArray(checkpoint!.content) &&
      checkpoint!.content.some(
        (part) => part.type === "file" && part.assetId === "menu",
      ),
  );
  assert.ok(result.compactedTokens < result.sourceTokens);

  // A second compaction updates the previous summary instead of starting over.
  const again = await compactContext({
    messages: [...result.messages, ...reads(3, 30_000)],
    keepRecentTokens: 1_000,
  });
  assert.match(JSON.stringify(requests[1]!.input), /previous-summary/);
  assert.ok(
    JSON.stringify(again.messages[0]).includes("A site for a ramen bar."),
  );
});
