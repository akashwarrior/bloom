import assert from "node:assert/strict";
import test from "node:test";

import { unusedClientArtwork } from "../ai/client-artwork.ts";

const logo = { name: "logo.png", localPath: "/bloom-generated-assets/abc.png" };
const file = (path: string, content: string) => ({ path, content });

test("an original shown by a source file is used", () => {
  assert.deepEqual(
    unusedClientArtwork(
      [logo],
      [file("components/header.tsx", `<img src="${logo.localPath}" alt="" />`)],
    ),
    [],
  );
  assert.deepEqual(
    unusedClientArtwork(
      [logo],
      [
        file(
          "app/globals.css",
          `.mark { background: url(${logo.localPath}); }`,
        ),
      ],
    ),
    [],
  );
});

test("Bloom's own state and DESIGN.md do not count as showing it", () => {
  assert.deepEqual(
    unusedClientArtwork(
      [logo],
      [
        file("app/page.tsx", "export default function Page() { return null; }"),
        file(".bloom/design.json", logo.localPath),
        file("DESIGN.md", logo.localPath),
      ],
    ),
    [logo],
  );
});
