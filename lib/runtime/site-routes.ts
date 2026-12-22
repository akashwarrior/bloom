/** Routes of a Next.js app and the names of its source files, as the site sweep needs them. */

/** Only standalone pages can be opened directly in the preview. */
export function isAppPageFile(file: string) {
  return /^app\/(?:[^_@/][^/]*\/)*page\.[jt]sx?$/.test(file);
}

/** `app/(site)/activities/[slug]/page.tsx` is `/activities/[slug]`. */
export function routeOfFile(file: string) {
  const segments = file
    .split("/")
    .slice(1, -1)
    .filter((segment) => !/^\(.*\)$/.test(segment))
    .map((segment) => segment.replace(/^%5F/i, "_"));
  return `/${segments.join("/")}`;
}

export function staticRouteOfFile(file: string) {
  const route = routeOfFile(file);
  return route.includes("[") ? null : route;
}

/** Compare path segments in order, preferring static matches, then parameters, then catch-alls. */
function matchRoute(route: string, path: string[]) {
  let rank = "";
  const segments = route.split("/").filter(Boolean);
  for (const [i, segment] of segments.entries()) {
    if (segment.startsWith("[[...")) return rank + "3";
    if (!path[i]) return null;
    if (segment.startsWith("[...")) return rank + "2";
    if (segment.startsWith("[")) rank += "1";
    else if (segment === path[i]) rank += "0";
    else return null;
  }
  return segments.length === path.length ? rank : null;
}

export function routeFileFor(path: string, routeFiles: readonly string[]) {
  const segments = path.split(/[?#]/, 1)[0].split("/").filter(Boolean);
  let best: { file: string; rank: string } | undefined;
  for (const file of routeFiles) {
    const rank = matchRoute(routeOfFile(file), segments);
    if (rank !== null && (!best || rank < best.rank)) best = { file, rank };
  }
  return best?.file ?? null;
}

/** Page files whose route has no dynamic segment; the site sweep opens these even when nothing links to them. */
export function staticRoutePaths(routeFiles: readonly string[]) {
  return routeFiles.map(staticRouteOfFile).filter((route) => route !== null);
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
