import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import test from "node:test";
import { compile } from "tailwindcss";
import { generateThemeCss } from "../ai/design/theme.ts";

import {
  colorProblems,
  designDirectionSchema,
  designSystemProblems,
  generateFontsTs,
  fontThemeLines,
  resolveFont,
  resolveFonts,
  storedDirection,
  storedDirectionSchema,
  type FontCatalog,
} from "../ai/design/direction.ts";
import { directionInput } from "./fixtures/direction.ts";

const catalog = JSON.parse(
  readFileSync(
    createRequire(import.meta.url).resolve(
      "next/dist/compiled/@next/font/dist/google/font-data.json",
    ),
    "utf8",
  ),
) as FontCatalog;

const direction = storedDirection({ ...directionInput, openingLine: null });

test("an image-led opening can pair a 64px display with 17px body text", () => {
  const system = structuredClone(direction.system);
  system.type.find((entry) => entry.role === "display")!.desktopPx = 64;
  assert.deepEqual(designSystemProblems(system, null), []);
});

test("a direction is free-form but complete: every part of the design is decided", () => {
  assert.equal(designDirectionSchema.safeParse(directionInput).success, true);
  for (const key of [
    "identity",
    "concept",
    "openingViewport",
    "composition",
    "mobile",
    "color",
    "typography",
    "system",
    "shape",
    "imagery",
    "artworkTreatment",
    "voice",
  ] as const) {
    assert.equal(
      designDirectionSchema.safeParse({ ...directionInput, [key]: undefined })
        .success,
      false,
      `${key} must be required`,
    );
  }
  // Lists the design may leave empty default to nothing.
  for (const key of ["avoid", "components", "clientImages"] as const) {
    assert.deepEqual(
      designDirectionSchema.parse({ ...directionInput, [key]: undefined })[key],
      [],
      `${key} defaults to an empty list`,
    );
  }
  // Any color, any color name and any family are accepted by the schema; nothing is chosen from a fixed list.
  const other = structuredClone(directionInput);
  other.color.palette = [
    {
      name: "plum",
      value: "#7A1FA2",
      on: "#FFFFFF",
      use: "The only color besides canvas and ink.",
    },
  ];
  other.typography.display.family = "Some Face Nobody Listed";
  assert.equal(designDirectionSchema.safeParse(other).success, true);
  assert.equal(
    designDirectionSchema.safeParse({
      ...directionInput,
      color: { ...directionInput.color, canvas: "tomato" },
    }).success,
    false,
  );
  // Reject unsupported keys in both the direction and its nested palette.
  assert.equal(
    designDirectionSchema.safeParse({ ...directionInput, openingLine: "Title" }).success,
    false,
  );
  assert.equal(
    designDirectionSchema.safeParse({
      ...directionInput,
      color: { ...directionInput.color, tokens: { primary: "#E8B04A" } },
    }).success,
    false,
  );
});

test("illegible color pairs and mode mismatches are reported as facts to fix", () => {
  assert.deepEqual(colorProblems(directionInput.color), []);

  const faint = structuredClone(directionInput.color);
  faint.ink = "#3A5148";
  faint.palette[2]!.value = "#1B332B";
  const problems = colorProblems(faint);
  assert.equal(problems.length, 3);
  assert.match(
    problems[0]!,
    /ink #3A5148 on canvas #10231C has contrast [\d.]+:1; text needs at least 4\.5:1/,
  );
  // The interface colours are checked too: the same faint ink fails on the muted fill.
  assert.match(
    problems[1]!,
    /color\.roles: ink #3A5148 on muted #1D3A32 has contrast [\d.]+:1/,
  );
  assert.match(
    problems[2]!,
    /palette "ink-soft": text #10231C on #1B332B has contrast/,
  );

  const faintRoles = structuredClone(directionInput.color);
  faintRoles.roles.primaryInk = "#D9A040";
  assert.match(
    colorProblems(faintRoles)[0]!,
    /color\.roles: primaryInk #D9A040 on primary #E8B04A/,
  );

  const wrongMode = { ...directionInput.color, mode: "light" as const };
  assert.match(
    colorProblems(wrongMode)[0]!,
    /color\.mode is "light" but canvas #10231C is dark/,
  );

  const twice = structuredClone(directionInput.color);
  twice.palette.push(
    {
      name: "brass",
      value: "#E8B04A",
      on: "#10231C",
      use: "The same name again.",
    },
    {
      name: "ink",
      value: "#F2EDE3",
      on: "#10231C",
      use: "Collides with the default text.",
    },
  );
  const named = colorProblems(twice);
  assert.ok(named.some((problem) => /"brass" is used twice/.test(problem)));
  assert.ok(named.some((problem) => /"ink" is used twice/.test(problem)));
});

test("fonts resolve against the whole Google catalog, with exact feedback when they cannot load", () => {
  const variable = resolveFont(
    { family: "fraunces", italic: true, fallback: "serif" },
    catalog,
  );
  assert.ok("font" in variable);
  assert.deepEqual(variable.font, {
    family: "Fraunces",
    importName: "Fraunces",
    weights: null,
    styles: ["normal", "italic"],
    subsets: ["latin"],
    fallback: "serif",
  });

  const fixed = resolveFont(
    { family: "DM Mono", weights: [400, 500, 800], fallback: "monospace" },
    catalog,
  );
  assert.ok("font" in fixed);
  assert.equal(fixed.font.importName, "DM_Mono");
  assert.deepEqual(fixed.font.weights, ["400", "500"]);

  const defaulted = resolveFont(
    { family: "Bebas Neue", fallback: "sans-serif" },
    catalog,
  );
  assert.ok("font" in defaulted);
  assert.deepEqual(defaulted.font.weights, ["400"]);

  const missing = resolveFont(
    { family: "Hanken Grotesque", fallback: "sans-serif" },
    catalog,
  );
  assert.ok("problem" in missing);
  assert.match(missing.problem, /not a Google Fonts family/);
  assert.match(missing.problem, /Hanken Grotesk/);

  const badWeight = resolveFont(
    { family: "Bebas Neue", weights: [700], fallback: "sans-serif" },
    catalog,
  );
  assert.ok("problem" in badWeight);
  assert.match(badWeight.problem, /has no weight 700\. Available weights: 400/);

  const all = resolveFonts(
    {
      ...directionInput.typography,
      body: { family: "Helvetica Now", fallback: "sans-serif" },
    },
    catalog,
  );
  assert.ok("problems" in all);
  assert.match(all.problems[0]!, /^typography\.body: /);
});

test("a direction is saved as decisions: its fonts ready to load, with no generated stylesheet", () => {
  const fonts = resolveFonts(direction.typography, catalog);
  assert.ok("fonts" in fonts);

  const source = generateFontsTs(fonts.fonts);
  assert.match(
    source,
    /import \{ Fraunces, Hanken_Grotesk, DM_Mono \} from "next\/font\/google";/,
  );
  assert.match(
    source,
    /const display = Fraunces\(\{ subsets: \["latin"\], variable: "--display-font", display: "swap", style: \["normal","italic"\] \}\);/,
  );
  assert.match(
    source,
    /const utility = DM_Mono\(\{ .*weight: \["400","500"\] \}\);/,
  );
  assert.match(
    source,
    /export const fontVariables = \[display\.variable, body\.variable, utility\.variable\]\.join\(" "\);/,
  );
  assert.deepEqual(fontThemeLines(fonts.fonts), [
    "--font-display: var(--display-font), serif;",
    "--font-body: var(--body-font), sans-serif;",
    "--font-utility: var(--utility-font), monospace;",
  ]);
});

test("a stored direction requires the same design decisions and a nullable opening line", () => {
  assert.equal(storedDirectionSchema.safeParse(direction).success, true);
  for (const key of [
    "identity",
    "openingViewport",
    "system",
    "openingLine",
  ] as const) {
    assert.equal(
      storedDirectionSchema.safeParse({ ...direction, [key]: undefined })
        .success,
      false,
      key,
    );
  }
  assert.equal(
    storedDirectionSchema.safeParse({ ...direction, motion: "Draw the curve." })
      .success,
    false,
  );
});

test("a generated theme keeps neutral overlays and named palette utilities", async () => {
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
