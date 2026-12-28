import assert from "node:assert/strict";
import test from "node:test";

import {
  designNotesSchema,
  generateDesignDoc,
} from "../ai/design/design-skill.ts";
import {
  designSelectionSchema,
  storedDirection,
  storedDirectionSchema,
} from "../ai/design/direction.ts";
import { directionInput } from "./fixtures/direction.ts";

const direction = storedDirection({ ...directionInput, openingLine: null });

test("DESIGN.md carries the written direction and the System Bloom wrote as its theme", () => {
  const notes = designNotesSchema.parse({
    requestedReference: {
      url: "https://client.example/",
      screenshotUrl: "/api/assets/client-reference.webp",
    },
    liveReferences: [
      {
        url: "https://studio.example/",
        galleryUrl: "https://httpster.net/website/studio/",
        title: "Studio",
      },
    ],
  });
  const doc = generateDesignDoc(direction, notes);
  assert.match(
    doc,
    /Featured site <https:\/\/studio\.example\/> · Gallery entry <https:\/\/httpster\.net\/website\/studio\/>/,
  );

  assert.match(doc, /^# Design direction/m);
  assert.match(doc, /^## Motion$/m);
  for (const written of [
    direction.motion!.plan,
    direction.imagery,
    direction.identity,
    direction.concept,
    direction.composition,
    direction.color.strategy,
    direction.typography.treatment,
    direction.shape.treatment,
  ]) {
    assert.ok(doc.includes(written));
  }
  assert.match(
    doc,
    /\| `type-display` \| Prominent display text \| 136px \| 56px \| Fraunces \| 400 \|/,
  );
  assert.match(
    doc,
    /\| `type-nav` \| Header links \| 15px \| 15px \| Hanken Grotesk \| 400 \|/,
  );
  assert.match(
    doc,
    /\| `bg-canvas` \| #10231C \| `text-ink` \| The page background\. \|/,
  );
  assert.match(
    doc,
    /\| `bg-brass` \| #E8B04A \| `text-on-brass` \| Actions and the tide curve\. \|/,
  );
  assert.match(doc, /`max-w-page` \(1200px\) with `px-gutter` \(32px\)/);
  assert.match(doc, /`rounded-control` \(2px\) on buttons and fields/);
  assert.match(doc, /Display: Fraunces, with italics/);
  assert.match(doc, /Utility: DM Mono, weights 400\/500/);
  assert.match(doc, /import \{ fontVariables \} from "\.\/fonts"/);
  assert.match(
    doc,
    /Client.s reference <https:\/\/client\.example\/> · Screenshot <\/api\/assets\/client-reference\.webp>/,
  );

  assert.match(doc, /\n\n## System\n/);
  assert.doesNotMatch(generateDesignDoc(direction), /## Inspiration/);
});

test("a still direction can omit motion and produces DESIGN.md without a motion section", () => {
  const still = { ...directionInput };
  delete still.motion;

  for (const input of [still, { ...still, motion: null }]) {
    const selection = designSelectionSchema.parse({
      direction: input,
      openingLine: null,
    });
    const doc = generateDesignDoc(
      storedDirection({
        ...selection.direction,
        openingLine: selection.openingLine,
      }),
    );
    assert.doesNotMatch(doc, /^## Motion$/m);
    assert.match(doc, /^## Voice$/m);
  }
});

test("the saved direction hands the opening copy to the builder", () => {
  const openingLine = "Jars from the June firing";
  const selection = designSelectionSchema.parse({
    direction: directionInput,
    openingLine,
  });
  const saved = storedDirection({
    ...selection.direction,
    openingLine: selection.openingLine,
  });
  assert.throws(() => designSelectionSchema.parse({ direction: directionInput }));
  assert.throws(() => storedDirectionSchema.parse(directionInput));
  const doc = generateDesignDoc(saved);
  assert.ok(doc.includes(openingLine));
  assert.ok(doc.includes(direction.openingViewport));
  assert.match(generateDesignDoc(direction), /without an added headline/);
});
