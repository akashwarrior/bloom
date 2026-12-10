import assert from "node:assert/strict";
import test from "node:test";

import {
  assetIdsIn,
  checkpointCanSeedGeneration,
  checkpointForStorage,
} from "../ai/context/checkpoint.ts";
import type { ModelMessage } from "../ai/model/messages.ts";

const first = { id: "message-a", createdAt: new Date("2026-08-14T10:00:00Z") };
const second = { id: "message-b", createdAt: new Date("2026-08-14T10:00:00Z") };
const later = { id: "message-c", createdAt: new Date("2026-08-14T10:01:00Z") };

test("uses a checkpoint only when it is strictly before a branch boundary", () => {
  assert.equal(checkpointCanSeedGeneration(first), true);
  assert.equal(checkpointCanSeedGeneration(first, second), true);
  assert.equal(checkpointCanSeedGeneration(second, second), false);
  assert.equal(checkpointCanSeedGeneration(later, second), false);
});

test("a checkpoint is stored as plain model messages with the assets it refers to", () => {
  const messages: ModelMessage[] = [
    {
      role: "user",
      content: [
        { type: "text", text: "<context-checkpoint>…" },
        { type: "file", mediaType: "image/png", assetId: "logo" },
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
            value: [{ type: "file", mediaType: "image/webp", assetId: "shot" }],
          },
        },
      ],
    },
  ];
  const stored = checkpointForStorage(messages);
  assert.deepEqual(stored.checkpointMessages, messages);
  assert.deepEqual(stored.retainedAssetIds, ["logo", "shot"]);
  assert.deepEqual(assetIdsIn(stored.checkpointMessages), ["logo", "shot"]);
});
