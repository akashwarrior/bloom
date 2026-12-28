import assert from "node:assert/strict";
import test from "node:test";

import { getChatBranch, replacedDesign } from "../lib/project-chat/branch.ts";

test("only a matching user edit gets replacement content on its branch", () => {
  const file = {
    type: "file",
    filename: "notes.txt",
    mediaType: "text/plain",
    url: "/api/assets/asset-id",
    size: 32,
  };
  const message = {
    id: "prompt",
    role: "user",
    parts: [{ type: "text", text: "Edited prompt" }, file],
  };
  const edit = {
    trigger: "submit-message" as const,
    messageId: message.id,
    message,
  };
  assert.deepEqual(getChatBranch(edit), {
    messageId: message.id,
    editedMessage: message,
  });
  assert.equal(getChatBranch({ ...edit, messageId: "other" }), undefined);
  assert.equal(
    getChatBranch({ ...edit, message: { ...message, role: "assistant" } }),
    undefined,
  );
  assert.deepEqual(
    getChatBranch({ ...edit, trigger: "regenerate-message" }),
    { messageId: message.id },
  );
});

test("design regeneration uses the replaced design's opening, while ordinary edits have no comparison", () => {
  const design = {
    type: "tool-designSite",
    state: "output-available",
    input: { focus: "Two-column program" },
    output: { status: "success" },
  };
  const preview = (url: string, viewport: string, actions: unknown[] = []) => ({
    type: "tool-webScrape",
    state: "output-available",
    input: { url: "/", viewport, actions },
    output: { screenshots: [{ url }] },
  });
  const opening = preview("/api/assets/opening", "desktop");
  assert.equal(replacedDesign([opening]), null);
  assert.equal(
    replacedDesign([{ ...design, output: { status: "error" } }, opening]),
    null,
  );
  assert.deepEqual(replacedDesign([opening, design]), {
    focus: "Two-column program",
    screenshot: null,
  });
  assert.deepEqual(
    replacedDesign([
      design,
      opening,
      preview("/api/assets/phone", "mobile"),
      preview("/api/assets/dialog", "desktop", [{}]),
    ]),
    {
      focus: "Two-column program",
      screenshot: "/api/assets/opening",
    },
  );
});
