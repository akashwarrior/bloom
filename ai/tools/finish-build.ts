import { z } from "zod";

import { unusedClientArtwork } from "@/ai/client-artwork";
import { nearestImage, type ImageCandidate } from "@/ai/image-references";
import type { ToolParams } from "@/ai/tools";
import { toolFailure, toolOutputSchema } from "@/ai/tools/schemas";
import { capturePreview, replayInteraction } from "@/ai/tools/web-scrape";
import { projectImageIndex } from "@/ai/generated-assets.server";
import { routeOfFile } from "@/lib/runtime/site-routes";
import {
  sweepProjectSite,
  type SiteSweep,
} from "@/lib/runtime/web-scrape.server";
import {
  captureProjectSourceSnapshot,
  validateProjectTypes,
} from "@/lib/runtime/runtime-service.server";
import type { RuntimeFile } from "@/lib/runtime/protocol";
import { tool } from "./tool";

/** The route finishBuild captures: the homepage when this run made a design and wrote it, otherwise the last captured or edited route. */
export function reviewRoute({
  designedThisRun,
  wroteHomepage,
  previewUrl,
  pagePath,
}: {
  designedThisRun: boolean;
  wroteHomepage: boolean;
  previewUrl: string | null;
  pagePath: string | null;
}) {
  if (designedThisRun && wroteHomepage) return "/";
  return previewUrl ?? (pagePath ? routeOfFile(pagePath) : "/");
}

async function siteSweepLines(
  sweep: SiteSweep,
  reviewRoutePath: string,
  loadIndex: () => Promise<ImageCandidate[]>,
) {
  const covered = reviewRoutePath.split(/[?#]/)[0] || "/";
  const issues: string[] = [];
  let index: ImageCandidate[] | null = null;
  const also = (paths: string[], wrap: (path: string) => string) =>
    paths.length > 1 ? ` (and ${paths.slice(1, 4).map(wrap).join(", ")})` : "";
  const grouped = <T extends { path: string; routeFile: string | null }>(
    pages: T[],
    key: (page: T) => string,
  ) => {
    const groups = new Map<string, T[]>();
    for (const page of pages) {
      const id = `${page.routeFile ?? page.path}\n${key(page)}`;
      groups.set(id, [...(groups.get(id) ?? []), page]);
    }
    return [...groups.values()];
  };

  for (const group of grouped(
    sweep.pages.filter((page) => page.diagnostics.length > 0),
    (page) => page.diagnostics.join("|"),
  )) {
    const paths = group.map((page) => page.path);
    const messages = group[0]!.diagnostics
      .slice(0, 3)
      .map((message) => message.slice(0, 300));
    messages[messages.length - 1] = messages[messages.length - 1]!.replace(
      /\.+$/,
      "",
    );
    issues.push(
      `\`${paths[0]}\`${also(paths, (path) => `\`${path}\``)} logs errors in the browser: ${messages.join(" | ")}. Fix their cause.`,
    );
  }
  for (const page of sweep.pages) {
    if (page.status >= 400 || page.status === 0) continue;
    if (page.path !== covered && page.brokenImages.length > 0) {
      index ??= await loadIndex().catch(() => []);
      const suggestions = page.brokenImages.flatMap((bad) => {
        const match = nearestImage(bad, index!);
        return match?.localPath
          ? [`\`${bad}\` → ${match.name} at \`${match.localPath}\``]
          : [];
      });
      issues.push(
        `${page.path} shows images the browser could not load: ${page.brokenImages.join(", ")}.${suggestions.length > 0 ? ` ${suggestions.join(" ")}` : ""}`,
      );
    }
    if (page.path !== covered && page.overflowPx > 1) {
      issues.push(
        `\`${page.path}\` extends ${page.overflowPx}px beyond the page width. Fix the widths of the overflowing regions and keep any intentional horizontal scrolling inside its own container.`,
      );
    }
  }
  for (const group of grouped(
    sweep.pages.filter(
      (page) =>
        page.status > 0 && page.status < 400 && page.sourceNames.length > 0,
    ),
    (page) => page.sourceNames[0]!.file,
  )) {
    const paths = group.map((page) => page.path);
    issues.push(
      `${paths[0]}${also(paths, (path) => path)} shows visitors the name of a source file: "${group[0]!.sourceNames[0]!.excerpt}". Visitors cannot use it; remove that text. Notes for the people who edit the site belong in docs/.`,
    );
  }
  for (const link of sweep.brokenLinks) {
    if (link.from) {
      issues.push(
        `\`${link.from}\` links to \`${link.href}\`, which returns HTTP ${link.status}. Build that page or link to one that exists.`,
      );
    } else {
      const file = sweep.pages.find(
        (page) => page.path === link.href,
      )?.routeFile;
      issues.push(
        `\`${link.href}\` returns HTTP ${link.status}. Fix ${file ?? "its page"}.`,
      );
    }
  }
  const notes = sweep.unreachedRoutes
    .slice(0, 5)
    .map((file) => `Nothing on the site links to ${file}`);
  if (issues.length === 0) {
    notes.unshift(
      `Opened ${sweep.pages.length} pages of the site: no browser errors, missing pages or broken images${sweep.skipped > 0 ? `; ${sweep.skipped} more pages of the same routes were not opened` : ""}`,
    );
  }
  return { issues, notes };
}

const outputSchema = toolOutputSchema(
  z.strictObject({
    status: z.enum(["passed", "failed"]),
    attempt: z.number().int().positive(),
    blocking: z.array(z.string()).max(20),
    verified: z.array(z.string()).max(20),
    /** What to do after this failed check, counted across the run. */
    next: z.string().optional(),
  }),
);

type FinishContext = Pick<
  ToolParams,
  "projectId" | "signal" | "session" | "logger"
>;
type Verification = { blocking: string[]; verified: string[] };
const APP_PAGE_FILE = /^app\/(?:.*\/)?page\.[jt]sx?$/;

function checkRoutes(
  session: FinishContext["session"],
  routeFiles: string[],
  { blocking, verified }: Verification,
) {
  const pagePath = session.lastPagePath;
  if (pagePath) {
    if (routeFiles.includes(pagePath))
      verified.push(`Page route exists at ${pagePath}`);
    else
      blocking.push(
        `The page edited in this run, ${pagePath}, does not exist.`,
      );
  } else if (routeFiles.length) {
    verified.push("A page route exists in app/");
  } else {
    blocking.push("No app route page exists. Build the page before finishing.");
  }
}

async function checkLinkedPages(
  { projectId, signal, session, logger }: FinishContext,
  route: string,
  routeFiles: string[],
  snapshot: RuntimeFile[],
  { blocking, verified }: Verification,
) {
  try {
    let sweep = session.currentSiteSweep;
    if (!sweep) {
      const authoredFiles = snapshot
        .map(({ path }) => path)
        .filter((path) => /^(?:app|components|lib|docs)\//.test(path));
      sweep = await logger.measurePhase(
        "finishBuild.site_sweep",
        () =>
          sweepProjectSite({ projectId, signal, routeFiles, authoredFiles }),
        (found) => ({
          pages: found.pages.length,
          issues:
            found.pages.filter(
              (page) =>
                page.diagnostics.length ||
                page.brokenImages.length ||
                page.sourceNames.length,
            ).length + found.brokenLinks.length,
        }),
      );
      session.recordSiteSweep(sweep);
    }
    const { issues, notes } = await siteSweepLines(sweep, route, () =>
      projectImageIndex(projectId),
    );
    if (session.designedThisRun) blocking.push(...issues);
    else verified.push(...issues.map((issue) => `Site check note: ${issue}`));
    verified.push(...notes);
  } catch (error) {
    signal.throwIfAborted();
    await logger.write("finish_build.site_sweep_failed", { error });
    verified.push("The site-wide page check was unavailable");
  }
}

async function checkPreviews(
  { projectId, signal, session, logger }: FinishContext,
  route: string,
  { blocking, verified }: Verification,
) {
  for (const viewport of ["desktop", "mobile"] as const) {
    if (!session.previewIsCurrent(viewport, route)) {
      await logger
        .measurePhase(`finishBuild.capture_${viewport}`, () =>
          capturePreview({ projectId, signal, session }, route, viewport),
        )
        .catch(async (error) => {
          signal.throwIfAborted();
          await logger.write("finish_build.capture_failed", { error });
        });
    }
    if (!session.previewIsCurrent(viewport, route)) {
      blocking.push(
        `The ${viewport} preview of ${route} could not be captured. Open it with webScrape viewport "${viewport}" and fix its diagnostics.`,
      );
      continue;
    }

    verified.push(
      `${viewport} preview was captured after the final source write`,
    );
    const { brokenImages, horizontalOverflowPx = 0 } =
      session.previewProblems[viewport];
    if (brokenImages?.length) {
      blocking.push(
        `${viewport} preview of ${route} could not load these images: ${brokenImages.join(", ")}. Use the installed localPath for Bloom artwork.`,
      );
    }
    if (horizontalOverflowPx > 1) {
      blocking.push(
        `${viewport} preview of ${route} extends ${horizontalOverflowPx}px beyond the page width. Fix the overflowing regions and keep intentional scrolling inside its container.`,
      );
    }
  }

  if (!session.interaction || blocking.length) return;

  let detail = "";
  if (!session.interactionIsCurrent) {
    await logger
      .measurePhase("finishBuild.interaction_replay", () =>
        replayInteraction({ projectId, signal, session }),
      )
      .catch((error) => {
        signal.throwIfAborted();
        detail = ` (${(error instanceof Error ? error.message : String(error)).slice(0, 300)})`;
      });
  }
  if (session.interactionIsCurrent) {
    verified.push("The recorded interaction steps ran on the final source");
  } else {
    blocking.push(
      `The recorded interaction could not be replayed${detail}. Fix the issue and verify the interaction again with webScrape actions.`,
    );
  }
}

export const finishBuild = (context: FinishContext) => {
  const { projectId, signal, session, logger } = context;
  let attempts = 0;

  return tool({
    description:
      "Verify the build after the final edit. Checks TypeScript, site routes, browser diagnostics, broken images, overflow and client artwork, captures desktop and mobile, and replays any recorded interaction. Fix reported blockers and call finishBuild again.",
    inputSchema: z.strictObject({}),
    outputSchema,
    execute: async () => {
      const attempt = ++attempts;
      const blocking: string[] = [];
      const verified: string[] = [];
      const checks = { blocking, verified };
      const fail = (issues: string[]) => {
        session.recordVerificationFailure(issues.join("\n"));
        return {
          status: "failed" as const,
          attempt,
          blocking: issues.slice(0, 20),
          verified: verified.slice(0, 20),
          next: "Fix everything listed in one batch, then call finishBuild again.",
        };
      };

      try {
        const [types, snapshot] = await Promise.all([
          session.typecheckIsCurrent
            ? null
            : logger.measurePhase("finishBuild.typecheck", () =>
                validateProjectTypes(projectId, signal),
              ),
          captureProjectSourceSnapshot(projectId, signal),
        ]);
        signal.throwIfAborted();
        const typesPassed =
          types === null || types.validation.status === "passed";
        if (types && !typesPassed) {
          const detail = types.tscError
            ? `\n${types.tscError.slice(0, 1_500)}`
            : "";
          blocking.push(
            `TypeScript verification did not pass (${types.validation.status}).${detail}`,
          );
        } else {
          verified.push("TypeScript check passed");
          if (types) session.recordTypecheckPassed();
        }

        const routeFiles = snapshot.flatMap(({ path }) =>
          APP_PAGE_FILE.test(path) ? [path] : [],
        );
        checkRoutes(session, routeFiles, checks);
        const route = reviewRoute({
          designedThisRun: session.designedThisRun,
          wroteHomepage:
            session.editedPaths.has("app/page.tsx") &&
            routeFiles.includes("app/page.tsx"),
          previewUrl: session.previewUrl,
          pagePath: session.lastPagePath,
        });
        if (session.hasEdits && typesPassed) {
          await checkLinkedPages(context, route, routeFiles, snapshot, checks);
        }

        const sweep = session.currentSiteSweep;
        const loadedImages = sweep ? new Set(sweep.loadedImages) : null;
        const unusedArtwork = loadedImages
          ? session.placedArtwork.filter(
              ({ localPath }) => !loadedImages.has(localPath),
            )
          : unusedClientArtwork(session.placedArtwork, snapshot);
        for (const { name, localPath } of unusedArtwork) {
          blocking.push(
            `Display the client's ${name} directly from ${localPath} where the direction places it. Use the supplied file in the header and footer for logos. Crop a detail from its reference_url with generateAsset if needed.`,
          );
        }
        if (session.placedArtwork.length && !unusedArtwork.length) {
          verified.push("The client's supplied artwork is used on the site");
        }

        if (!blocking.length && session.hasEdits)
          await checkPreviews(context, route, checks);
        if (blocking.length) return fail(blocking);

        session.recordVerification();
        return {
          status: "passed" as const,
          attempt,
          blocking,
          verified: verified.slice(0, 20),
        };
      } catch (error) {
        signal.throwIfAborted();
        const failure = toolFailure(
          "FINISH_BUILD_FAILED",
          error,
          "Retry finishBuild once. If it still fails, report what could not be verified.",
        );
        session.recordVerificationFailure(failure.error.message);
        return failure;
      }
    },
  });
};
