import assert from "node:assert/strict";
import test from "node:test";

import { UIMessageBuilder } from "../ai/ui-stream.ts";
import {
  getActivityDetails,
  withoutActivityDetails,
  type ChatPart,
} from "../lib/project-chat/activity.ts";

const marker = (runId: string) =>
  ({
    type: "data-activity",
    id: runId,
    data: { runId, startedAt: 0, finishedAt: 1 },
  }) as ChatPart;
const text = (value: string) =>
  ({ type: "text", text: value, state: "done" }) as ChatPart;
const thinking = {
  type: "reasoning",
  text: "Planning",
  state: "done",
} as ChatPart;
const emptyThinking = {
  type: "reasoning",
  text: "",
  state: "done",
} as ChatPart;
const tool = (id: string) =>
  ({
    type: "tool-readFiles",
    toolCallId: id,
    state: "output-available",
    input: { files: [] },
    output: { files: [] },
  }) as unknown as ChatPart;
const question = {
  type: "tool-requestUserInput",
  toolCallId: "ask",
  state: "input-available",
  input: {},
} as unknown as ChatPart;

const runA = "00000000-0000-4000-8000-00000000000a";
const runB = "00000000-0000-4000-8000-00000000000b";
const parts = [
  marker(runA),
  thinking,
  text("Reading the page first."),
  tool("t1"),
  text("Now the hero."),
  tool("t2"),
  text("Built the page."),
  marker(runB),
  text("Which colour?"),
  question,
  text("Changed it to green."),
];

test("a run's notes before its steps go with its activity; the text after its last step is the reply", () => {
  const visible = withoutActivityDetails(parts);
  assert.deepEqual(
    visible.map((part) => (part.type === "text" ? part.text : part.type)),
    [
      "data-activity",
      "Built the page.",
      "data-activity",
      "Which colour?",
      "tool-requestUserInput",
      "Changed it to green.",
    ],
  );
  assert.equal(
    visible[0]?.type === "data-activity" && visible[0].data.hasDetails,
    true,
  );
  assert.equal(
    visible[2]?.type === "data-activity" && visible[2].data.hasDetails,
    false,
  );
  assert.deepEqual(
    getActivityDetails(parts, runA).map((part) =>
      part.type === "text" ? part.text : part.type,
    ),
    [
      "reasoning",
      "Reading the page first.",
      "tool-readFiles",
      "Now the hero.",
      "tool-readFiles",
    ],
  );
  assert.deepEqual(getActivityDetails(parts, runB), []);
});

test("empty finished reasoning parts are hidden from activity and dropped by UIMessageBuilder", () => {
  const runParts = [marker(runA), emptyThinking, text("Hi!")];
  const visible = withoutActivityDetails(runParts);
  assert.deepEqual(
    visible.map((part) => (part.type === "text" ? part.text : part.type)),
    ["data-activity", "Hi!"],
  );
  assert.equal(
    visible[0]?.type === "data-activity" && visible[0].data.hasDetails,
    false,
  );
  assert.deepEqual(getActivityDetails(runParts, runA), []);

  const builder = new UIMessageBuilder();
  builder.apply({ type: "reasoning-start", id: "r1" });
  builder.apply({ type: "reasoning-end", id: "r1" });
  builder.apply({ type: "reasoning-start", id: "r2" });
  builder.apply({ type: "reasoning-delta", id: "r2", delta: "Checking files" });
  builder.apply({ type: "reasoning-end", id: "r2" });
  assert.deepEqual(builder.parts, [
    { type: "reasoning", text: "Checking files", state: "done" },
  ]);
});
