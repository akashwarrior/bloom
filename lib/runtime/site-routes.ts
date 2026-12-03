/** Routes of a Next.js app and the names of its source files, as the site sweep needs them. */

/** `app/(site)/activities/[slug]/page.tsx` is `/activities/[slug]`. */
export function routeOfFile(file: string) {
  const segments = file
    .split("/")
    .slice(1, -1)
    .filter((segment) => !/^\(.*\)$/.test(segment));
  return `/${segments.join("/")}`;
}

const isDynamic = (route: string) => /\[/.test(route);

function routePattern(route: string) {
  const parts = route
    .split("/")
    .filter(Boolean)
    .map((segment) => {
      if (/^\[\[\.\.\.[^\]]+\]\]$/.test(segment)) return "(?:/.*)?";
      if (/^\[\.\.\.[^\]]+\]$/.test(segment)) return "/.+";
      if (/^\[[^\]]+\]$/.test(segment)) return "/[^/]+";
      return `/${segment.replace(/[.*+?^${}()|\\]/g, "\\$&")}`;
    });
  return new RegExp(`^${parts.join("") || "/"}$`);
}

/** The page file that renders a path, preferring a static route over a dynamic one. */
export function routeFileFor(path: string, routeFiles: readonly string[]) {
  const matches = routeFiles
    .map((file) => ({ file, route: routeOfFile(file) }))
    .filter(({ route }) => routePattern(route).test(path));
  return (
    (matches.find(({ route }) => !isDynamic(route)) ?? matches[0])?.file ?? null
  );
}

/** Page files whose route has no dynamic segment; the site sweep opens these even when nothing links to them. */
export function staticRoutePaths(routeFiles: readonly string[]) {
  return routeFiles.map(routeOfFile).filter((route) => !isDynamic(route));
}

const AUTHORED =
  /^(?:app|components|lib|docs)\/.+\.(?:[cm]?[jt]sx?|mdx?|json|css)$/i;
const BASENAME_SCOPE = /^(?:lib|docs)\//;

/** Authored source files whose path, or for lib/ and docs/ whose name, appears in text a visitor reads. */
export function visibleSourceNames(text: string, files: readonly string[]) {
  const found: { file: string; excerpt: string }[] = [];
  for (const file of files) {
    if (!AUTHORED.test(file)) continue;
    const base = file.split("/").at(-1)!;
    const candidates = BASENAME_SCOPE.test(file) ? [file, base] : [file];
    for (const needle of candidates) {
      const at = text.indexOf(needle);
      if (at < 0) continue;
      const from = Math.max(0, at - 40);
      const to = Math.min(text.length, at + needle.length + 40);
      let window = text.slice(from, to);
      if (from > 0 && !/\s/.test(text[from - 1]!))
        window = window.replace(/^\S*/, "");
      if (to < text.length && !/\s/.test(text[to]!))
        window = window.replace(/\S*$/, "");
      found.push({
        file,
        excerpt: window.replace(/\s+/g, " ").trim().slice(0, 120),
      });
      break;
    }
  }
  return found;
}
