import assert from "node:assert/strict";
import test from "node:test";

import { routeFileFor } from "../lib/runtime/site-routes.ts";
import { reviewRoute } from "../ai/tools/finish-build.ts";

const none = {
  designedThisRun: false,
  wroteHomepage: false,
  previewUrl: null,
  pagePath: null,
};

test("review the homepage only when this design run wrote it", () => {
  const capture = { ...none, previewUrl: "/gallery", designedThisRun: true };
  assert.equal(reviewRoute({ ...capture, wroteHomepage: true }), "/");
  assert.equal(reviewRoute(capture), "/gallery");
  assert.equal(
    reviewRoute({ ...capture, wroteHomepage: true, designedThisRun: false }),
    "/gallery",
  );
});

test("without a capture, review an edited static page or fall back to the homepage", () => {
  assert.equal(
    reviewRoute({ ...none, pagePath: "app/(marketing)/pricing/page.tsx" }),
    "/pricing",
  );
  assert.equal(reviewRoute({ ...none, pagePath: "app/[slug]/page.tsx" }), "/");
  assert.equal(reviewRoute(none), "/");
});

test("site sweeps attribute URLs to the most specific page regardless of file order", () => {
  const fallback = "app/[[...path]]/page.tsx";
  const shop = "app/(main)/shop/[...path]/page.tsx";
  const item = "app/(main)/shop/[slug]/page.jsx";
  const sale = "app/shop/sale/page.tsx";
  const pages = [fallback, shop, item, sale];
  assert.equal(routeFileFor("/", pages), fallback);
  assert.equal(routeFileFor("/shop", pages), fallback);
  assert.equal(routeFileFor("/shop/sale/?page=2", pages), sale);
  assert.equal(routeFileFor("/shop/boots", pages), item);
  assert.equal(routeFileFor("/shop/boots/black", pages), shop);
});
