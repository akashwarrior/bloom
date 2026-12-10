import assert from "node:assert/strict";
import test from "node:test";

import { reviewRoute } from "../ai/tools/finish-build.ts";

const none = {
  designedThisRun: false,
  wroteHomepage: false,
  previewUrl: null,
  pagePath: null,
};

test("a design made in this run is reviewed on the homepage it wrote, not the last subpage captured", () => {
  assert.equal(
    reviewRoute({
      ...none,
      designedThisRun: true,
      wroteHomepage: true,
      previewUrl: "/gallery",
      pagePath: "app/gallery/page.tsx",
    }),
    "/",
  );
});

test("a design run that did not write the homepage keeps the last captured route", () => {
  assert.equal(
    reviewRoute({ ...none, designedThisRun: true, previewUrl: "/launch" }),
    "/launch",
  );
});

test("an edit without a design uses the last captured route", () => {
  assert.equal(
    reviewRoute({ ...none, wroteHomepage: true, previewUrl: "/pricing" }),
    "/pricing",
  );
});

test("without a capture the route is the last page edited", () => {
  assert.equal(
    reviewRoute({ ...none, pagePath: "app/(marketing)/pricing/page.tsx" }),
    "/pricing",
  );
  assert.equal(reviewRoute(none), "/");
});
