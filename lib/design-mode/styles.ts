/**
 * The style properties the inline editor changes. Each edit value is a small
 * string the editor and the source patcher share: a px number ("24"), a design
 * token ("token:primary") or a hex color. `editCss` turns it into the inline
 * style used for the live preview and `editClass` into the Tailwind class
 * written to source on Apply.
 */
export const DESIGN_PROPS = [
  "fontFamily",
  "fontSize",
  "color",
  "opacity",
  "backgroundColor",
] as const;

export type DesignProp = (typeof DESIGN_PROPS)[number];
export type DesignEdits = Partial<Record<DesignProp, string>>;

type DesignToken = { name: string; value: string };

export type DesignElement = {
  styles: Record<DesignProp, string>;
  textEditable: boolean;
  tokens: { colors: DesignToken[]; fonts: DesignToken[] };
};

const isNumber = (value: string) => /^-?\d+(?:\.\d+)?$/.test(value.trim());
const tokenOf = (value: string) =>
  value.startsWith("token:") ? value.slice("token:".length) : null;

/** Inline CSS for the live preview. */
export function editCss(prop: DesignProp, value: string): string {
  const token = tokenOf(value);
  if (prop === "fontFamily") return token ? `var(--font-${token})` : value;
  if (prop === "color" || prop === "backgroundColor") {
    return token ? `var(--color-${token}, var(--${token}))` : value;
  }
  if (prop === "opacity")
    return isNumber(value) ? String(Number(value) / 100) : value;
  return isNumber(value) ? `${value.trim()}px` : value;
}

/** The Tailwind class that reproduces an edit in source. */
export function editClass(prop: DesignProp, value: string): string | null {
  const token = tokenOf(value);
  const trimmed = value.trim();
  if (!trimmed) return null;

  switch (prop) {
    case "fontFamily":
      return token ? `font-${token}` : null;
    case "fontSize":
      return isNumber(trimmed) ? `text-[${Number(trimmed)}px]` : null;
    case "color":
    case "backgroundColor": {
      const prefix = prop === "color" ? "text" : "bg";
      if (token) return `${prefix}-${token}`;
      if (trimmed === "transparent") return `${prefix}-transparent`;
      return /^#[0-9a-f]{3,8}$/i.test(trimmed)
        ? `${prefix}-[${trimmed.toLowerCase()}]`
        : null;
    }
    case "opacity":
      return isNumber(trimmed)
        ? `opacity-${Math.round(Math.min(100, Math.max(0, Number(trimmed))))}`
        : null;
  }
}

/** Display value for a computed CSS value: "66.9333px" -> "66.9", "0.4" opacity -> "40". */
export function displayValue(prop: DesignProp, computed: string): string {
  if (prop === "fontSize") {
    const match = /^(-?\d+(?:\.\d+)?)px$/.exec(computed);
    return match ? String(Math.round(Number(match[1]) * 10) / 10) : computed;
  }
  if (prop === "opacity") return String(Math.round(Number(computed) * 100));
  return computed;
}

export function rgbToHex(color: string) {
  const match = /^rgba?\((\d+),\s*(\d+),\s*(\d+)(?:,\s*([\d.]+))?\)$/.exec(
    color.trim(),
  );
  if (!match) return color.startsWith("#") ? color : null;
  if (match[4] !== undefined && Number(match[4]) === 0) return "transparent";
  return `#${[match[1], match[2], match[3]].map((part) => Number(part).toString(16).padStart(2, "0")).join("")}`;
}
