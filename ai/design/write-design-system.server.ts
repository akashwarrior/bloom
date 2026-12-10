import "server-only";

import { z } from "zod";

import {
  designNotesSchema,
  generateDesignDoc,
  type DesignNotes,
} from "@/ai/design/design-skill";
import {
  generateFontsTs,
  storedDirectionSchema,
  type DesignDirection,
  type ResolvedFonts,
} from "@/ai/design/direction";
import {
  FONTS_TS_PATH,
  GLOBALS_CSS_PATH,
  THEME_CSS_PATH,
  generateThemeCss,
  globalsCssWithTheme,
} from "@/ai/design/theme";
import {
  applyProjectChanges,
  captureProjectSourceSnapshot,
} from "@/lib/runtime/runtime-service.server";

/** The accepted design, kept in the project so later runs build on the same direction. */
export const DESIGN_STATE_PATH = ".bloom/design.json";

const designStateSchema = z.object({
  notes: designNotesSchema,
  direction: storedDirectionSchema,
});

type DesignState = z.infer<typeof designStateSchema>;

export function readDesignState(
  files: Array<{ path: string; content: string }>,
): DesignState | null {
  const file = files.find((entry) => entry.path === DESIGN_STATE_PATH);
  if (!file) return null;
  try {
    const parsed = designStateSchema.safeParse(JSON.parse(file.content));
    return parsed.success ? parsed.data : null;
  } catch {
    return null;
  }
}

type WriteDesignSystemInput = {
  projectId: string;
  signal?: AbortSignal;
  notes: DesignNotes;
  direction: DesignDirection;
  fonts: ResolvedFonts;
  onPlanned?: (paths: string[]) => void;
};

/** Save the direction and theme in one atomic source batch. */
export async function writeDesignSystem({
  projectId,
  signal,
  notes,
  direction,
  fonts,
  onPlanned,
}: WriteDesignSystemInput) {
  const state: DesignState = { notes, direction };
  const [globalsFile] = await captureProjectSourceSnapshot(projectId, signal, [
    GLOBALS_CSS_PATH,
  ]);
  if (globalsFile?.encoding === "base64")
    throw new Error(`${GLOBALS_CSS_PATH} must be a text file`);
  const globals = globalsFile?.content ?? null;
  const nextGlobals = globalsCssWithTheme(globals);
  const brief = generateDesignDoc(direction, notes);
  const changes = [
    { type: "create" as const, path: "DESIGN.md", content: brief },
    {
      type: "create" as const,
      path: DESIGN_STATE_PATH,
      content: `${JSON.stringify(state, null, 2)}\n`,
    },
    {
      type: "create" as const,
      path: THEME_CSS_PATH,
      content: generateThemeCss(direction, fonts),
    },
    {
      type: "create" as const,
      path: FONTS_TS_PATH,
      content: generateFontsTs(fonts),
    },
  ];
  if (nextGlobals !== globals)
    changes.push({
      type: "create",
      path: GLOBALS_CSS_PATH,
      content: nextGlobals,
    });
  const paths = changes.map(({ path }) => path);
  onPlanned?.(paths);
  const { contents } = await applyProjectChanges(projectId, changes, {
    signal,
    typecheck: false,
  });
  return { paths, contents, brief };
}
