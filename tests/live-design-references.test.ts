import assert from "node:assert/strict";
import test from "node:test";

import { searchReferences } from "../ai/tools/search-references.ts";
import { findLiveReferences } from "../ai/design/live-references.ts";
import type { ReferenceBrowser } from "../lib/runtime/web-scrape.server.ts";

const shot = new Uint8Array([82, 73, 70, 70, 4, 0, 0, 0, 87, 69, 66, 80]);
const entry = (host: string, path: string) => ({
  url: `https://${host}/${path}`,
  title: path,
});
const siteinspire = (slug: string) =>
  entry("www.siteinspire.com", `website/${slug}`);
const httpster = (slug: string) => entry("httpster.net", `website/${slug}/`);
const lapa = (slug: string) => entry("www.lapa.ninja", `post/${slug}/`);
const signal = () => new AbortController().signal;

test("searches all three galleries, removes overlapping featured domains and works through failures", async () => {
  const calls: { query: string; includeDomains: string[] }[] = [];
  const captures: string[] = [];
  const concurrent: number[] = [];
  const fetchSearch: typeof fetch = async (_url, options) => {
    const body = JSON.parse(String(options?.body));
    calls.push(body);
    await Promise.resolve();
    concurrent.push(calls.length);
    const [scope] = body.includeDomains;
    if (scope.includes("siteinspire"))
      return Response.json({
        results: [
          siteinspire("shared"),
          siteinspire("blocked"),
          siteinspire("a"),
          siteinspire("b"),
        ],
      });
    if (scope.includes("httpster"))
      return Response.json({
        results: [
          httpster("shared"),
          httpster("wrong"),
          httpster("unavailable"),
        ],
      });
    return Response.json({}, { status: 503 });
  };
  const browser: ReferenceBrowser = {
    links: async (url) => {
      const slug = url.pathname.split("/")[2];
      if (slug === "unavailable") throw new Error("gallery entry unavailable");
      const hostname = `${url.hostname === "httpster.net" ? "www." : ""}${slug}.design`;
      return [
        {
          url: "https://unrelated.design/",
          label: "Advertise",
          inHeading: false,
        },
        {
          url: `https://${hostname}/`,
          label: slug === "wrong" ? "Credits" : hostname,
          inHeading: url.hostname !== "httpster.net",
        },
      ];
    },
    capture: async (url) => {
      const host = url.hostname.replace(/^www\./, "");
      captures.push(host);
      if (host === "blocked.design") return null;
      return { url: `https://${host}/`, bytes: shot };
    },
  };
  const found = await findLiveReferences(
    "typographic music festival",
    signal(),
    {
      apiKey: "test",
      fetchSearch,
      random: () => 0.5,
      openBrowser: (_, run) => run(browser),
    },
  );
  assert.deepEqual(concurrent, [3, 3, 3]);
  assert.deepEqual(calls.flatMap((call) => call.includeDomains).sort(), [
    "httpster.net/website",
    "www.lapa.ninja/post",
    "www.siteinspire.com/website",
  ]);
  assert.ok(
    calls.every(
      ({ query, includeDomains }) =>
        query === "typographic music festival" && includeDomains.length === 1,
    ),
  );
  assert.deepEqual(found.map(({ url }) => url).sort(), [
    "https://a.design/",
    "https://b.design/",
    "https://shared.design/",
  ]);
  assert.equal(captures.filter((host) => host === "shared.design").length, 1);
  assert.ok(captures.includes("blocked.design"));
  assert.ok(
    found.every(
      ({ bytes, galleryUrl }) =>
        bytes === shot &&
        /^https:\/\/(?:www.siteinspire.com|httpster.net)\//.test(galleryUrl),
    ),
  );
});

test("repeated queries can use different relevant results", async () => {
  const fetchSearch: typeof fetch = async (_url, options) => {
    const [scope] = JSON.parse(String(options?.body)).includeDomains;
    return Response.json({
      results: scope.includes("lapa.ninja")
        ? ["a", "b", "c", "d", "e", "f"].map(lapa)
        : [],
    });
  };
  const browser: ReferenceBrowser = {
    links: async (url) => [
      {
        url: `https://${url.pathname.split("/")[2]}.design/`,
        label: "Visit Website",
        inHeading: false,
      },
    ],
    capture: async (url) => ({ url: url.href, bytes: shot }),
  };
  const search = async (increment: number) => {
    let index = 0;
    return findLiveReferences("editorial studio", signal(), {
      apiKey: "test",
      fetchSearch,
      random: () => 0.5 + index++ * increment,
      openBrowser: (_, run) => run(browser),
    });
  };
  const forward = await search(0.05);
  const reverse = await search(-0.05);
  assert.deepEqual(forward.map(({ url }) => url).sort(), [
    "https://a.design/",
    "https://b.design/",
    "https://c.design/",
  ]);
  assert.deepEqual(reverse.map(({ url }) => url).sort(), [
    "https://d.design/",
    "https://e.design/",
    "https://f.design/",
  ]);
});

test("the 25 second lookup returns screenshots already captured when a gallery hangs", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const screenshot = Promise.withResolvers<void>();
  const fetchSearch: typeof fetch = async (_url, options) => {
    const [scope] = JSON.parse(String(options?.body)).includeDomains;
    if (scope.includes("httpster")) return new Promise(() => {});
    return Response.json({
      results: scope.includes("lapa.ninja") ? [lapa("working")] : [],
    });
  };
  const search = findLiveReferences("studio site", signal(), {
    apiKey: "test",
    fetchSearch,
    openBrowser: (_, run) =>
      run({
        links: async () => [
          {
            url: "https://working.design/",
            label: "Visit Website",
            inHeading: false,
          },
        ],
        capture: async (url) => {
          screenshot.resolve();
          return { url: url.href, bytes: shot };
        },
      }),
  });
  await screenshot.promise;
  await Promise.resolve();
  t.mock.timers.tick(25_000);
  assert.deepEqual(
    (await search).map(({ url }) => url),
    ["https://working.design/"],
  );
});

test("the builder reads the screenshots as stored images with their source links, and no results are handled", async () => {
  const source = {
    url: "https://working.design/",
    galleryUrl: lapa("working").url,
    title: "Studio",
  };
  const recorded: unknown[] = [];
  const stored: Uint8Array[] = [];
  const storeImage = async (bytes: Uint8Array) => {
    stored.push(bytes);
    return {
      assetId: `shot-${stored.length}`,
      url: `/api/assets/shot-${stored.length}`,
    };
  };
  const context = { toolCallId: "ref", messages: [], signal: signal() };
  const tool = searchReferences({
    signal: signal(),
    storeImage,
    search: async () => [{ ...source, bytes: shot }],
    onReferences: (sources) => recorded.push(...sources),
  });
  const input = { query: "studio site" };
  const output = await tool.execute!(input, context);
  assert.deepEqual(output.references, [
    { ...source, screenshot: { assetId: "shot-1", url: "/api/assets/shot-1" } },
  ]);
  assert.deepEqual(stored, [shot]);
  assert.deepEqual(
    await tool.toModelOutput!({ toolCallId: "ref", input, output }),
    {
      type: "content",
      value: [
        {
          type: "text",
          text: `Studio\nFeatured site: ${source.url}\nGallery entry: ${source.galleryUrl}`,
        },
        { type: "file", mediaType: "image/webp", assetId: "shot-1" },
      ],
    },
  );
  assert.deepEqual(recorded, [source]);

  const empty = searchReferences({
    signal: signal(),
    storeImage,
    search: (query, abort) =>
      findLiveReferences(query, abort, {
        apiKey: "test",
        fetchSearch: async () => Response.json({ results: [] }),
        openBrowser: (_, run) =>
          run({ links: async () => [], capture: async () => null }),
      }),
  });
  const none = await empty.execute!(input, context);
  assert.deepEqual(
    await empty.toModelOutput!({ toolCallId: "ref", input, output: none }),
    {
      type: "text",
      value:
        "No featured-site screenshots were available. Continue with the brief and supplied artwork.",
    },
  );
});
