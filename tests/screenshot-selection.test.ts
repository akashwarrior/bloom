import assert from "node:assert/strict";
import test from "node:test";

import { evenlySelectItems, selectScreenshots } from "../lib/runtime/web-scrape.server.ts";

type Capture = { id: string; scrollY: number; bytes: Uint8Array };

function capture(id: string, scrollY: number, byte: number): Capture {
  return { id, scrollY, bytes: new Uint8Array([byte]) };
}

test("keeps the later of two identical frames so coverage reaches its scroll position", () => {
  const selected = selectScreenshots(
    [
      capture("top-a", 0, 1),
      capture("middle", 999, 2),
      capture("top-b", 4995, 1),
    ],
    10,
  );

  assert.deepEqual(
    selected.map((entry) => [entry.id, entry.scrollY]),
    [
      ["middle", 999],
      ["top-b", 4995],
    ],
  );
});

test("a single preview keeps the opening, while model sampling keeps the end", () => {
  const frames = [capture("first", 0, 1), capture("last", 999, 2)];
  assert.deepEqual(selectScreenshots(frames, 1), [frames[0]]);
  assert.deepEqual(evenlySelectItems(frames, 1), [frames[1]]);
});

test("sampling covers both ends and rounds intermediate positions", () => {
  const frames = Array.from({ length: 6 }, (_, i) => capture(String(i), i * 100, i));
  assert.deepEqual(
    selectScreenshots(frames, 4).map((entry) => entry.scrollY),
    [0, 200, 300, 500],
  );
});
