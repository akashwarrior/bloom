import { z } from "zod";

import type { DesignDirection, DirectionFont } from "./direction.ts";
import { typeClasses } from "./theme.ts";

/** Stable design evidence stored in `.bloom/design.json`; regenerated into DESIGN.md. */
export const designNotesSchema = z.object({
  requestedReference: z
    .object({
      url: z.url({ protocol: /^https?$/ }),
      screenshotUrl: z.string().startsWith("/api/assets/"),
    })
    .optional(),
  liveReferences: z
    .array(
      z.object({
        url: z.url({ protocol: /^https?$/ }),
        galleryUrl: z.url({ protocol: /^https?$/ }),
        title: z.string().max(180),
      }),
    )
    .max(3)
    .optional(),
});

export type DesignNotes = z.infer<typeof designNotesSchema>;

function fontLine(label: string, font: DirectionFont) {
  const weights =
    font.weights && font.weights.length > 0
      ? `, weights ${font.weights.join("/")}`
      : "";
  return `- ${label}: ${font.family}${weights}${font.italic ? ", with italics" : ""}.`;
}

function systemSection(direction: DesignDirection) {
  const { space, nav, button, surface } = direction.system;
  const roles = direction.color.roles;
  const { canvas, palette } = direction.color;
  const hex = (value: string) => value.toUpperCase();
  const faceFamily = (face: string, fonts: DesignDirection["typography"]) =>
    face === "display" ? fonts.display.family : fonts.body.family;
  const typeRows = typeClasses(direction).map(
    (style) =>
      `| \`${style.name}\` | ${style.use} | ${style.desktopPx}px | ${style.mobilePx}px | ${faceFamily(style.face, direction.typography)} | ${style.weight} |`,
  );
  const colorRows = [
    `| \`bg-canvas\` | ${hex(canvas)} | \`text-ink\` | The page background. |`,
    `| \`bg-surface\` | ${hex(roles.surface)} | \`text-surface-ink\` | Grouped content: cards, panels, dialogs. |`,
    `| \`bg-muted\` | ${hex(roles.muted)} | \`text-ink\` | Hover, selected and disabled fills; soft bands. |`,
    `| \`bg-primary\` | ${hex(roles.primary)} | \`text-primary-ink\` | The primary action. |`,
    ...palette.map(
      (entry) =>
        `| \`bg-${entry.name}\` | ${hex(entry.value)} | \`text-on-${entry.name}\` | ${entry.use.replace(/\|/g, "/")} |`,
    ),
  ];
  const borders = [
    ...new Set(
      [1, button.borderPx, surface.borderPx].filter((value) => value > 0),
    ),
  ].join(" and ");
  const held = {
    space: "space alone",
    fill: "a filled shape",
    border: `a ${surface.borderPx}px border`,
    shadow: "a soft shadow",
  }[surface.separation];
  return `## System

Bloom wrote this design's theme to \`app/theme.css\`. Build every page from the classes below and nothing else: no colour codes, no font sizes, weights or line heights, and no corner radii written by hand.

**Type.** One class sets the face, size, line height, weight, tracking and case together.

| Class | Use | Desktop | Mobile | Face | Weight |
| --- | --- | --- | --- | --- | --- |
${typeRows.join("\n")}

**Colour.** Each surface has the text colour that goes on it.

| Surface | Colour | Text on it | Where it is used |
| --- | --- | --- | --- |
${colorRows.join("\n")}

Also \`text-muted-ink\` (${hex(roles.mutedInk)}) for secondary text, \`border-border\` (${hex(roles.border)}) for hairlines and control outlines, \`outline-ring\` (${hex(roles.ring)}) for focus and \`text-destructive\` (${hex(roles.destructive)}) for errors. A colour may take an opacity modifier (\`bg-ink/10\`).

**Layout.** \`max-w-page\` (${space.containerPx}px) with \`px-gutter\` (${space.gutterPx}px) holds the content. Sections are \`py-section\` apart (${space.sectionPx.mobile}px on a phone, ${space.sectionPx.desktop}px on desktop). Groups sit \`gap-group\` (${space.groupGapPx}px) apart and the items inside a group \`gap-item\` (${space.itemGapPx}px). The header is \`h-header\` (${nav.heightPx}px) and the logo in it \`h-logo\` (${nav.logoHeightPx}px).

**Shape.** \`rounded-control\` (${button.radiusPx}px) on buttons and fields, \`rounded-surface\` (${surface.radiusPx}px) on grouped content and pictures. Borders are ${borders}px.

**Controls.** ui-sdk's buttons, fields, selects and dialogs already take this design's height (${button.heightPx}px), text size, weight, corners and colours from the theme. Use them as they are: \`data-variant="solid"\` for the primary action, the plain variant for the others.

**Grouped content.** Set apart by ${held}. ${surface.use}

`;
}

function referencesSection({
  requestedReference,
  liveReferences = [],
}: DesignNotes) {
  if (!requestedReference && liveReferences.length === 0) return "";

  const links = liveReferences.map(
    ({ url, galleryUrl }) =>
      `- Featured site <${url}> · Gallery entry <${galleryUrl}>`,
  );
  if (requestedReference) {
    links.unshift(
      `- Client's reference <${requestedReference.url}> · Screenshot <${requestedReference.screenshotUrl}>`,
    );
  }
  return `\n## Inspiration\n\nUse the references for the design principles they demonstrate.\n\n${links.join("\n")}\n`;
}

/** The theme contract shared by the builder and the workspace. */
export function generateDesignDoc(
  direction: DesignDirection,
  notes: DesignNotes = {},
) {
  const { display, body, utility } = direction.typography;
  const sections = direction.sections
    .map(
      (section, index) =>
        `${index + 1}. **${section.name}**: ${section.form} on ${section.ground}. ${section.holds} ${section.job}`,
    )
    .join("\n");
  const voice = direction.openingLine
    ? `**Opening line.** ${direction.openingLine}`
    : "Lead directly with the visual or task, without an added headline.";
  const components = direction.components.length
    ? `## Components\n\n${direction.components.map(({ name, section, use }) => `- **${name}** in ${section}. ${use}`).join("\n")}\n\n`
    : "";
  const fontInstructions =
    'The fonts are loaded in `app/fonts.ts`. In `app/layout.tsx`, `import { fontVariables } from "./fonts"` and put it on `<html>`: ``className={`${fontVariables} antialiased`}``.';

  return `# Design direction

Build the pages, components and layout from this direction and its System section. Bloom writes this file, \`.bloom/design.json\`, and the theme in \`app/theme.css\` and \`app/fonts.ts\`.

## The identity

${direction.identity}

## The idea

${direction.concept}

## Composition

**First viewport (1440×900 above the fold).** ${direction.openingViewport}

**Homepage sections after the first screen.** Each is built in its form, on its ground, in this order.

${sections}

${direction.composition}

**Narrow screens.** ${direction.mobile}

${components}## Imagery

${direction.imagery}${direction.artworkTreatment ? `\n\n**Artwork treatment.** ${direction.artworkTreatment}` : ""}

${direction.motion ? `## Motion\n\n${direction.motion.plan}\n\n` : ""}## Voice

${voice}

${direction.voice}

${direction.avoid.length > 0 ? `## What this design refuses\n\n${direction.avoid.map((item) => `- ${item}`).join("\n")}\n\n` : ""}## Color

${direction.color.strategy}

The page is designed for ${direction.color.mode} mode.

## Type

${fontLine("Display", display)}
${fontLine("Body", body)}
${utility ? fontLine("Utility", utility) : "- Utility: none."}

${direction.typography.treatment}

${fontInstructions}

${systemSection(direction)}## Shape and controls

${direction.shape.treatment}
${referencesSection(notes)}`;
}
