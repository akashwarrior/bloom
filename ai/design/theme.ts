import {
  fontThemeLines,
  themeColorEntries,
  type DesignDirection,
  type ResolvedFonts,
} from "./direction.ts";

/** The ui-sdk layer is declared first so project styles beat its behaviour CSS; its look sits in `components`, under utilities. */
const STYLESHEET_IMPORTS = [
  "@layer ui-sdk;",
  "",
  '@import "tailwindcss";',
  '@import "@ui-sdk/core/web.css" layer(components);',
];

/** ui-sdk's stylesheet underlines and recolors every link; page links keep the look the page gives them. */
const LINK_RESET = [
  "@layer components {",
  "  a:not([data-slot]) {",
  "    color: inherit;",
  "    text-decoration: inherit;",
  "  }",
  "}",
];

export const THEME_CSS_PATH = "app/theme.css";
export const FONTS_TS_PATH = "app/fonts.ts";
export const GLOBALS_CSS_PATH = "app/globals.css";

const THEME_IMPORT = '@import "./theme.css";';

const round = (value: number) => Math.round(value * 10_000) / 10_000;

/** A size that runs linearly from `mobile` at a 390px viewport to `desktop` at 1440px, held outside that range. */
function fluidSize(mobile: number, desktop: number) {
  if (mobile === desktop) return `${desktop}px`;
  const slope = (desktop - mobile) / (1440 - 390);
  const base = mobile - slope * 390;
  const [low, high] = mobile < desktop ? [mobile, desktop] : [desktop, mobile];
  return `clamp(${low}px, ${round(base)}px + ${round(slope * 100)}vw, ${high}px)`;
}

const TYPE_USES: Record<
  DesignDirection["system"]["type"][number]["role"],
  string
> = {
  display: "Prominent display text",
  title: "Section headings",
  heading: "Item headings",
  body: "Running text",
  caption: "Labels and metadata",
};

/** The type styles of a direction as named classes: `type-display` … `type-caption` and `type-nav`. */
export function typeClasses(direction: DesignDirection) {
  const system = direction.system;
  const classes = system.type.map(({ role, ...style }) => ({
    name: `type-${role}`,
    use: TYPE_USES[role],
    ...style,
  }));
  classes.push({
    name: "type-nav",
    use: "Header links",
    face: "body",
    desktopPx: system.nav.linkPx,
    mobilePx: system.nav.linkPx,
    lineHeight: 1.4,
    weight: system.nav.linkWeight,
    trackingEm: 0,
    uppercase: false,
  });
  return classes;
}

/** The ui-sdk spacing unit: a control is eight units tall. */
const uiSpacingRem = (heightPx: number) => round(heightPx / 128);

/** `app/theme.css`: every colour as a named role, the type styles, spacing and radii as classes, and ui-sdk's variables. */
export function generateThemeCss(
  direction: DesignDirection,
  fonts: ResolvedFonts,
) {
  const { color } = direction;
  const { space, nav, button, surface } = direction.system;
  const names = themeColorEntries(color);
  const fontLines = fontThemeLines(fonts);
  const utilities = typeClasses(direction).map((style) =>
    [
      `@utility ${style.name} {`,
      `  font-family: var(--font-${style.face});`,
      `  font-size: ${fluidSize(style.mobilePx, style.desktopPx)};`,
      `  line-height: ${style.lineHeight};`,
      `  font-weight: ${style.weight};`,
      `  letter-spacing: ${style.trackingEm}em;`,
      `  text-transform: ${style.uppercase ? "uppercase" : "none"};`,
      "}",
    ].join("\n"),
  );
  return [
    "/* Written by Bloom from DESIGN.md. Change a value here only when the design itself changes. */",
    "",
    ":root {",
    `  color-scheme: ${color.mode};`,
    ...names.map(([name, value]) => `  --${name}: ${value};`),
    "  --ui-background: var(--canvas);",
    "  --ui-foreground: var(--ink);",
    "  --ui-muted: var(--muted);",
    "  --ui-muted-foreground: var(--muted-ink);",
    "  --ui-border: var(--border);",
    "  --ui-input: var(--border);",
    "  --ui-primary: var(--primary);",
    "  --ui-primary-foreground: var(--primary-ink);",
    "  --ui-destructive: var(--destructive);",
    "  --ui-ring: var(--ring);",
    "  --ui-ring-border: var(--ring);",
    "  --ui-overlay: color-mix(in srgb, var(--ink) 45%, transparent);",
    `  --ui-radius: ${button.radiusPx}px;`,
    `  --ui-font-size: ${button.textPx}px;`,
    `  --ui-spacing: ${uiSpacingRem(button.heightPx)}rem;`,
    "}",
    "",
    "@theme inline {",
    "  --color-*: initial;",
    "  --color-white: #fff;",
    "  --color-black: #000;",
    ...names.map(([name]) => `  --color-${name}: var(--${name});`),
    ...fontLines.map((line) => `  ${line}`),
    `  --container-page: ${space.containerPx}px;`,
    `  --spacing-gutter: ${space.gutterPx}px;`,
    `  --spacing-section: ${fluidSize(space.sectionPx.mobile, space.sectionPx.desktop)};`,
    `  --spacing-group: ${space.groupGapPx}px;`,
    `  --spacing-item: ${space.itemGapPx}px;`,
    `  --spacing-header: ${nav.heightPx}px;`,
    `  --spacing-logo: ${nav.logoHeightPx}px;`,
    `  --spacing-control: ${button.heightPx}px;`,
    `  --radius-control: ${button.radiusPx}px;`,
    `  --radius-surface: ${surface.radiusPx}px;`,
    "}",
    "",
    ...utilities.flatMap((block) => [block, ""]),
    "body {",
    "  background: var(--canvas);",
    "  color: var(--ink);",
    "  font-family: var(--font-body);",
    "}",
    "",
    "@layer components {",
    '  [data-slot="button"] {',
    `    font-weight: ${button.weight};`,
    `    padding-inline: ${button.paddingXPx}px;`,
    `    border-width: ${button.borderPx}px;`,
    "  }",
    "}",
    "",
  ].join("\n");
}

/** The scaffold's stylesheet is replaced; a stylesheet the builder already changed only gains the theme import. */
export function globalsCssWithTheme(existing: string | null) {
  if (
    existing === null ||
    (existing.includes("--background: #FFFFFF;") &&
      existing.includes("--foreground: #171717;"))
  ) {
    return [...STYLESHEET_IMPORTS, THEME_IMPORT, "", ...LINK_RESET, ""].join(
      "\n",
    );
  }
  if (existing.includes(THEME_IMPORT)) return existing;
  const lines = existing.split("\n");
  const last = lines.findLastIndex((line) => /^\s*@import\b/.test(line));
  if (last < 0) return `${THEME_IMPORT}\n${existing}`;
  lines.splice(last + 1, 0, THEME_IMPORT);
  return lines.join("\n");
}
