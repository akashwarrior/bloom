import assert from "node:assert/strict";
import test from "node:test";

import {
  MAX_ASSETS_PER_CALL,
  generateAssetInputSchema,
  generationPrompt,
  validateGenerateAssetInput,
} from "../ai/tools/generate-asset.ts";

function parse(assets: unknown[]) {
  return generateAssetInputSchema.parse({ assets });
}

test("requires a prompt and unique names", () => {
  assert.throws(() => parse([{ name: "empty" }]));
  assert.throws(() => parse([{ name: "empty", prompt: "   " }]));

  const duplicateNames = parse([
    { name: "same", prompt: "One" },
    { name: "same", prompt: "Two" },
  ]);
  assert.match(
    validateGenerateAssetInput(duplicateNames) ?? "",
    /must be unique/,
  );
});

test("enforces kebab-case names and the batch limit", () => {
  assert.throws(() => parse([{ name: "Hero Orbit", prompt: "x" }]));
  assert.throws(() => parse([]));
  const batch = Array.from({ length: MAX_ASSETS_PER_CALL }, (_, index) => ({
    name: `asset-${index}`,
    prompt: "x",
  }));
  assert.equal(validateGenerateAssetInput(parse(batch)), null);
  assert.throws(() => parse([...batch, { name: "extra", prompt: "x" }]));
});

test("asset prompts preserve framing and transparency over a placement surface", () => {
  const [input] = parse([{ name: "hero", prompt: "Tin on the right" }]).assets;
  assert.equal(input.aspect_ratio, "1:1");
  assert.equal(input.transparent, false);
  assert.equal(input.placement_surface, null);
  const surface = "#ff0088";
  assert.match(generationPrompt(input, null), /Tin on the right/);
  const opaque = generationPrompt(input, surface);
  assert.match(opaque, /Tin on the right/);
  assert.ok(opaque.includes(surface));
  const transparent = generationPrompt(
    { ...input, transparent: true },
    surface,
  );
  assert.match(transparent, /transparent background/);
  assert.ok(!transparent.includes(surface));
});
