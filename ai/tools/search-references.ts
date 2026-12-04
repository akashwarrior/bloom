import { z } from "zod";

import type { FilePart, TextPart } from "../model/messages.ts";
import type { StoreImage } from "./index.ts";
import { tool } from "./tool.ts";
import {
  findLiveReferences,
  type LiveReferenceSource,
} from "../design/live-references.ts";

/** One gallery search per run. The screenshots are stored, so the model reads them as attachments. */
export function searchReferences({
  signal,
  storeImage,
  onViewed,
  onReferences,
  search = findLiveReferences,
}: {
  signal: AbortSignal;
  storeImage: StoreImage;
  onViewed?: (urls: string[]) => void | Promise<void>;
  onReferences?: (sources: LiveReferenceSource[]) => void;
  search?: typeof findLiveReferences;
}) {
  let searched = false;
  return tool({
    description:
      "Search Siteinspire, Httpster and Lapa Ninja once for up to three screenshots of the actual featured websites. Use a short query describing the type of site and a visual quality. Leave out client names and private details. If the search returns no images, design from the brief and artwork.",
    inputSchema: z.strictObject({ query: z.string().trim().min(3).max(140) }),
    execute: async ({ query }) => {
      if (searched) {
        return {
          note: "The gallery lookup has already run. Design with the references and materials you have.",
          references: [],
        };
      }
      searched = true;
      const found = await search(query, signal);
      onReferences?.(
        found.map(({ url, galleryUrl, title }) => ({ url, galleryUrl, title })),
      );
      await onViewed?.(found.map(({ url }) => url));
      if (!found.length) {
        return {
          note: "No featured-site screenshots were available. Continue with the brief and supplied artwork.",
          references: [],
        };
      }
      const references = await Promise.all(
        found.map(async ({ title, url, galleryUrl, bytes }, index) => ({
          title,
          url,
          galleryUrl,
          screenshot: await storeImage(
            bytes,
            `reference-${index + 1}.webp`,
            "image/webp",
          ),
        })),
      );
      return { note: null, references };
    },
    toModelOutput: ({ output }) => {
      if (!output.references.length)
        return { type: "text", value: output.note ?? "" };
      const value: Array<TextPart | FilePart> = output.references.flatMap(
        ({ title, url, galleryUrl, screenshot }) => [
          {
            type: "text" as const,
            text: `${title}\nFeatured site: ${url}\nGallery entry: ${galleryUrl}`,
          },
          {
            type: "file" as const,
            mediaType: "image/webp",
            assetId: screenshot.assetId,
          },
        ],
      );
      return { type: "content", value };
    },
  });
}
