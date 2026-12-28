import assert from "node:assert/strict";
import test from "node:test";

import {
  buildModelAssetResult,
  generateAssetOutputSchema,
} from "../ai/tools/generate-asset.ts";

const assetId = "6f0c8d2e-8a1b-4c3d-8e9f-0a1b2c3d4e5f";
const url = `/api/assets/${assetId}`;
const localPath = "/bloom-generated-assets/hero-orbit.png";

test("mixed batches expose installed paths and errors to the model", () => {
  const failed = {
    status: "error" as const,
    name: "work-chair",
    error: {
      code: "ASSET_GENERATION_FAILED",
      message: "Failed",
      recovery: "Retry",
    },
  };
  const output = generateAssetOutputSchema.parse({
    assets: [{ status: "success", name: "hero-orbit", url, localPath }, failed],
  });
  assert.ok("assets" in output);
  assert.deepEqual(output.assets.map(buildModelAssetResult), [
    { status: "success", name: "hero-orbit", assetId, localPath },
    failed,
  ]);
});

test("only successful assets require a project path", () => {
  generateAssetOutputSchema.parse({
    error: { code: "ASSET_BATCH_REJECTED", message: "Duplicate name" },
  });
  assert.throws(() =>
    generateAssetOutputSchema.parse({
      assets: [{ status: "success", name: "hero-orbit", url }],
    }),
  );
});
