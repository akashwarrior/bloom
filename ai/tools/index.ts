import type { BuildSession } from "@/ai/build-session";
import { storeGeneratedImageAsset } from "@/ai/generated-assets.server";
import type { RequestTraceLogger } from "@/ai/trace-logger.server";
import type { UIChunk } from "@/ai/ui-stream";

import { applyChanges } from "./apply-changes";
import { designSite } from "./design-site";
import { finishBuild } from "./finish-build";
import { generateAsset } from "./generate-asset";
import { listFiles } from "./list-files";
import { readFiles } from "./read-project-files";
import { requestUserInput, type UserInputResponse } from "./request-user-input";
import { runCommand } from "./run-command";
import { searchCode } from "./search-code";
import { searchReferences } from "./search-references";
import type { UITools } from "./tool";
import { uiDocs } from "./ui-docs";
import { webScrape } from "./web-scrape";
import { webSearch } from "./web-search";

export interface ToolParams {
  write: (chunk: UIChunk) => void;
  projectId: string;
  signal: AbortSignal;
  logger: RequestTraceLogger;
  session: BuildSession;
}

/** Stores an image a tool made so the model reads it by reference, like any other attachment. */
export type StoreImage = (
  bytes: Uint8Array,
  filename: string,
  mediaType: "image/png" | "image/webp",
) => Promise<{ assetId: string; url: string }>;

export function tools(ctx: ToolParams) {
  const storeImage: StoreImage = async (bytes, filename, mediaType) => {
    const asset = await storeGeneratedImageAsset({
      projectId: ctx.projectId,
      filename,
      mediaType,
      bytes,
    });
    return { assetId: asset.id, url: asset.url };
  };
  return {
    generateAsset: generateAsset(ctx),
    listFiles: listFiles(ctx),
    searchCode: searchCode(ctx),
    readFiles: readFiles(ctx),
    uiDocs: uiDocs(ctx),
    requestUserInput,
    webSearch,
    applyChanges: applyChanges(ctx),
    runCommand: runCommand(ctx),
    webScrape: webScrape(ctx),
    designSite: designSite(ctx),
    finishBuild: finishBuild(ctx),
    searchReferences: searchReferences({
      signal: ctx.signal,
      storeImage,
      onReferences: (sources) => {
        ctx.session.liveReferences = sources;
      },
      onViewed: (urls) =>
        ctx.logger.write("design_agent.viewed", {
          detail: `references ${urls.join(", ")}`,
        }),
    }),
  };
}

type AgentTools = ReturnType<typeof tools>;

/** The tools as the chat's messages type them. The client answers requestUserInput. */
export type ToolSet = Omit<UITools<AgentTools>, "requestUserInput"> & {
  requestUserInput: {
    input: UITools<AgentTools>["requestUserInput"]["input"];
    output: UserInputResponse;
  };
};
