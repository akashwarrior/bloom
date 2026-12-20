import assert from "node:assert/strict";
import test from "node:test";

import { DEFAULT_PREFERENCES, type PreferencesPatch } from "../lib/preferences.ts";
import { preferenceUpdater } from "../lib/preferences.client.ts";

test("a failed save rolls back only its patch and later edits still save in order", async (t) => {
  let displayed = DEFAULT_PREFERENCES;
  let stored = DEFAULT_PREFERENCES;
  const update = preferenceUpdater(stored, (next) => {
    displayed = next;
  });
  const requests: PreferencesPatch[] = [];
  const first = Promise.withResolvers<Response>();
  t.mock.method(globalThis, "fetch", async (_url: string, init: RequestInit) => {
    const patch = JSON.parse(String(init.body));
    requests.push(patch);
    if (requests.length === 1) return first.promise;
    stored = { ...stored, ...patch };
    return Response.json(stored);
  });

  const failed = assert.rejects(update({ homeMotion: false }), /Save failed/);
  const coast = update({ homeTheme: "Coast" });
  const rail = update({ homeTheme: "Rail" });
  await Promise.resolve();
  assert.deepEqual(requests, [{ homeMotion: false }]);
  assert.equal(displayed.homeTheme, "Rail");
  assert.equal(displayed.homeMotion, false);

  first.resolve(Response.json({ error: "Save failed" }, { status: 500 }));
  await failed;
  await coast;
  assert.equal(displayed.homeTheme, "Rail");
  assert.equal(displayed.homeMotion, true);
  await rail;
  assert.deepEqual(stored, { ...DEFAULT_PREFERENCES, homeTheme: "Rail" });
  assert.deepEqual(displayed, stored);
});
