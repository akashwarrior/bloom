import { tool } from "./tool";
import { z } from "zod";

import type { ToolParams } from "@/ai/tools";
import { toolFailure, toolOutputSchema } from "@/ai/tools/schemas";
import { runProjectCommand } from "@/lib/runtime/runtime-service.server";

export type UiDocsRequest = Array<{ name: string; section: string | null }>;

type UiDocsPage = {
  name: string;
  section: string | null;
  content: string;
  otherSections: string[];
  truncated: boolean;
};

export type UiDocsResult = {
  pages: UiDocsPage[];
  unknown: string[];
  available: string[];
};

const DIGEST_SECTIONS: Record<string, number> = {
  "": 3_000,
  Composition: 1_500,
  Usage: 2_000,
  Styling: 1_200,
  "Data Attributes": 3_000,
};
const SECTION_LIMIT = 9_000;

/** Runs inside the project runtime: `node -e SCRIPT <request json>`. Prints a `UiDocsResult` as JSON. */
export const UI_DOCS_SCRIPT = `
const fs = require("node:fs");
const path = require("node:path");
const docs = path.join(process.cwd(), "node_modules/@ui-sdk/react/docs");
const DIGEST = ${JSON.stringify(DIGEST_SECTIONS)};
const SECTION_LIMIT = ${SECTION_LIMIT};
const SKIPPED = new Set(["README", "llms", "core", "agents"]);

const names = (dir) => fs.existsSync(dir)
  ? fs.readdirSync(dir).filter((file) => file.endsWith(".md")).map((file) => file.slice(0, -3)).filter((name) => !SKIPPED.has(name))
  : [];
const components = names(path.join(docs, "components"));
const guides = names(docs);
const key = (value) => String(value).toLowerCase().replace(/[^a-z0-9]/g, "");

function locate(name) {
  const wanted = key(name);
  const component = components.find((entry) => key(entry) === wanted);
  if (component) return path.join(docs, "components", component + ".md");
  const guide = guides.find((entry) => key(entry) === wanted);
  return guide ? path.join(docs, guide + ".md") : null;
}

function split(markdown) {
  const parts = [{ title: "", lines: [] }];
  let fenced = false;
  for (const line of markdown.split("\\n")) {
    if (line.startsWith("\`\`\`")) fenced = !fenced;
    const heading = !fenced && /^## (.+)$/.exec(line);
    if (heading) parts.push({ title: heading[1].trim(), lines: [line] });
    else parts.at(-1).lines.push(line);
  }
  return parts.map((part) => ({ title: part.title, body: part.lines.join("\\n").trim() }));
}

function clip(text, limit) {
  if (text.length <= limit) return { text, truncated: false };
  const cut = text.lastIndexOf("\\n", limit);
  return { text: text.slice(0, cut > limit / 2 ? cut : limit) + "\\n[Section continues; request it by name to read it in full.]", truncated: true };
}

const pages = [];
const unknown = [];
for (const request of JSON.parse(process.argv[1])) {
  const file = locate(request.name);
  if (!file) {
    unknown.push(request.name);
    continue;
  }
  const parts = split(fs.readFileSync(file, "utf8"));
  const titles = parts.map((part) => part.title).filter(Boolean);
  if (request.section) {
    const wanted = key(request.section);
    const match = parts.find((part) => part.title && key(part.title) === wanted) ?? parts.find((part) => part.title && key(part.title).startsWith(wanted));
    if (!match) {
      pages.push({ name: request.name, section: request.section, content: "No section named \\"" + request.section + "\\" on this page.", otherSections: titles, truncated: false });
      continue;
    }
    const body = clip(match.body, SECTION_LIMIT);
    pages.push({ name: request.name, section: match.title, content: body.text, otherSections: titles.filter((title) => title !== match.title), truncated: body.truncated });
    continue;
  }
  const isComponent = file.includes(path.sep + "components" + path.sep);
  const chosen = isComponent ? parts.filter((part) => part.title in DIGEST) : parts;
  let truncated = false;
  const content = chosen.map((part) => {
    const body = clip(part.body, isComponent ? DIGEST[part.title] : SECTION_LIMIT);
    truncated = truncated || body.truncated;
    return body.text;
  }).join("\\n\\n");
  const whole = isComponent ? { text: content, truncated: false } : clip(content, SECTION_LIMIT);
  pages.push({
    name: request.name,
    section: null,
    content: whole.text,
    otherSections: titles.filter((title) => title !== "Installation" && (!chosen.some((part) => part.title === title) || (isComponent && parts.find((part) => part.title === title).body.length > DIGEST[title]))),
    truncated: truncated || whole.truncated,
  });
}
process.stdout.write(JSON.stringify({ pages, unknown, available: unknown.length ? [...components, ...guides] : [] }));
`;

/** The result as the builder reads it: documentation as plain Markdown, not JSON-escaped. */
export function formatUiDocs(result: UiDocsResult) {
  const blocks = result.pages.map((page) =>
    [
      `# ui-sdk: ${page.name}${page.section ? ` — ${page.section}` : ""}`,
      page.content,
      page.otherSections.length > 0
        ? `Other sections of this page (request by name): ${page.otherSections.join(", ")}.`
        : "",
    ]
      .filter(Boolean)
      .join("\n\n"),
  );
  if (result.unknown.length > 0) {
    blocks.push(
      `No page for: ${result.unknown.join(", ")}. Available: ${result.available.join(", ")}.`,
    );
  }
  return blocks.join("\n\n---\n\n");
}

const pageSchema = z.strictObject({
  name: z.string(),
  section: z.string().nullable(),
  content: z.string(),
  otherSections: z.array(z.string()),
  truncated: z.boolean(),
});

const outputSchema = toolOutputSchema(
  z.strictObject({
    pages: z.array(pageSchema),
    unknown: z.array(z.string()),
    available: z.array(z.string()),
  }),
);

export const uiDocs = ({
  projectId,
  signal,
}: Pick<ToolParams, "projectId" | "signal">) =>
  tool({
    description:
      "Read ui-sdk's documentation for the version installed in this project. For a component (button, field, input, select, dialog, tabs, accordion, checkbox, switch, slider, menu, popover, tooltip, toast and the rest) it returns what the component is, a working example with its imports, how its parts nest, and the data attributes to style from, then names the page's other sections. Pass `section` to read one of those in full, such as Forms, Animation or API Reference. Guides are read the same way: forms, popups, styling-and-animation, server-rendering. Ask for every component you are about to use in one call.",
    inputSchema: z.strictObject({
      pages: z
        .array(
          z.strictObject({
            name: z
              .string()
              .trim()
              .min(1)
              .max(60)
              .describe(
                "Component or guide name, such as dialog, select or popups.",
              ),
            section: z
              .string()
              .trim()
              .min(1)
              .max(80)
              .nullable()
              .default(null)
              .describe(
                "A section of that page to read in full, by its heading. Use null for the overview.",
              ),
          }),
        )
        .min(1)
        .max(12),
    }),
    outputSchema,
    execute: async ({ pages }) => {
      try {
        const run = await runProjectCommand(
          projectId,
          {
            executable: "node",
            args: ["-e", UI_DOCS_SCRIPT, JSON.stringify(pages)],
            cwd: ".",
            timeoutMs: 30_000,
          },
          signal,
        );
        if (run.exitCode !== 0)
          throw new Error(
            (run.stderr || run.stdout).trim().slice(-600) ||
              "The documentation could not be read.",
          );
        return JSON.parse(run.stdout) as UiDocsResult;
      } catch (error) {
        signal.throwIfAborted();
        return toolFailure(
          "UI_DOCS_UNAVAILABLE",
          error,
          "Retry once. If it still fails, build with the parts shown in the system prompt and check the result with webScrape.",
        );
      }
    },
    toModelOutput: ({ output }) => ({
      type: "text" as const,
      value: "error" in output ? JSON.stringify(output) : formatUiDocs(output),
    }),
  });
