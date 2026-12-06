import { z } from "zod";

type Rgb = { r: number; g: number; b: number };

const HEX_PATTERN = /^#?([0-9a-f]{3}|[0-9a-f]{6})$/i;
const RGB_PATTERN =
  /^rgba?\(\s*(\d+(?:\.\d+)?)[\s,]+(\d+(?:\.\d+)?)[\s,]+(\d+(?:\.\d+)?)(?:[\s,/]+(\d*\.?\d+%?))?\s*\)$/i;

function clampChannel(value: number) {
  return Math.max(0, Math.min(255, Math.round(value)));
}

function parseColor(value: string): Rgb | null {
  const input = value.trim();
  const hex = HEX_PATTERN.exec(input);
  if (hex) {
    const digits =
      hex[1]!.length === 3
        ? hex[1]!
            .split("")
            .map((digit) => digit + digit)
            .join("")
        : hex[1]!;
    return {
      r: Number.parseInt(digits.slice(0, 2), 16),
      g: Number.parseInt(digits.slice(2, 4), 16),
      b: Number.parseInt(digits.slice(4, 6), 16),
    };
  }
  const rgb = RGB_PATTERN.exec(input);
  if (!rgb) return null;
  const alpha = rgb[4];
  if (alpha !== undefined) {
    const numericAlpha = alpha.endsWith("%")
      ? Number.parseFloat(alpha) / 100
      : Number.parseFloat(alpha);
    if (numericAlpha < 0.5) return null;
  }
  return {
    r: clampChannel(Number.parseFloat(rgb[1]!)),
    g: clampChannel(Number.parseFloat(rgb[2]!)),
    b: clampChannel(Number.parseFloat(rgb[3]!)),
  };
}

function linearChannel(channel: number) {
  const value = channel / 255;
  return value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4;
}

/** WCAG relative luminance in [0, 1]. */
function relativeLuminance({ r, g, b }: Rgb) {
  return (
    0.2126 * linearChannel(r) +
    0.7152 * linearChannel(g) +
    0.0722 * linearChannel(b)
  );
}

function contrastRatio(first: Rgb, second: Rgb) {
  const a = relativeLuminance(first);
  const b = relativeLuminance(second);
  return (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);
}

/** Perceived lightness class used for theme decisions: CIE L* of 60 or more. */
function isLightColor(color: Rgb) {
  const y = relativeLuminance(color);
  return 116 * (y > 0.008856 ? Math.cbrt(y) : 7.787 * y + 16 / 116) - 16 >= 60;
}

/**
 * The art direction submitted through designSite for one request. Nothing
 * here is a preset or a template: every value is authored per project, then
 * checked mechanically (contrast, font availability) before it is applied.
 */

const hex = z
  .string()
  .regex(/^#[0-9a-fA-F]{6}$/, "Use a six-digit hex color such as #1A2B3C.");

const prose = (min: number, max: number) => z.string().trim().min(min).max(max);

const paletteColorSchema = z.strictObject({
  name: z
    .string()
    .regex(/^[a-z][a-z0-9]*(?:-[a-z0-9]+)*$/, "Use a short kebab-case name.")
    .min(2)
    .max(24)
    .describe("What this color is called in this design."),
  value: hex,
  on: hex.describe(
    "The text color that sits on this color wherever it is used as a surface.",
  ),
  use: prose(8, 200).describe(
    "Where this color appears and how much of the page it may occupy.",
  ),
});

const fontSchema = z.strictObject({
  family: z
    .string()
    .trim()
    .min(2)
    .max(60)
    .describe("Exact Google Fonts family name."),
  weights: z
    .array(z.number().int().min(100).max(900).multipleOf(100))
    .max(6)
    .optional()
    .describe(
      "Weights the design uses. Needed for static families; variable families load their full range.",
    ),
  italic: z
    .boolean()
    .optional()
    .describe("Load the italic style when the design uses it."),
  fallback: z
    .enum(["sans-serif", "serif", "monospace"])
    .describe("Generic family used while the font loads."),
});

export type DirectionFont = z.infer<typeof fontSchema>;

const typographySchema = z.strictObject({
  display: fontSchema.describe(
    "Headlines and the largest type. Exposed as font-display.",
  ),
  body: fontSchema.describe(
    "Running text and interface text. Exposed as font-body.",
  ),
  utility: fontSchema
    .optional()
    .describe(
      "Optional third face, only when the design has a real job for one: tabular data, code, or a label voice the identity already has.",
    ),
  treatment: prose(80, 1_200).describe(
    "How type carries the hierarchy on this page: the size of the largest and smallest type and the steps between, weights, line-height, letter-spacing, case, measure, and where each face is used. Give real values.",
  ),
});

const rolesSchema = z
  .strictObject({
    surface: hex.describe(
      "The fill behind grouped content such as cards, panels and dialogs. The canvas colour when groups are not filled.",
    ),
    surfaceInk: hex.describe("Text on that fill."),
    muted: hex.describe(
      "The quiet fill for hover, selected and disabled states and for soft bands.",
    ),
    mutedInk: hex.describe(
      "Secondary text on the canvas and on the surface: captions, hints, metadata.",
    ),
    primary: hex.describe("The fill of the primary action."),
    primaryInk: hex.describe("The label on the primary action."),
    border: hex.describe("Hairlines and the outline of fields and controls."),
    ring: hex.describe("The focus outline."),
    destructive: hex.describe(
      "Errors and destructive actions, as text on the canvas.",
    ),
  })
  .describe(
    "The interface colours every control and component uses. Give each one; the builder may not invent colours.",
  );

const ROLE_TOKENS = {
  surface: "surface",
  surfaceInk: "surface-ink",
  muted: "muted",
  mutedInk: "muted-ink",
  primary: "primary",
  primaryInk: "primary-ink",
  border: "border",
  ring: "ring",
  destructive: "destructive",
} satisfies Record<keyof z.infer<typeof rolesSchema>, string>;

const colorSchema = z.strictObject({
  mode: z
    .enum(["light", "dark"])
    .describe("Whether the canvas is light or dark."),
  canvas: hex.describe("The page background."),
  ink: hex.describe("Default text on the canvas."),
  roles: rolesSchema,
  palette: z
    .array(paletteColorSchema)
    .min(1)
    .max(8)
    .describe(
      "Every other colour the design uses, each named for its job in this design. The builder can use only these and the interface colours, so include a white or a black when the design needs one.",
    ),
  strategy: prose(60, 900).describe(
    "Which colour is the ground of the first screen, which colours become whole section grounds and roughly how much of the site each covers, and which colour marks the primary action.",
  ),
});

const shapeSchema = z.strictObject({
  treatment: prose(40, 700).describe(
    "Edges, dividers, depth and texture, and how regions and grouped items are told apart.",
  ),
});

const typeRoleSchema = z.strictObject({
  role: z.enum(["display", "title", "heading", "body", "caption"]),
  face: z.enum(["display", "body"]),
  desktopPx: z.number().min(11).max(200),
  mobilePx: z.number().min(11).max(120),
  lineHeight: z.number().min(0.85).max(2),
  weight: z.number().int().min(100).max(900).multipleOf(100),
  trackingEm: z.number().min(-0.08).max(0.2),
  uppercase: z.boolean(),
});

const systemSchema = z
  .strictObject({
    type: z
      .array(typeRoleSchema)
      .min(4)
      .max(5)
      .describe(
        "Define the display style for prominent text where the composition calls for it, title for section headings, heading for items, body for running text and navigation, and caption for metadata and labels. Set each role's size, line height and weight together.",
      ),
    space: z
      .strictObject({
        containerPx: z.number().int().min(640).max(1600),
        gutterPx: z.number().int().min(12).max(64),
        sectionPx: z.strictObject({
          desktop: z.number().int().min(32).max(240),
          mobile: z.number().int().min(24).max(160),
        }),
        groupGapPx: z.number().int().min(8).max(96),
        itemGapPx: z.number().int().min(2).max(48),
      })
      .describe(
        "Spacing: the content width, the side gutter, the vertical space between sections, the gap between groups and the gap inside a group.",
      ),
    nav: z
      .strictObject({
        heightPx: z.number().int().min(44).max(120),
        logoHeightPx: z.number().int().min(16).max(96),
        linkPx: z.number().min(12).max(20),
        linkWeight: z.number().int().min(300).max(800).multipleOf(100),
      })
      .describe(
        "The header: its height, the logo's height in it, and the size and weight of its links.",
      ),
    button: z
      .strictObject({
        heightPx: z.number().int().min(40).max(64),
        paddingXPx: z.number().int().min(8).max(48),
        textPx: z.number().min(12).max(20),
        weight: z.number().int().min(400).max(800).multipleOf(100),
        radiusPx: z.number().min(0).max(40),
        borderPx: z.number().min(0).max(4),
      })
      .describe(
        "The one button the site uses. The primary action is filled; a secondary action is the same button without the fill.",
      ),
    surface: z
      .strictObject({
        separation: z
          .enum(["space", "fill", "border", "shadow"])
          .describe(
            "What sets a grouped item apart from the page: space alone, a filled shape, a hairline border or a soft shadow.",
          ),
        radiusPx: z.number().min(0).max(40),
        borderPx: z.number().min(0).max(4),
        use: prose(20, 300).describe(
          "Which content, if any, sits on a surface of its own and which is set straight on the page, in agreement with each section's form.",
        ),
      })
      .describe("How grouped content is held."),
  })
  .describe(
    "The interface system, in exact values. The builder builds every page from it and the finished page is measured against it.",
  );

type DirectionSystem = z.infer<typeof systemSchema>;

const motionSchema = z.strictObject({
  moves: z.boolean().describe("Whether the plan includes animation."),
  plan: prose(1, 700).describe(
    "Describe the effect, its trigger and what visitors see with reduced motion.",
  ),
});

const componentSchema = z.strictObject({
  name: z.string().min(2).max(60),
  section: prose(2, 100).describe(
    "The specific section where the component renders, using its heading or a short identifying name.",
  ),
  use: prose(30, 400).describe(
    "Which of the client's content it carries and what the visitor sees or does with it.",
  ),
});

/** How one homepage section is built. Each form is a structure, not a look: what it looks like is still the design's. */
const sectionForms = {
  rows: "one item per full-width row, led by text, so items are compared down the page",
  "card-grid": "repeated items each in its own box, set in columns",
  board: "a few options side by side as columns, separated by rules or space",
  split:
    "two halves with different jobs, such as one large image beside a list or text",
  "full-bleed":
    "one picture or colour field across the whole width, with the content set over it",
  strip: "a single row of pictures or items, uneven or scrolling sideways",
  carousel: "items shown one or a few at a time and moved through",
  statement:
    "one large line or short paragraph of type carries the whole section",
  feature: "one item given the whole section: its picture and its detail",
  form: "fields the visitor fills in",
  accordion: "questions or topics that open in place",
} as const;

type SectionForm = keyof typeof sectionForms;

const sectionSchema = z.strictObject({
  name: prose(2, 60).describe(
    "The section's heading or a short identifying name.",
  ),
  holds: prose(10, 300).describe("The client's content it holds."),
  job: prose(10, 200).describe(
    "What the visitor does with this content here, in this client's terms.",
  ),
  form: z
    .enum(Object.keys(sectionForms) as [SectionForm, ...SectionForm[]])
    .describe(
      `How it is built: ${Object.entries(sectionForms)
        .map(([form, means]) => `${form} (${means})`)
        .join("; ")}.`,
    ),
  ground: z
    .string()
    .trim()
    .min(3)
    .max(24)
    .describe(
      "The section's background: canvas, a palette colour's name, surface, muted, primary, or photo when a picture fills it.",
    ),
});

export const designDirectionSchema = z.strictObject({
  identity: prose(120, 1_200).describe(
    "What the client's own material shows, read literally: the logo's lettering and mark, each colour and how much area it covers, the objects, materials and pictures in it. When the client supplied nothing, the identity you made for them and what it is built from.",
  ),
  concept: prose(80, 900).describe(
    "The idea of this site: what it is, what a visitor sees first and what they can do on it. Name the references or components that fed it, if any did.",
  ),
  openingViewport: prose(120, 1_400).describe(
    "The first screen at 1440×900, exactly as it will be built: everything on it, where each thing sits, how large and on which colour. Quote every word that is rendered.",
  ),
  sections: z
    .array(sectionSchema)
    .min(3)
    .max(10)
    .describe(
      "The homepage after the first screen, in order: one entry per section.",
    ),
  composition: prose(150, 2_400).describe(
    "The homepage sections listed in sections, in order, in buildable detail: how each is laid out and how large things are. Then each further page: what it is for and how it is laid out.",
  ),
  mobile: prose(40, 700).describe(
    "The same design on a 390×844 phone: the first screen, then how each section changes. Nothing scrolls sideways.",
  ),
  color: colorSchema,
  typography: typographySchema,
  system: systemSchema,
  shape: shapeSchema,
  imagery: prose(40, 900).describe(
    "The builder's image plan. Which supplied images are used as they are, and where. Then each photograph or illustration to make, each a different subject named from the page's content: what is seen and the moment, where the camera is and what is in focus, the light, the area left clear for type, and its crop on desktop and phone. Or how graphics, type or real interface carry the page without pictures.",
  ),
  artworkTreatment: prose(12, 400)
    .nullable()
    .describe(
      "How every generated image in the set is shot or drawn, so the set reads as one shoot or one hand: the medium, the lens or drawing technique, the kind of light, and the grain or finish. It is added to every image, so it holds nothing that belongs to one picture: no subjects, no moods and no brand colours. Colour in a picture comes from what is in it. Never page layout, UI controls or text. Use null if no artwork is needed.",
    ),
  motion: motionSchema
    .nullish()
    .describe("Optional animation notes. Omit or use null for a still design."),
  components: z
    .array(componentSchema)
    .max(6)
    .default([])
    .describe(
      "The interactive components this design is built with, once per component. Empty when the design uses none.",
    ),
  clientImages: z
    .array(z.number().int().positive())
    .max(12)
    .default([])
    .describe(
      "The numbers of the attached images that the site shows exactly as supplied: a logo, a wordmark, photographs meant for the site. Leave out mock-ups, mood boards, palette sheets and layout references. Empty when there are none.",
    ),
  voice: prose(30, 400).describe(
    "Give the actual primary action label and a sample of supporting copy addressed to the visitor. Instructions to the designer, drafting caveats and content-production notes stay out of visible copy. Express required disclosures in the visitor's terms where they affect a choice.",
  ),
  avoid: z
    .array(prose(8, 200))
    .max(6)
    .default([])
    .describe("Things this design deliberately leaves out, if any."),
});

export type DesignDirectionInput = z.infer<typeof designDirectionSchema>;

/** The direction as stored in `.bloom/design.json`. */
export const storedDirectionSchema = z.object({
  ...designDirectionSchema.shape,
  openingLine: z.string().trim().min(1).max(240).nullable(),
});

export type DesignDirection = z.infer<typeof storedDirectionSchema>;

/** What designSite submits: the whole design, and the headline on its first screen. */
export const designSelectionSchema = z.strictObject({
  direction: designDirectionSchema,
  openingLine: storedDirectionSchema.shape.openingLine.describe(
    "Final headline, or null when the subject or interface can introduce itself. Preserve a headline the client explicitly requires. Otherwise write from what this visitor came to see or do. Replace an interchangeable draft slogan with words specific to this offer.",
  ),
});

export type DesignSelection = z.infer<typeof designSelectionSchema>;

/** Mechanical problems in the interface system that would break theme or font generation: repeated or missing roles, or weights a static family does not load. */
export function designSystemProblems(
  system: DirectionSystem,
  fonts: ResolvedFonts | null,
) {
  const problems: string[] = [];
  const roles = system.type.map((entry) => entry.role);
  for (const role of new Set(
    roles.filter((role, index) => roles.indexOf(role) !== index),
  ))
    problems.push(`system.type lists ${role} twice.`);
  const byRole = new Map(system.type.map((entry) => [entry.role, entry]));
  if (
    !(["display", "title", "body", "caption"] as const).every((role) =>
      byRole.has(role),
    )
  ) {
    problems.push("system.type needs display, title, body and caption.");
  }
  if (fonts) {
    for (const entry of system.type) {
      const font = fonts[entry.face];
      if (font.weights && !font.weights.includes(String(entry.weight))) {
        problems.push(
          `system.type ${entry.role} uses weight ${entry.weight}, which ${font.family} does not load. Add it to typography.${entry.face}.weights or change it.`,
        );
      }
    }
    if (
      fonts.body.weights &&
      !fonts.body.weights.includes(String(system.nav.linkWeight))
    ) {
      problems.push(
        `system.nav links use weight ${system.nav.linkWeight}, which ${fonts.body.family} does not load. Add it to typography.body.weights or change it.`,
      );
    }
    if (
      fonts.body.weights &&
      !fonts.body.weights.includes(String(system.button.weight))
    ) {
      problems.push(
        `system.button text uses weight ${system.button.weight}, which ${fonts.body.family} does not load. Add it to typography.body.weights or change it.`,
      );
    }
  }
  return problems;
}

/** Validate the direction that will be written to the project. */
export function storedDirection(
  input: z.input<typeof storedDirectionSchema>,
): DesignDirection {
  return storedDirectionSchema.parse(input);
}

export type FontCatalog = Record<
  string,
  { weights: string[]; styles: string[]; subsets?: string[] }
>;

type ResolvedFont = {
  family: string;
  /** Identifier exported by next/font/google. */
  importName: string;
  weights: string[] | null;
  styles: string[] | null;
  subsets: string[];
  fallback: DirectionFont["fallback"];
};

const RESERVED_COLOR_NAMES = new Set([
  "canvas",
  "ink",
  ...Object.values(ROLE_TOKENS),
]);

export function themeColorEntries({
  canvas,
  ink,
  palette,
  roles,
}: DesignDirection["color"]): Array<[string, string]> {
  return [
    ["canvas", canvas],
    ["ink", ink],
    ...palette.flatMap<[string, string]>(({ name, value, on }) => [
      [name, value],
      [`on-${name}`, on],
    ]),
    ...(Object.keys(ROLE_TOKENS) as Array<keyof typeof ROLE_TOKENS>).map<
      [string, string]
    >((role) => [ROLE_TOKENS[role], roles[role]]),
  ];
}

/** WCAG AA for running text. A floor for legibility, not a taste rule. */
const MIN_TEXT_CONTRAST = 4.5;

const rgb = (value: string): Rgb => parseColor(value)!;

function ratio(text: string, surface: string) {
  return contrastRatio(rgb(text), rgb(surface));
}

const formatRatio = (value: number) => Math.floor(value * 100) / 100;

/** Legibility and naming problems in a direction's colors. Empty when the palette is usable. */
export function colorProblems(color: DesignDirectionInput["color"]) {
  const problems: string[] = [];
  const canvasIsLight = isLightColor(rgb(color.canvas));
  if (canvasIsLight !== (color.mode === "light")) {
    problems.push(
      `color.mode is "${color.mode}" but canvas ${color.canvas} is ${canvasIsLight ? "light" : "dark"}. Make them agree.`,
    );
  }
  const base = ratio(color.ink, color.canvas);
  if (base < MIN_TEXT_CONTRAST) {
    problems.push(
      `ink ${color.ink} on canvas ${color.canvas} has contrast ${formatRatio(base)}:1; text needs at least ${MIN_TEXT_CONTRAST}:1. Adjust the lightness of one of them.`,
    );
  }
  const { roles } = color;
  const pairs: Array<[string, string, string, string, number]> = [
    [
      "surfaceInk",
      roles.surfaceInk,
      "surface",
      roles.surface,
      MIN_TEXT_CONTRAST,
    ],
    ["mutedInk", roles.mutedInk, "canvas", color.canvas, MIN_TEXT_CONTRAST],
    ["mutedInk", roles.mutedInk, "surface", roles.surface, MIN_TEXT_CONTRAST],
    ["ink", color.ink, "muted", roles.muted, MIN_TEXT_CONTRAST],
    [
      "primaryInk",
      roles.primaryInk,
      "primary",
      roles.primary,
      MIN_TEXT_CONTRAST,
    ],
    [
      "destructive",
      roles.destructive,
      "canvas",
      color.canvas,
      MIN_TEXT_CONTRAST,
    ],
    ["ring", roles.ring, "canvas", color.canvas, 3],
  ];
  for (const [textName, text, surfaceName, surface, minimum] of pairs) {
    const value = ratio(text, surface);
    if (value < minimum)
      problems.push(
        `color.roles: ${textName} ${text} on ${surfaceName} ${surface} has contrast ${formatRatio(value)}:1; it needs at least ${minimum}:1. Adjust the lightness of one of them.`,
      );
  }
  const seen = new Set(["canvas", "ink"]);
  for (const entry of color.palette) {
    if (RESERVED_COLOR_NAMES.has(entry.name) || entry.name.startsWith("on-"))
      problems.push(
        `color.palette: "${entry.name}" is the name of an interface colour. Give this colour its own name.`,
      );
    if (entry.name === "white" || entry.name === "black")
      problems.push(
        `color.palette: "${entry.name}" cannot be a colour's name here. Name it for its job in this design, such as paper or night.`,
      );
    if (seen.has(entry.name))
      problems.push(
        `palette name "${entry.name}" is used twice. Give each color a name of its own.`,
      );
    seen.add(entry.name);
    const value = ratio(entry.on, entry.value);
    if (value < MIN_TEXT_CONTRAST) {
      problems.push(
        `palette "${entry.name}": text ${entry.on} on ${entry.value} has contrast ${formatRatio(value)}:1; it needs at least ${MIN_TEXT_CONTRAST}:1.`,
      );
    }
  }
  return problems;
}

function closestFamilies(family: string, catalog: FontCatalog, limit = 5) {
  const target = family.toLowerCase().replace(/[^a-z0-9]/g, "");
  const words = family
    .toLowerCase()
    .split(/\s+/)
    .filter((word) => word.length > 2);
  return Object.keys(catalog)
    .map((name) => {
      const key = name.toLowerCase().replace(/[^a-z0-9]/g, "");
      const lower = name.toLowerCase();
      let score = 0;
      if (key.startsWith(target) || target.startsWith(key)) score += 4;
      if (key.includes(target) || target.includes(key)) score += 2;
      score += words.filter((word) => lower.includes(word)).length;
      return { name, score };
    })
    .filter((entry) => entry.score > 0)
    .sort((a, b) => b.score - a.score || a.name.length - b.name.length)
    .slice(0, limit)
    .map((entry) => entry.name);
}

/** Resolves a requested family against next/font's Google catalog, or explains why it cannot load. */
export function resolveFont(
  font: DirectionFont,
  catalog: FontCatalog,
): { font: ResolvedFont } | { problem: string } {
  const wanted = font.family.trim().toLowerCase();
  const family = Object.keys(catalog).find(
    (name) => name.toLowerCase() === wanted,
  );
  if (!family) {
    const close = closestFamilies(font.family, catalog);
    return {
      problem: `"${font.family}" is not a Google Fonts family available to next/font.${close.length > 0 ? ` Close names: ${close.join(", ")}.` : ""} Use an exact family name.`,
    };
  }
  const entry = catalog[family]!;
  const variable = entry.weights.includes("variable");
  const staticWeights = entry.weights.filter((weight) => weight !== "variable");
  let weights: string[] | null = null;
  if (!variable) {
    const requested = (font.weights ?? [])
      .map(String)
      .filter((weight) => staticWeights.includes(weight));
    if (font.weights && font.weights.length > 0 && requested.length === 0) {
      return {
        problem: `"${family}" has no weight ${font.weights.join("/")}. Available weights: ${staticWeights.join(", ")}.`,
      };
    }
    weights = requested.length > 0 ? requested : staticWeights.slice(0, 6);
  }
  const italic = Boolean(font.italic) && entry.styles.includes("italic");
  const subsets = entry.subsets?.includes("latin")
    ? ["latin"]
    : (entry.subsets ?? []).slice(0, 1);
  return {
    font: {
      family,
      importName: family.replace(/\s+/g, "_"),
      weights,
      styles: italic ? ["normal", "italic"] : null,
      subsets,
      fallback: font.fallback,
    },
  };
}

export type ResolvedFonts = {
  display: ResolvedFont;
  body: ResolvedFont;
  utility: ResolvedFont | null;
};

export function resolveFonts(
  typography: DesignDirectionInput["typography"],
  catalog: FontCatalog,
): { fonts: ResolvedFonts } | { problems: string[] } {
  const problems: string[] = [];
  const pick = (role: "display" | "body" | "utility") => {
    const spec = typography[role];
    if (!spec) return null;
    const resolved = resolveFont(spec, catalog);
    if ("problem" in resolved) {
      problems.push(`typography.${role}: ${resolved.problem}`);
      return null;
    }
    return resolved.font;
  };
  const display = pick("display");
  const body = pick("body");
  const utility = pick("utility");
  if (problems.length > 0 || !display || !body) return { problems };
  return { fonts: { display, body, utility } };
}

const FONT_VARIABLES = {
  display: "--display-font",
  body: "--body-font",
  utility: "--utility-font",
} as const;
const FONT_ROLES = ["display", "body", "utility"] as const;

/** The `@theme inline` lines that turn the loaded fonts into `font-display`, `font-body` and `font-utility`. */
export function fontThemeLines(fonts: ResolvedFonts) {
  return FONT_ROLES.flatMap((role) => {
    const font = fonts[role];
    return font
      ? [`--font-${role}: var(${FONT_VARIABLES[role]}), ${font.fallback};`]
      : [];
  });
}

/** Writes the workspace's next/font declarations and the class string for the root layout. */
export function generateFontsTs(fonts: ResolvedFonts) {
  const roles = FONT_ROLES.flatMap((role) => {
    const font = fonts[role];
    return font ? [{ role, font }] : [];
  });
  const imports = [...new Set(roles.map(({ font }) => font.importName))];
  const declarations = roles.map(({ role, font }) => {
    const options = [
      // next/font preloads by subset; a family without one is loaded on demand instead.
      font.subsets.length > 0
        ? `subsets: ${JSON.stringify(font.subsets)}`
        : "preload: false",
      `variable: "${FONT_VARIABLES[role]}"`,
      `display: "swap"`,
      ...(font.weights ? [`weight: ${JSON.stringify(font.weights)}`] : []),
      ...(font.styles ? [`style: ${JSON.stringify(font.styles)}`] : []),
    ];
    return `export const ${role} = ${font.importName}({ ${options.join(", ")} });`;
  });
  return [
    "// Written by Bloom from DESIGN.md.",
    `import { ${imports.join(", ")} } from "next/font/google";`,
    "",
    ...declarations,
    "",
    `export const fontVariables = [${roles.map(({ role }) => `${role}.variable`).join(", ")}].join(" ");`,
    "",
  ].join("\n");
}
