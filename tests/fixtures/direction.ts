import type { DesignDirectionInput } from "../../ai/design/direction.ts";

/** A complete, valid direction used across the design tests. Its content is arbitrary test data. */
export const directionInput: DesignDirectionInput = {
  identity:
    "A small harbor authority that publishes tide readings for fishing crews and ferry pilots. It speaks the way a harbor notice does: exact, short and unadorned, trusted because it never exaggerates. Its world is brass gauges, night water and printed charts.",
  concept:
    "A tide archive read like a night chart: the page is a dark instrument panel where the only bright things are the measurements that matter, so a visitor feels they are standing at the gauge.",
  components: [],
  clientImages: [],
  openingViewport:
    "Slim top bar with station mark left and two quiet links right on deep dark canvas. The full 1440x900 opening holds the single glowing brass tide curve spanning edge to edge across the lower half, with a crisp three-word display headline and one subtle reading button anchored above its crest, leaving 65% calm dark field.",
  sections: [
    {
      name: "Today's readings",
      holds: "Every station's current height and next turn of tide.",
      job: "Crews check which station turns first.",
      form: "rows",
      ground: "canvas",
    },
    {
      name: "The tide curve",
      holds: "This week's curve for the main harbour gauge.",
      job: "Pilots read the week ahead at a glance.",
      form: "full-bleed",
      ground: "panel",
    },
    {
      name: "Station index",
      holds: "All forty stations with their coordinates.",
      job: "Visitors find their own station.",
      form: "card-grid",
      ground: "canvas",
    },
  ],
  composition:
    "Below the opening, a wide reading column alternates with full-bleed chart bands; no two neighboring regions share the same column split, and the page ends on a dense four-column station index.",
  mobile:
    "The rail becomes a horizontally scrolling strip of stations pinned under the header, and the curve is redrawn taller than it is wide.",
  color: {
    mode: "dark",
    canvas: "#10231C",
    ink: "#F2EDE3",
    roles: {
      surface: "#16302A",
      surfaceInk: "#F2EDE3",
      muted: "#1D3A32",
      mutedInk: "#B7C4BC",
      primary: "#E8B04A",
      primaryInk: "#10231C",
      border: "#2C4A41",
      ring: "#E8B04A",
      destructive: "#FF9B8A",
    },
    palette: [
      {
        name: "panel",
        value: "#16302A",
        on: "#F2EDE3",
        use: "Raised panels and the station rail.",
      },
      {
        name: "brass",
        value: "#E8B04A",
        on: "#10231C",
        use: "Actions and the tide curve.",
      },
      {
        name: "ink-soft",
        value: "#B7C4BC",
        on: "#10231C",
        use: "Secondary text and labels.",
      },
      {
        name: "rule",
        value: "#2C4A41",
        on: "#F2EDE3",
        use: "One-pixel rules between regions.",
      },
      {
        name: "signal",
        value: "#FF5A36",
        on: "#10231C",
        use: "The current reading only; never more than one element per viewport.",
      },
    ],
    strategy:
      "The dark canvas covers nearly everything. The warm primary marks actions and the curve; the signal color appears once per viewport on the live reading and nowhere else.",
  },
  typography: {
    display: { family: "Fraunces", italic: true, fallback: "serif" },
    body: { family: "Hanken Grotesk", fallback: "sans-serif" },
    utility: { family: "DM Mono", weights: [400, 500], fallback: "monospace" },
    treatment:
      "Headline at clamp(3.5rem, 9vw, 8.5rem), weight 400, line-height 0.95, letter-spacing -0.03em. Body at 1.0625rem with line-height 1.6 and a 62ch measure. Labels in the utility face at 0.75rem, uppercase, letter-spacing 0.08em.",
  },
  system: {
    type: [
      {
        role: "display",
        face: "display",
        desktopPx: 136,
        mobilePx: 56,
        lineHeight: 0.95,
        weight: 400,
        trackingEm: -0.03,
        uppercase: false,
      },
      {
        role: "title",
        face: "display",
        desktopPx: 48,
        mobilePx: 32,
        lineHeight: 1.1,
        weight: 400,
        trackingEm: -0.02,
        uppercase: false,
      },
      {
        role: "heading",
        face: "body",
        desktopPx: 22,
        mobilePx: 20,
        lineHeight: 1.3,
        weight: 500,
        trackingEm: 0,
        uppercase: false,
      },
      {
        role: "body",
        face: "body",
        desktopPx: 17,
        mobilePx: 16,
        lineHeight: 1.6,
        weight: 400,
        trackingEm: 0,
        uppercase: false,
      },
      {
        role: "caption",
        face: "body",
        desktopPx: 13,
        mobilePx: 12,
        lineHeight: 1.4,
        weight: 400,
        trackingEm: 0.05,
        uppercase: true,
      },
    ],
    space: {
      containerPx: 1200,
      gutterPx: 32,
      sectionPx: { desktop: 120, mobile: 64 },
      groupGapPx: 48,
      itemGapPx: 16,
    },
    nav: { heightPx: 72, logoHeightPx: 32, linkPx: 15, linkWeight: 400 },
    button: {
      heightPx: 48,
      paddingXPx: 24,
      textPx: 15,
      weight: 500,
      radiusPx: 2,
      borderPx: 0,
    },
    surface: {
      separation: "border",
      radiusPx: 2,
      borderPx: 1,
      use: "Station cards and the reading panel get a hairline border; everything else is set straight on the page.",
    },
  },
  shape: {
    treatment:
      "Nearly square corners. Regions are separated by one-pixel rules in the border color, never by shadows; nothing floats.",
  },
  imagery:
    "No photographs. Every visual is a chart or diagram drawn in code with one-pixel strokes in the foreground color and the primary for the active series.",
  artworkTreatment: null,
  motion: {
    moves: true,
    plan: "The curve draws itself once on load over 900ms; nothing else moves, and reduced motion shows it already drawn.",
  },
  voice:
    "Plain and exact, like a harbor notice: short declarative sentences and no exclamation.",
  avoid: [
    "A centered headline over a stock photograph of waves.",
    "Three equal cards explaining features under the first screen.",
  ],
};
