import { addAbortListener } from "node:events";
import type { ReferenceBrowser } from "../../lib/runtime/web-scrape.server.ts";

const GALLERIES = [
  {
    domain: "siteinspire.com",
    scope: "www.siteinspire.com/website",
    entries: /^\/websites?\/.+/,
  },
  {
    domain: "httpster.net",
    scope: "httpster.net/website",
    entries: /^\/website\/.+/,
  },
  {
    domain: "lapa.ninja",
    scope: "www.lapa.ninja/post",
    entries: /^\/post\/.+/,
  },
];

const MAX_REFERENCES = 3;
const LOOKUP_MS = 25_000;

type Gallery = (typeof GALLERIES)[number];
type SearchHit = { url: string; title?: string };
export type LiveReferenceSource = {
  url: string;
  galleryUrl: string;
  title: string;
};
type LiveReference = LiveReferenceSource & { bytes: Uint8Array };

function publicUrl(value: string) {
  try {
    const url = new URL(value);
    return /^https?:$/.test(url.protocol) &&
      !url.username &&
      !url.password &&
      !url.port
      ? url
      : null;
  } catch {
    return null;
  }
}

function domain(url: URL) {
  return url.hostname.replace(/^www\.|\.$/g, "");
}

async function searchGallery(
  query: string,
  gallery: Gallery,
  apiKey: string,
  signal: AbortSignal,
  fetchSearch: typeof fetch,
) {
  const response = await fetchSearch("https://api.exa.ai/search", {
    method: "POST",
    headers: { "x-api-key": apiKey, "Content-Type": "application/json" },
    body: JSON.stringify({
      query,
      type: "lite",
      numResults: 6,
      includeDomains: [gallery.scope],
    }),
    signal,
  });
  if (!response.ok) return [];
  const body = (await response.json()) as { results?: SearchHit[] };
  return (body.results ?? []).flatMap(({ url, title }) => {
    const entry = publicUrl(url);
    if (
      !entry ||
      domain(entry) !== gallery.domain ||
      !gallery.entries.test(entry.pathname)
    )
      return [];
    return [{ url: entry, title: title?.trim().slice(0, 180) || "" }];
  });
}

function featuredSite(
  gallery: Gallery,
  links: Awaited<ReturnType<ReferenceBrowser["links"]>>,
) {
  for (const link of links) {
    const url = publicUrl(link.url);
    if (!url || GALLERIES.some((item) => item.domain === domain(url))) continue;
    const isFeatured =
      gallery.domain === "siteinspire.com"
        ? link.inHeading
        : gallery.domain === "lapa.ninja"
          ? /^visit (?:the )?(?:website|site)\b/i.test(link.label)
          : /^visit(?: (?:the )?(?:website|site))?$/i.test(link.label) ||
            link.label.toLowerCase().replace(/^www\./, "") === domain(url);
    if (isFeatured) return url;
  }
  return null;
}

export async function findLiveReferences(
  query: string,
  signal: AbortSignal,
  {
    apiKey = process.env.EXA_API_KEY,
    fetchSearch = fetch,
    random = Math.random,
    openBrowser = async (
      budget: AbortSignal,
      run: (pages: ReferenceBrowser) => Promise<void>,
    ) => {
      const { withReferenceBrowser } =
        await import("../../lib/runtime/web-scrape.server.ts");
      return withReferenceBrowser(budget, run);
    },
  } = {},
): Promise<LiveReference[]> {
  signal.throwIfAborted();
  if (!apiKey) return [];
  const deadline = new AbortController();
  const budget = AbortSignal.any([signal, deadline.signal]);
  const timer = setTimeout(() => deadline.abort(), LOOKUP_MS);
  const references = new Map<string, LiveReference>();
  const capturing = new Set<string>();
  const searches = GALLERIES.map((gallery) => ({
    gallery,
    hits: searchGallery(query, gallery, apiKey, budget, fetchSearch).catch(
      () => [],
    ),
  }));

  const captureReferences = async (pages: ReferenceBrowser) => {
    await Promise.all(
      searches.map(async ({ gallery, hits }) => {
        // Mix the top matches so repeating a brief can surface different sites.
        const candidates = (await hits)
          .map((entry) => ({ entry, order: random() }))
          .sort((a, b) => a.order - b.order);
        const work = async () => {
          while (candidates.length && !budget.aborted) {
            const { entry } = candidates.shift()!;
            try {
              const featured = featuredSite(
                gallery,
                await pages.links(entry.url),
              );
              if (!featured || budget.aborted) continue;

              const host = domain(featured);
              if (capturing.has(host) || references.has(host)) continue;
              capturing.add(host);
              try {
                const shot = await pages.capture(featured);
                const canonical = shot && publicUrl(shot.url);
                if (!shot?.bytes.length || !canonical || budget.aborted)
                  continue;
                const capturedHost = domain(canonical);
                if (
                  references.has(capturedHost) ||
                  GALLERIES.some((item) => item.domain === capturedHost)
                )
                  continue;

                references.set(capturedHost, {
                  url: canonical.href,
                  galleryUrl: entry.url.href,
                  title: entry.title || capturedHost,
                  bytes: shot.bytes,
                });
                if (references.size === MAX_REFERENCES) deadline.abort();
              } finally {
                capturing.delete(host);
              }
            } catch {
              // Keep looking when a gallery entry or featured site is unavailable.
            }
          }
        };
        await Promise.all([work(), work()]);
      }),
    );
  };

  let listener: ReturnType<typeof addAbortListener> | undefined;
  const stopped = new Promise<void>((resolve) => {
    listener = addAbortListener(budget, () => resolve());
  });
  try {
    const browsing = Promise.resolve()
      .then(() => openBrowser(budget, captureReferences))
      .catch(() => undefined);
    await Promise.race([browsing, stopped]);
    signal.throwIfAborted();
    return [...references.values()];
  } finally {
    listener?.[Symbol.dispose]();
    clearTimeout(timer);
    deadline.abort();
  }
}
