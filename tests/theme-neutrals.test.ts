import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import test from "node:test";
import { compile } from "tailwindcss";
import {
  resolveFonts,
  storedDirection,
  type FontCatalog,
} from "../ai/design/direction.ts";
import { generateThemeCss } from "../ai/design/theme.ts";
import { directionInput } from "./fixtures/direction.ts";

test("a generated theme keeps neutral overlays and named palette utilities", async () => {
  const catalogPath = createRequire(import.meta.url).resolve(
    "next/dist/compiled/@next/font/dist/google/font-data.json",
  );
  const catalog = JSON.parse(readFileSync(catalogPath, "utf8")) as FontCatalog;
  const direction = storedDirection({ ...directionInput, openingLine: null });
  const resolved = resolveFonts(direction.typography, catalog);
  assert.ok("fonts" in resolved);
  const compiler = await compile(
    generateThemeCss(direction, resolved.fonts) + "\n@tailwind utilities;",
  );
  const css = compiler.build([
    "text-white",
    "text-white/85",
    "bg-black",
    "bg-white/[0.96]",
    "text-primary",
  ]);
  for (const selector of [
    ".text-white",
    ".text-white\\/85",
    ".bg-black",
    ".bg-white\\/\\[0\\.96\\]",
    ".text-primary",
  ]) {
    assert.ok(css.includes(selector + " {"), selector);
  }
});
