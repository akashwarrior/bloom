import assert from "node:assert/strict";
import test from "node:test";

import type { ModelMessage } from "../ai/model/messages.ts";
import { replayableReasoning } from "../ai/agent.ts";

const reasoning = (encrypted?: string) => ({
  type: "reasoning" as const,
  id: "rs_1",
  text: "",
  ...(encrypted ? { encrypted } : {}),
});
const call = {
  type: "tool-call" as const,
  toolCallId: "c1",
  toolName: "readFiles",
  input: {},
};

test("reasoning is replayed only when it is encrypted and followed by output", () => {
  const user: ModelMessage = { role: "user", content: "hi" };
  const kept: ModelMessage = {
    role: "assistant",
    content: [reasoning("enc"), call],
  };
  assert.deepEqual(replayableReasoning([user, kept]), [user, kept]);

  // Reasoning without its encrypted form cannot be sent back.
  assert.deepEqual(
    replayableReasoning([{ role: "assistant", content: [reasoning(), call] }]),
    [{ role: "assistant", content: [call] }],
  );
  // A run stopped while thinking: nothing follows the reasoning, so the turn is dropped.
  assert.deepEqual(
    replayableReasoning([
      user,
      { role: "assistant", content: [reasoning("enc")] },
    ]),
    [user],
  );
  // Reasoning after the last output of a message is dropped; the answer stays.
  assert.deepEqual(
    replayableReasoning([
      {
        role: "assistant",
        content: [
          reasoning("enc"),
          { type: "text", text: "Done." },
          reasoning("enc"),
        ],
      },
    ]),
    [
      {
        role: "assistant",
        content: [reasoning("enc"), { type: "text", text: "Done." }],
      },
    ],
  );
});
