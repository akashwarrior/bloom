import type { Page } from "puppeteer-core";

type FullPageBoundsInput = {
  /** Height measured after scrolling back to the top. */
  measuredPageHeight: number;
  /** Height observed after the full scroll pass, when known. */
  minimumPageHeight?: number;
  viewportHeight: number;
  maxViewports: number;
};

/**
 * Resolves the page height used for a full-page capture. Scrolling back to the
 * top can collapse lazy content, so a shorter top measurement must not replace
 * the taller height observed at the end of the scroll pass.
 */
export function resolveFullPageBounds({
  measuredPageHeight,
  minimumPageHeight = 0,
  viewportHeight,
  maxViewports,
}: FullPageBoundsInput) {
  const pageHeight = Math.max(measuredPageHeight, minimumPageHeight);
  return {
    pageHeight,
    height: Math.min(pageHeight, viewportHeight * maxViewports),
  };
}

const MAX_SCROLL_POSITIONS = 20;
const IMAGE_QUALITY = 85;
const MAX_FULL_PAGE_VIEWPORTS = 12;
const MAX_FONTS = 10;
const MAX_COLORS = 24;
const SCROLL_STEP_RATIO = 0.9;

export type Screenshot = {
  name: string;
  mimeType: "image/webp";
  bytes: Uint8Array;
};

type PendingScreenshot = { bytes: Uint8Array; scrollY: number };

export type CapturedDesign = {
  fonts: string[];
  colors: string[];
};

/** Jumps every animation that ends to its end, so a capture shows the settled page instead of a frame mid-entrance. */
async function finishAnimations(page: Page) {
  await page
    .evaluate(async () => {
      for (const animation of document.getAnimations()) {
        const end = animation.effect?.getComputedTiming().endTime;
        if (typeof end !== "number" || !Number.isFinite(end)) continue;
        try {
          animation.finish();
        } catch {}
      }
      await new Promise<void>((resolve) =>
        requestAnimationFrame(() => resolve()),
      );
    })
    .catch(() => undefined);
}

export async function waitForViewportReady(page: Page, maxWaitMs = 4_000) {
  const deadline = Date.now() + maxWaitMs;

  // 1. Trigger scroll/IntersectionObserver/lazy-render behavior.
  await page.evaluate(async () => {
    window.dispatchEvent(new Event("scroll"));

    // Let browser run layout + intersection observers + rendering.
    await new Promise<void>((resolve) =>
      requestAnimationFrame(() => requestAnimationFrame(() => resolve())),
    );
  });
  await finishAnimations(page);

  // 2. Wait for currently visible DOM-backed visual assets, but never let an
  // unresolved media event consume Puppeteer's much longer protocol timeout.
  const assetWaitMs = Math.max(0, deadline - Date.now());
  if (assetWaitMs > 0) {
    // Keep this inline: page.evaluate serializes the function source, and bundler
    // or coverage transforms can inject references that do not exist in the page.
    await page.evaluate(async (timeoutMs) => {
      const visible = (element: Element) => {
        const rect = element.getBoundingClientRect();

        return (
          rect.width > 0 &&
          rect.height > 0 &&
          rect.bottom > 0 &&
          rect.right > 0 &&
          rect.top < innerHeight &&
          rect.left < innerWidth
        );
      };
      const waits: Promise<unknown>[] = [];
      const assetWait = new AbortController();
      const cssImages = new Set<string>();

      for (const element of [...document.querySelectorAll("*")].filter(
        visible,
      )) {
        if (element instanceof HTMLImageElement) {
          element.loading = "eager";
          element.fetchPriority = "high";
          waits.push(element.decode());
        }

        if (element instanceof HTMLVideoElement) {
          element.preload = "auto";

          if (element.readyState < HTMLMediaElement.HAVE_CURRENT_DATA) {
            waits.push(
              new Promise<void>((resolve) => {
                const options = { once: true, signal: assetWait.signal };
                element.addEventListener(
                  "loadeddata",
                  () => resolve(),
                  options,
                );
                element.addEventListener("error", () => resolve(), options);
                element.load();
              }),
            );
          }
        }

        const style = getComputedStyle(element);
        for (const value of [
          style.backgroundImage,
          style.maskImage,
          style.getPropertyValue("-webkit-mask-image"),
        ]) {
          for (const match of value.matchAll(
            /url\(\s*["']?(.*?)["']?\s*\)/gi,
          )) {
            const src = match[1]?.trim();
            if (!src || src.startsWith("#") || cssImages.has(src)) continue;

            cssImages.add(src);
            waits.push(
              new Promise<void>((resolve) => {
                const image = new Image();
                image.onload = () => {
                  image
                    .decode()
                    .catch(() => undefined)
                    .finally(resolve);
                };
                image.onerror = () => resolve();
                image.src = new URL(src, document.baseURI).href;
              }),
            );
          }
        }
      }

      waits.push(document.fonts.ready);
      let timeout: ReturnType<typeof setTimeout> | undefined;

      try {
        await Promise.race([
          Promise.allSettled(waits),
          new Promise<void>((resolve) => {
            timeout = setTimeout(resolve, timeoutMs);
          }),
        ]);
      } finally {
        if (timeout) clearTimeout(timeout);
        assetWait.abort();
      }
    }, assetWaitMs);
  }

  // 3. Catch fetches initiated by the lazy-loaded content.
  const remaining = Math.max(0, deadline - Date.now());

  if (remaining > 0) {
    await page
      .waitForNetworkIdle({
        idleTime: 250,
        timeout: remaining,
      })
      .catch(() => undefined);
  }

  // 4. Give canvas/WebGL/JS rendering several actual frames.
  await page.evaluate(
    () =>
      new Promise<void>((resolve) => {
        let frames = 4;

        const frame = () => {
          if (--frames <= 0) resolve();
          else requestAnimationFrame(frame);
        };

        requestAnimationFrame(frame);
      }),
  );
}

export function captureViewportScreenshot(page: Page) {
  return page.screenshot({
    type: "webp",
    quality: IMAGE_QUALITY,
    fullPage: false,
    encoding: "binary",
  });
}

export async function captureFullPage(
  page: Page,
  minimumPageHeight = 0,
): Promise<Screenshot> {
  await page.evaluate(() => window.scrollTo({ top: 0, behavior: "instant" }));
  await settleScrolledPage(page);
  await finishAnimations(page);
  const {
    width,
    pageHeight: measuredPageHeight,
    viewportHeight,
  } = await page.evaluate(() => {
    const root = document.scrollingElement ?? document.documentElement;
    return {
      width: document.documentElement.clientWidth || window.innerWidth,
      pageHeight: Math.max(root.scrollHeight, window.innerHeight),
      viewportHeight: window.innerHeight,
    };
  });
  // Scrolling back to the top can collapse lazy content, so the top measurement
  // can be shorter than the height observed after the full scroll pass.
  const { height } = resolveFullPageBounds({
    measuredPageHeight,
    minimumPageHeight,
    viewportHeight,
    maxViewports: MAX_FULL_PAGE_VIEWPORTS,
  });

  const bytes = await page.screenshot({
    type: "webp",
    quality: IMAGE_QUALITY,
    encoding: "binary",
    captureBeyondViewport: true,
    clip: { x: 0, y: 0, width, height },
  });

  return {
    name: "Full page",
    mimeType: "image/webp",
    bytes,
  };
}

function finalizeScreenshots(
  captures: PendingScreenshot[],
  pageHeight: number,
  viewportHeight: number,
) {
  const bottom = Math.max(0, pageHeight - viewportHeight);

  return captures.map((screenshot): Screenshot => {
    const scrollPercentage =
      bottom === 0
        ? 0
        : Math.min(100, Math.round((screenshot.scrollY / bottom) * 100));
    const name =
      bottom === 0
        ? "Entire page"
        : scrollPercentage === 0
          ? "Top of page"
          : scrollPercentage === 100
            ? "Bottom of page"
            : `Page at ${scrollPercentage}%`;

    return {
      name,
      mimeType: "image/webp",
      bytes: screenshot.bytes,
    };
  });
}

export async function traversePage(
  page: Page,
  {
    signal,
    screenshotLimit,
    collectDesign,
    hidePinnedHeaders,
  }: {
    signal: AbortSignal;
    screenshotLimit: number;
    collectDesign: boolean;
    hidePinnedHeaders: boolean;
  },
): Promise<{
  design: CapturedDesign | null;
  screenshots: Screenshot[];
  pageHeight: number;
}> {
  const captures: PendingScreenshot[] = [];
  const captureBinding = "__bloomCaptureViewport";

  await page.exposeFunction(captureBinding, async (scrollY: number) => {
    signal.throwIfAborted();
    await settleScrolledPage(page);
    signal.throwIfAborted();

    if (captures.length >= screenshotLimit) return;

    captures.push({ bytes: await captureViewportScreenshot(page), scrollY });
  });

  const raw = await page
    .evaluate(
      async ({
        maxScrollPositions,
        scrollStepRatio,
        maxColors,
        maxFonts,
        captureBinding,
        collectDesign,
        hidePinnedHeaders,
      }) => {
        const meaningfulColor = (value: string) =>
          Boolean(value) &&
          value !== "transparent" &&
          value !== "rgba(0, 0, 0, 0)";
        const colorCounts = new Map<string, number>();
        const recordColor = (color: string) => {
          if (meaningfulColor(color)) {
            colorCounts.set(color, (colorCounts.get(color) ?? 0) + 1);
          }
        };
        const firstFamily = (value: string) => {
          const match = /^\s*(?:"([^"]+)"|'([^']+)'|([^,]+))/.exec(value);
          return (
            (match?.[1] ?? match?.[2] ?? match?.[3])?.trim().toLowerCase() ?? ""
          );
        };
        const hasDirectText = (element: Element) => {
          for (const child of element.childNodes) {
            if (
              child.nodeType === Node.TEXT_NODE &&
              (child.textContent ?? "").trim()
            ) {
              return true;
            }
          }
          return false;
        };
        const usedFontFamilies = new Set<string>();

        if (collectDesign) {
          await document.fonts.ready;
        }

        let nextScrollY = 0;
        let scannedPositions = 0;

        while (scannedPositions < maxScrollPositions) {
          const root = document.scrollingElement ?? document.documentElement;
          const bottom = Math.max(0, root.scrollHeight - window.innerHeight);
          window.scrollTo({
            top: Math.min(nextScrollY, bottom),
            behavior: "instant",
          });
          const captureViewport = (
            window as unknown as Record<
              string,
              (scrollY: number) => Promise<void>
            >
          )[captureBinding];
          await captureViewport(Math.round(window.scrollY));
          scannedPositions += 1;

          // A pinned header repeats over the top of every later frame and reads as content
          // overlapping it; frames after the first show the page without it.
          if (hidePinnedHeaders && scannedPositions === 1) {
            try {
              for (const element of document.querySelectorAll<HTMLElement>(
                "body *",
              )) {
                const style = getComputedStyle(element);
                if (style.position !== "fixed" && style.position !== "sticky")
                  continue;
                const rect = element.getBoundingClientRect();
                if (
                  rect.top > 24 ||
                  rect.height > window.innerHeight * 0.3 ||
                  rect.width < window.innerWidth * 0.5
                )
                  continue;
                element.dataset.bloomHiddenPinned = element.style.visibility;
                element.style.visibility = "hidden";
              }
            } catch {
              // Header hiding is best-effort and must not abort the traversal.
            }
          }

          if (collectDesign) {
            const candidates = document.body.querySelectorAll("*");
            for (let index = -1; index < candidates.length; index += 1) {
              const element = index === -1 ? document.body : candidates[index]!;
              const computed = getComputedStyle(element);
              if (
                computed.display === "none" ||
                computed.visibility === "hidden" ||
                Number(computed.opacity) === 0
              ) {
                continue;
              }
              const rect = element.getBoundingClientRect();
              if (
                computed.display !== "contents" &&
                !(
                  rect.width > 0 &&
                  rect.height > 0 &&
                  rect.bottom >= -80 &&
                  rect.top <= window.innerHeight + 80 &&
                  rect.right >= -80 &&
                  rect.left <= window.innerWidth + 80
                )
              ) {
                continue;
              }
              recordColor(computed.color);
              recordColor(computed.backgroundColor);
              recordColor(computed.borderTopColor);
              recordColor(computed.borderRightColor);
              recordColor(computed.borderBottomColor);
              recordColor(computed.borderLeftColor);
              if (hasDirectText(element)) {
                const family = firstFamily(computed.fontFamily);
                if (family) usedFontFamilies.add(family);
              }
            }
          }

          const currentRoot =
            document.scrollingElement ?? document.documentElement;
          const currentBottom = Math.max(
            0,
            currentRoot.scrollHeight - window.innerHeight,
          );
          if (window.scrollY >= currentBottom) {
            break;
          }
          const step = Math.max(
            1,
            Math.floor(window.innerHeight * scrollStepRatio),
          );
          nextScrollY = Math.min(currentBottom, window.scrollY + step);
        }

        if (hidePinnedHeaders) {
          try {
            for (const element of document.querySelectorAll<HTMLElement>(
              "[data-bloom-hidden-pinned]",
            )) {
              element.style.visibility =
                element.dataset.bloomHiddenPinned ?? "";
              delete element.dataset.bloomHiddenPinned;
            }
          } catch {
            // Restoring pinned headers is best-effort.
          }
        }

        const root = document.scrollingElement ?? document.documentElement;
        const fonts: string[] = [];
        const seenFonts = new Set<string>();

        if (collectDesign) {
          for (const font of document.fonts) {
            if (fonts.length >= maxFonts) break;
            if (font.status !== "loaded") continue;
            const family = font.family.replace(/["']/g, "").trim();
            const key = family.toLowerCase();
            if (!family || seenFonts.has(key) || !usedFontFamilies.has(key))
              continue;
            seenFonts.add(key);
            fonts.push(family);
          }
        }

        const colors = collectDesign
          ? [...colorCounts]
              .sort((left, right) => right[1] - left[1])
              .slice(0, maxColors)
              .map(([color]) => color)
          : [];

        return {
          design: collectDesign ? { fonts, colors } : null,
          traversal: {
            pageHeight: Math.max(root.scrollHeight, window.innerHeight),
            viewportHeight: window.innerHeight,
          },
        };
      },
      {
        maxScrollPositions: MAX_SCROLL_POSITIONS,
        scrollStepRatio: SCROLL_STEP_RATIO,
        maxColors: MAX_COLORS,
        maxFonts: MAX_FONTS,
        captureBinding,
        collectDesign,
        hidePinnedHeaders,
      },
    )
    .finally(async () => {
      await page.removeExposedFunction(captureBinding).catch(() => undefined);
    });

  const screenshots = finalizeScreenshots(
    captures,
    raw.traversal.pageHeight,
    raw.traversal.viewportHeight,
  );

  return {
    design: raw.design,
    screenshots,
    pageHeight: raw.traversal.pageHeight,
  };
}

async function settleScrolledPage(page: Page) {
  await Promise.all([
    page
      .waitForNetworkIdle({ idleTime: 300, timeout: 1_200 })
      .catch(() => undefined),
    waitForViewportReady(page, 1_500),
  ]);
}
