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
test("the design selection carries the opening line with the written direction", () => {
  const selection = {
    direction: directionInput,
    openingLine: "Jars from the June firing",
  };
  assert.equal(designSelectionSchema.safeParse(selection).success, true);
  assert.equal(
    designSelectionSchema.safeParse({ ...selection, openingLine: null })
      .success,
    true,
  );
  assert.equal(
    designSelectionSchema.safeParse({ direction: directionInput }).success,
    false,
  );
  // The director no longer writes a continuation; the selection is the direction and the opening line.
  assert.equal(
    designSelectionSchema.safeParse({ ...selection, continuation: null })
      .success,
    false,
  );
  assert.equal(
    designSelectionSchema.safeParse({
      ...selection,
      components: { style: "nova" },
    }).success,
    false,
  );
  assert.equal(designSelectionSchema.safeParse({}).success, false);
});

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
  for (const heading of [
    "The idea",
    "Composition",
    "Imagery",
    "Motion",
    "Voice",
    "What this design refuses",
    "Color",
    "Type",
    "System",
    "Shape and controls",
    "Inspiration",
  ]) {
    assert.match(doc, new RegExp(`^## ${heading}$`, "m"));
  }
  for (const written of [
    direction.concept,
    direction.composition,
    direction.color.strategy,
    direction.typography.treatment,
    direction.shape.treatment,
  ]) {
    assert.ok(doc.includes(written));
  }
  // A themed direction is built from the classes in app/theme.css, each surface with the text that goes on it.
  assert.match(doc, /Bloom wrote this design.s theme to `app\/theme\.css`/);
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
  // Nothing from a component library's own theme.
  assert.doesNotMatch(
    doc,
    /shadcn|text-muted-foreground|bg-card|--primary|popover|chart-1|bloom-fonts|node_modules/,
  );
  // Sections are separated by exactly one blank line.
  assert.doesNotMatch(doc, /\n\n\n/);

  const bare = generateDesignDoc(direction);
  assert.doesNotMatch(bare, /## Inspiration/);
  assert.doesNotMatch(bare, /\n\n\n/);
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
  const saved = storedDirectionSchema.parse({
    ...direction,
    openingLine,
  });
  assert.ok(generateDesignDoc(saved).includes(openingLine));
  assert.ok(generateDesignDoc(saved).includes(direction.openingViewport));
  const noHeading = { ...direction, openingLine: null };
  assert.match(generateDesignDoc(noHeading), /without an added headline/);
});

test("DESIGN.md opens with the identity when the direction has one", () => {
  const doc = generateDesignDoc(direction);
  assert.match(doc, /## The identity/);
  assert.ok(doc.includes(direction.identity));
});
