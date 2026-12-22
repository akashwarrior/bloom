import "server-only";

import { access } from "node:fs/promises";
import { lookup } from "node:dns/promises";
import { BlockList, isIP } from "node:net";
import type { Browser, Page, Viewport } from "puppeteer-core";
import { launch, Locator } from "puppeteer-core";
import { usesVercelSandbox } from "./provider.ts";

import {
  routeFileFor,
  staticRoutePaths,
  visibleSourceNames,
} from "@/lib/runtime/site-routes";
import {
  captureFullPage,
  captureViewportScreenshot,
  traversePage,
  waitForViewportReady,
  type CapturedDesign,
  type Screenshot,
} from "./page-capture.ts";

type BrowserDiagnostic = {
  kind: "console" | "runtime" | "request-failed" | "http";
  severity: "error";
  message: string;
  url?: string;
  status?: number;
};

export function compactDiagnosticMessage(value: string, limit = 800) {
  return value.replace(/\s+/g, " ").trim().slice(0, limit);
}

export function sanitizeDiagnosticUrl(value: string) {
  try {
    const url = new URL(value);
    url.username = "";
    url.password = "";
    url.search = "";
    url.hash = "";
    return url.toString().slice(0, 500);
  } catch {
    return value.split(/[?#]/, 1)[0]!.slice(0, 500);
  }
}

export function browserDiagnosticKey(diagnostic: BrowserDiagnostic) {
  return [
    diagnostic.kind,
    diagnostic.status ?? "",
    diagnostic.url ?? "",
    diagnostic.message,
  ].join(":");
}

const SELECTOR_TAG =
  "a|article|aside|button|dialog|div|fieldset|footer|form|h[1-6]|header|img|input|label|li|main|nav|ol|option|p|section|select|span|summary|table|tbody|td|textarea|th|tr|ul";
/** One compound selector without its attribute tests and pseudo arguments: `label`, `.plan`, `#email`, `input:checked`, or a combinator. */
const SELECTOR_COMPOUND = new RegExp(
  `^(?:[>+~,*]|(?:${SELECTOR_TAG})(?:[#.][\\w-]+|::?[\\w-]+)*|(?:[#.][\\w-]+|::?[\\w-]+)+)$`,
);

/**
 * The selector to hand to the browser. A control is often named by what it
 * says ("Open account", "9:30 AM", "You are on the list") instead of by a CSS
 * selector; that is matched as visible text rather than failing as an invalid
 * selector or an unknown tag.
 */
export function pageSelector(value: string) {
  const selector = value.trim();
  let bare = selector.replace(/\[[^\]]*\]/g, " ");
  for (let previous = ""; previous !== bare;) {
    previous = bare;
    bare = bare.replace(/\([^()]*\)/g, " ");
  }
  const parts = bare.split(/\s+/).filter(Boolean);
  const css =
    parts.length > 0
      ? parts.every((part) => SELECTOR_COMPOUND.test(part))
      : selector.startsWith("[");
  return css ? selector : `::-p-text(${selector.replace(/[\\()]/g, "\\$&")})`;
}

/** `limit` items spread evenly over the list, always including the last. */
export function evenlySelectItems<T>(items: readonly T[], limit: number) {
  const safeLimit = Math.max(0, Math.trunc(limit));
  if (safeLimit === 0) return [];
  if (items.length <= safeLimit) return [...items];
  if (safeLimit === 1) return [items.at(-1)!];

  return Array.from({ length: safeLimit }, (_, index) => {
    const sourceIndex = Math.round(
      (index * (items.length - 1)) / (safeLimit - 1),
    );
    return items[sourceIndex]!;
  });
}

export function selectScreenshots<T extends { bytes: Uint8Array }>(
  screenshots: readonly T[],
  maxScreenshots: number,
): T[] {
  if (maxScreenshots <= 0 || screenshots.length === 0) {
    return [];
  }

  const unique: T[] = [];

  for (const screenshot of screenshots) {
    const duplicateIndex = unique.findIndex(
      (candidate) => Buffer.compare(candidate.bytes, screenshot.bytes) === 0,
    );
    if (duplicateIndex >= 0) {
      // Keep the later capture: it carries the lower scroll position, which is
      // what capture-coverage checks need even when the pixels are identical.
      unique.splice(duplicateIndex, 1);
    }
    unique.push(screenshot);
  }

  // A single preview shows the opening frame. Larger sets include both ends.
  return maxScreenshots === 1
    ? unique.slice(0, 1)
    : evenlySelectItems(unique, maxScreenshots);
}

const MAX_DIAGNOSTICS = 10;
const MAX_SCREENSHOTS = 16;
const INITIAL_NETWORK_IDLE_MS = 750;
const EXPLICIT_URL_SCHEME = /^([a-z][a-z\d+.-]*):\/\//i;

const BLOCK_PATTERN =
  /just a moment|checking your browser|verify you are human|captcha|access denied|request blocked|unusual traffic/i;

const CONSENT_TEXT_PATTERN =
  /cookie|consent|privacy preferences|privacy settings|tracking|gdpr|we use cookies/i;

const CONSENT_ACTION_PATTERN =
  /^(accept|accept all|allow all|agree|i agree|got it|reject|reject all|decline|close|dismiss)$/i;

type Theme = "light" | "dark";
type ViewportName = "mobile" | "tablet" | "desktop";
type TargetKind = "preview" | "public";

type ResolvedTarget = {
  targetKind: TargetKind;
  destination: URL;
  previewOrigin: string | null;
};

export type ScrapeAction = {
  selector: string;
  fill: string | null;
  gesture?: "hover" | "drag" | null;
  dragBy?: { x: number; y: number } | null;
};

type ScrapeOptions = {
  projectId: string;
  signal: AbortSignal;

  url: string;
  theme: Theme;
  viewport: ViewportName;
  /** Capture individual viewports to inspect content revealed while scrolling. */
  deep?: boolean;
  /** Include the opening and first scroll alongside the builder's project overview. */
  inspectOpening?: boolean;
  actions?: ScrapeAction[];
};

export type RenderedPageScrape = {
  targetKind: TargetKind;

  url: string;
  status: number;

  /** Viewport frames from the page or the result of a preview interaction. */
  screenshots: Screenshot[];
  /** One top-to-bottom capture of the page; null for deep captures. */
  fullPage: Screenshot | null;
  design: CapturedDesign | null;

  diagnostics: BrowserDiagnostic[] | null;
  brokenImages?: string[];
  horizontalOverflowPx?: number;
  /** Why an interaction stopped early; the screenshot then shows the page at that moment. */
  interactionError?: string;
  blocked: boolean;
};

function chromiumExecutable() {
  return process.env.BLOOM_CHROMIUM_PATH || "/usr/bin/chromium";
}

function delay(milliseconds: number) {
  return new Promise<void>((resolve) => {
    setTimeout(resolve, milliseconds);
  });
}

function sanitizedUrl(value: string) {
  try {
    const url = new URL(value);

    url.username = "";
    url.password = "";

    return url.toString().slice(0, 2_000);
  } catch {
    return value.slice(0, 2_000);
  }
}

function isLocalHostname(hostname: string) {
  const normalized = hostname.toLowerCase().replace(/^\[|\]$/g, "");
  return (
    normalized === "localhost" ||
    normalized.endsWith(".localhost") ||
    normalized === "::1" ||
    normalized === "0.0.0.0" ||
    /^127(?:\.\d{1,3}){3}$/.test(normalized)
  );
}

const viewports: Record<ViewportName, Viewport> = {
  mobile: {
    width: 390,
    height: 844,
    deviceScaleFactor: 1,
    isMobile: true,
    hasTouch: true,
  },
  tablet: {
    width: 768,
    height: 1_024,
    deviceScaleFactor: 1,
    isMobile: true,
    hasTouch: true,
  },
  desktop: {
    width: 1_440,
    height: 900,
    deviceScaleFactor: 1,
    isMobile: false,
    hasTouch: false,
  },
};

async function getPreviewOrigin(projectId: string, signal: AbortSignal) {
  const { ensureProjectPreview } =
    await import("@/lib/runtime/runtime-service.server");
  const runtime = await ensureProjectPreview(projectId, signal);

  if (!runtime.previewUrl) {
    throw new Error("Preview startup failed");
  }

  return new URL(runtime.previewUrl).origin;
}

function parsePublicScrapeUrl(input: string) {
  const value = input.trim();
  const explicitScheme = EXPLICIT_URL_SCHEME.exec(value)?.[1]?.toLowerCase();

  if (
    explicitScheme &&
    explicitScheme !== "http" &&
    explicitScheme !== "https"
  ) {
    throw new Error("Invalid target URL");
  }

  let url: URL;
  try {
    url = new URL(explicitScheme ? value : `https://${value}`);
  } catch {
    throw new Error("Invalid target URL");
  }

  if (
    !url.hostname ||
    (url.protocol !== "http:" && url.protocol !== "https:")
  ) {
    throw new Error("Invalid target URL");
  }

  return url;
}

async function resolveTarget(
  url: string,
  previewOriginFor: () => Promise<string>,
): Promise<ResolvedTarget> {
  const requestedUrl = url.trim();

  if (!requestedUrl) {
    throw new Error("Target URL is required");
  }

  if (requestedUrl.startsWith("/")) {
    const previewOrigin = await previewOriginFor();
    const destination = new URL(requestedUrl, previewOrigin);

    if (destination.origin !== previewOrigin) {
      throw new Error("Invalid preview path");
    }

    return {
      targetKind: "preview",
      destination,
      previewOrigin,
    };
  }

  return {
    targetKind: "public",
    destination: parsePublicScrapeUrl(requestedUrl),
    previewOrigin: null,
  };
}

function attachDiagnostics(page: Page) {
  const diagnostics: BrowserDiagnostic[] = [];
  const seen = new Set<string>();

  const add = (diagnostic: BrowserDiagnostic) => {
    const key = browserDiagnosticKey(diagnostic);
    if (seen.has(key) || diagnostics.length >= MAX_DIAGNOSTICS) {
      return;
    }

    seen.add(key);
    diagnostics.push(diagnostic);
  };

  page.on("console", (message) => {
    if (message.type() === "error") {
      add({
        kind: "console",
        severity: "error",
        message: compactDiagnosticMessage(message.text() || "Console error"),
        ...(message.location().url
          ? { url: sanitizeDiagnosticUrl(message.location().url!) }
          : {}),
      });
    }
  });

  page.on("pageerror", (error) => {
    add({
      kind: "runtime",
      severity: "error",
      message: compactDiagnosticMessage(
        error instanceof Error
          ? error.message || "Runtime error"
          : String(error || "Runtime error"),
      ),
    });
  });

  page.on("requestfailed", (request) => {
    if (request.failure()?.errorText === "net::ERR_BLOCKED_BY_CLIENT") {
      return;
    }

    add({
      kind: "request-failed",
      severity: "error",
      message: compactDiagnosticMessage(
        `${request.method()} ${request.failure()?.errorText ?? "Request failed"}`,
      ),
      url: sanitizeDiagnosticUrl(request.url()),
    });
  });

  page.on("response", (response) => {
    if (response.status() >= 400) {
      add({
        kind: "http",
        severity: "error",
        message: compactDiagnosticMessage(
          `HTTP ${response.status()} ${response.statusText()}`,
        ),
        url: sanitizeDiagnosticUrl(response.url()),
        status: response.status(),
      });
    }
  });

  return diagnostics;
}

async function withPage<T>(
  browser: Browser,
  signal: AbortSignal,
  {
    viewport,
    theme = "light",
    previewOrigin,
    interactive,
  }: {
    viewport: Viewport;
    theme?: Theme;
    previewOrigin?: string | null;
    interactive?: boolean;
  },
  run: (page: Page) => Promise<T>,
) {
  signal.throwIfAborted();
  const context = await browser.createBrowserContext();
  let closing: Promise<void> | undefined;
  const close = () => (closing ??= context.close().catch(() => undefined));
  const handleAbort = () => void close();
  signal.addEventListener("abort", handleAbort, { once: true });

  try {
    signal.throwIfAborted();
    const page = await context.newPage();
    await page.setViewport(viewport);
    await page.emulateMediaFeatures([
      { name: "prefers-color-scheme", value: theme },
    ]);
    await page.setExtraHTTPHeaders({ "accept-language": "en-US,en;q=0.9" });
    const userAgent = await browser.userAgent();
    await page.setUserAgent(userAgent.replace("HeadlessChrome", "Chrome"));

    if (previewOrigin) {
      await page.setRequestInterception(true);
      page.on("request", (request) => {
        if (request.isInterceptResolutionHandled()) return;
        const topLevelNavigation =
          request.isNavigationRequest() && request.frame() === page.mainFrame();
        const interactionWrite =
          interactive && !["GET", "HEAD", "OPTIONS"].includes(request.method());
        let allowed = true;
        if (topLevelNavigation || interactionWrite) {
          try {
            const url = new URL(request.url());
            allowed = url.origin === previewOrigin || url.protocol === "about:";
          } catch {
            allowed = false;
          }
        }
        const operation = allowed
          ? request.continue()
          : request.abort("blockedbyclient");
        void operation.catch(() => undefined);
      });
    }
    return await run(page);
  } finally {
    signal.removeEventListener("abort", handleAbort);
    await close();
  }
}

async function navigate(page: Page, destination: URL, signal: AbortSignal) {
  let lastError: unknown;

  for (let attempt = 0; attempt < 2; attempt += 1) {
    signal.throwIfAborted();

    try {
      return await page.goto(destination.toString(), {
        waitUntil: "domcontentloaded",
        timeout: 20_000,
      });
    } catch (error) {
      lastError = error;

      if (attempt === 0) {
        await delay(500);
      }
    }
  }

  throw lastError ?? new Error("Page navigation failed");
}

async function waitForNetworkIdle(
  page: Page,
  timeout: number,
  idleTime = INITIAL_NETWORK_IDLE_MS,
) {
  await page.waitForNetworkIdle({ idleTime, timeout }).catch(() => undefined);
}

async function waitForDocumentReady(page: Page, timeout = 10_000) {
  await page
    .waitForFunction(() => document.readyState === "complete", { timeout })
    .catch(() => undefined);
}

async function dismissPageObstructions(page: Page) {
  for (const firstPass of [true, false]) {
    await page.evaluate(
      ({ firstPass, consentTextSource, consentActionSource }) => {
        const consentText = new RegExp(consentTextSource, "i");
        const consentAction = new RegExp(consentActionSource, "i");
        const normalize = (value: string) => value.replace(/\s+/g, " ").trim();
        const elements = document.querySelectorAll<HTMLElement>("body *");
        const dialogSelector =
          '[role="dialog"], [role="alertdialog"], [aria-modal="true"]';
        const dialogs = firstPass
          ? document.querySelectorAll<HTMLElement>(
              [
                dialogSelector,
                '[id*="cookie" i], [class*="cookie" i]',
                '[id*="consent" i], [class*="consent" i]',
                '[id*="privacy" i], [class*="privacy" i]',
              ].join(", "),
            )
          : [];
        const candidates = new Set([...dialogs, ...elements]);

        for (const element of candidates) {
          const { position, display, visibility } = getComputedStyle(element);
          if (
            position !== "fixed" &&
            position !== "sticky" &&
            !element.matches(dialogSelector)
          ) {
            continue;
          }

          if (firstPass) {
            const { width, height } = element.getBoundingClientRect();
            if (
              width <= 0 ||
              height <= 0 ||
              display === "none" ||
              visibility === "hidden"
            ) {
              continue;
            }
          }

          const text = element.innerText?.slice(0, 2_000) ?? "";
          const identity = [
            element.id,
            element.className,
            element.getAttribute("aria-label"),
            element.getAttribute("data-testid"),
          ].join(" ");
          if (
            !consentText.test(firstPass ? normalize(text) : text) &&
            !/cookie|consent|privacy|gdpr/i.test(identity)
          ) {
            continue;
          }

          const action =
            firstPass &&
            [
              ...element.querySelectorAll<HTMLElement>(
                'button, [role="button"], input[type="button"], input[type="submit"]',
              ),
            ].find((control) => {
              const label =
                control.innerText ||
                control.getAttribute("aria-label") ||
                (control as HTMLInputElement).value ||
                "";
              return consentAction.test(normalize(label));
            });
          if (action) action.click();
          else element.remove();
        }

        if (!firstPass) {
          document.documentElement.style.removeProperty("overflow");
          document.body.style.removeProperty("overflow");
        }
      },
      {
        firstPass,
        consentTextSource: CONSENT_TEXT_PATTERN.source,
        consentActionSource: CONSENT_ACTION_PATTERN.source,
      },
    );
    if (firstPass) await delay(300);
  }
}

async function pageSummary(page: Page, preview: boolean) {
  return page.evaluate((inspectPreview) => {
    const brokenImages = new Set<string>();
    if (inspectPreview) {
      for (const image of document.images) {
        if (
          !image.complete ||
          image.naturalWidth ||
          !image.currentSrc ||
          !image.getClientRects().length
        )
          continue;
        const source = new URL(image.currentSrc, location.href);
        if (source.origin === location.origin)
          brokenImages.add(source.pathname);
        if (brokenImages.size === 6) break;
      }
    }
    return {
      title: inspectPreview ? "" : document.title.trim(),
      text: inspectPreview
        ? ""
        : (document.body?.innerText?.slice(0, 5_000) ?? ""),
      brokenImages: [...brokenImages],
      horizontalOverflowPx: inspectPreview
        ? Math.max(
            0,
            document.documentElement.scrollWidth -
              document.documentElement.clientWidth,
          )
        : 0,
    };
  }, preview);
}

function pageWasBlocked(
  targetKind: TargetKind,
  status: number,
  title: string,
  text: string,
) {
  if (targetKind !== "public") {
    return false;
  }

  return (
    status === 401 ||
    status === 403 ||
    status === 429 ||
    BLOCK_PATTERN.test(`${title}\n${text}`)
  );
}

function finalUrl(target: ResolvedTarget, page: Page) {
  const url = new URL(page.url());

  if (target.targetKind === "preview") {
    return `${url.pathname}${url.search}${url.hash}`;
  }

  return sanitizedUrl(url.toString());
}

async function performGesture(
  page: Page,
  selector: string,
  gesture: NonNullable<ScrapeAction["gesture"]>,
  dragBy: ScrapeAction["dragBy"],
) {
  const handle = await page.locator(selector).setTimeout(4_000).waitHandle();
  try {
    await handle.scrollIntoView();
    const box = await handle.boundingBox();
    if (!box) throw new Error("The element has no visible box.");
    const x = box.x + box.width / 2;
    const y = box.y + box.height / 2;
    await page.mouse.move(x, y);
    if (gesture === "drag") {
      await page.mouse.down();
      try {
        await page.mouse.move(x + (dragBy?.x ?? 0), y + (dragBy?.y ?? 0), {
          steps: 10,
        });
      } finally {
        await page.mouse.up();
      }
    }
    await delay(400);
  } finally {
    await handle.dispose().catch(() => undefined);
  }
}

async function runActions(
  page: Page,
  actions: ScrapeAction[],
  signal: AbortSignal,
) {
  for (const [
    index,
    { selector, fill, gesture, dragBy },
  ] of actions.entries()) {
    signal.throwIfAborted();
    try {
      const target = pageSelector(selector);
      if (gesture) {
        await performGesture(page, target, gesture, dragBy);
        continue;
      }

      const namedField = fill !== null && target.startsWith("::-p-text(");
      const control = (
        namedField
          ? Locator.race([
              page.locator(
                `::-p-aria(${selector.trim().replace(/[\\()]/g, "\\$&")})`,
              ),
              page.locator(
                `[placeholder="${selector.trim().replace(/["\\]/g, "\\$&")}"]`,
              ),
            ])
          : page.locator(target)
      ).setTimeout(4_000);
      if (fill === null) await control.click();
      else await control.fill(fill);
    } catch {
      signal.throwIfAborted();
      return `Step ${index + 1} of ${actions.length} could not ${gesture ?? (fill === null ? "click" : "fill")} \`${selector}\`: nothing visible and enabled matched it within 4 seconds.${index > 0 ? ` Steps 1 to ${index} ran.` : ""} The screenshot shows the page at that moment.`;
    }
  }
}

async function scrapeRenderedPageWithBrowser(
  browser: Browser,
  target: ResolvedTarget,
  options: Omit<ScrapeOptions, "projectId" | "url">,
): Promise<RenderedPageScrape> {
  options.signal.throwIfAborted();

  if (options.actions?.length && target.targetKind !== "preview") {
    throw new Error(
      "Preview interactions require a relative route in the current project.",
    );
  }
  const localTarget =
    target.targetKind === "preview" ||
    isLocalHostname(target.destination.hostname);
  return withPage(
    browser,
    options.signal,
    {
      viewport: viewports[options.viewport],
      theme: options.theme,
      previewOrigin: target.previewOrigin,
      interactive: Boolean(options.actions?.length),
    },
    async (page) => {
      const diagnostics =
        target.targetKind === "preview" ? attachDiagnostics(page) : null;
      const response = await navigate(page, target.destination, options.signal);
      const status = response?.status() ?? 0;
      const pageResult = () => ({
        targetKind: target.targetKind,
        url: finalUrl(target, page),
        status,
        diagnostics: diagnostics?.length ? [...diagnostics] : null,
      });

      await waitForDocumentReady(page);

      await waitForNetworkIdle(page, 10_000);

      // A dialog or privacy control can be the requested project UI.
      if (target.targetKind === "public") await dismissPageObstructions(page);

      if (options.actions?.length) {
        const interactionError = await runActions(
          page,
          options.actions,
          options.signal,
        );
        await waitForNetworkIdle(page, 2_000, 350);
        await waitForViewportReady(page);
        const bytes = await captureViewportScreenshot(page);
        return {
          ...pageResult(),
          screenshots: [
            {
              name: interactionError
                ? "Where the interaction stopped"
                : "After interaction",
              mimeType: "image/webp",
              bytes,
            },
          ],
          fullPage: null,
          design: null,
          blocked: false,
          ...(interactionError ? { interactionError } : {}),
        };
      }

      const inspectOpening =
        options.inspectOpening && target.targetKind === "preview";
      const capture = await traversePage(page, {
        signal: options.signal,
        screenshotLimit: options.deep ? Infinity : inspectOpening ? 2 : 0,
        collectDesign: !localTarget,
        hidePinnedHeaders: Boolean(options.deep) && localTarget,
      });

      const fullPage = options.deep
        ? null
        : await captureFullPage(page, capture.pageHeight);

      const preview = target.targetKind === "preview";
      let summary = await pageSummary(page, preview);

      let blocked = pageWasBlocked(
        target.targetKind,
        status,
        summary.title,
        summary.text,
      );

      if (blocked && status < 400) {
        await delay(3_000);

        summary = await pageSummary(page, preview);

        blocked = pageWasBlocked(
          target.targetKind,
          status,
          summary.title,
          summary.text,
        );
      }

      if (options.deep) {
        capture.screenshots = selectScreenshots(
          capture.screenshots,
          MAX_SCREENSHOTS,
        );
      }

      return {
        ...pageResult(),
        ...(preview
          ? {
              brokenImages: summary.brokenImages,
              horizontalOverflowPx: summary.horizontalOverflowPx,
            }
          : {}),
        screenshots:
          fullPage && capture.screenshots.length === 1
            ? []
            : capture.screenshots,
        fullPage,
        design: capture.design,
        blocked,
      };
    },
  );
}

async function withBrowser<T>(
  signal: AbortSignal,
  run: (browser: Browser) => Promise<T>,
): Promise<T> {
  const chromium =
    usesVercelSandbox && !process.env.BLOOM_CHROMIUM_PATH
      ? (await import("@sparticuz/chromium")).default
      : undefined;
  const executablePath = chromium
    ? await chromium.executablePath()
    : chromiumExecutable();
  await access(executablePath).catch(() => {
    throw new Error("Chromium is unavailable");
  });

  const args = chromium
    ? [...chromium.args]
    : [
        // GPU / WebGL / canvas
        "--enable-gpu",

        // Needed on headless Linux without X11 in many environments.
        "--use-angle=vulkan",
        "--enable-features=Vulkan",
        "--disable-vulkan-surface",

        // Don't throttle pages we're inspecting in parallel.
        "--disable-background-timer-throttling",
        "--disable-renderer-backgrounding",
        "--disable-backgrounding-occluded-windows",

        "--disable-extensions",
        "--disable-sync",
        "--no-first-run",
      ];

  if (typeof process.getuid === "function" && process.getuid() === 0) {
    args.push("--no-sandbox", "--disable-setuid-sandbox");
  }

  const browser = await launch({
    executablePath,
    headless: chromium ? "shell" : true,
    args,
    signal,
  });

  try {
    return await run(browser);
  } finally {
    await browser.close().catch(() => undefined);
  }
}

export async function scrapeRenderedPage(
  options: ScrapeOptions,
): Promise<RenderedPageScrape> {
  options.signal.throwIfAborted();
  const target = await resolveTarget(options.url, () =>
    getPreviewOrigin(options.projectId, options.signal),
  );
  return withBrowser(options.signal, (browser) =>
    scrapeRenderedPageWithBrowser(browser, target, options),
  );
}

const privateReferenceAddresses = new BlockList();
for (const [address, prefix] of [
  ["0.0.0.0", 8],
  ["10.0.0.0", 8],
  ["100.64.0.0", 10],
  ["127.0.0.0", 8],
  ["169.254.0.0", 16],
  ["172.16.0.0", 12],
  ["192.0.0.0", 24],
  ["192.168.0.0", 16],
  ["198.18.0.0", 15],
  ["224.0.0.0", 3],
] as const)
  privateReferenceAddresses.addSubnet(address, prefix, "ipv4");

export type ReferenceBrowser = {
  links: (
    url: URL,
  ) => Promise<{ url: string; label: string; inHeading: boolean }[]>;
  capture: (url: URL) => Promise<{ url: string; bytes: Uint8Array } | null>;
};

/** Reuse Bloom's Chromium and viewport capture for the public gallery lookup. */
export function withReferenceBrowser<T>(
  signal: AbortSignal,
  run: (pages: ReferenceBrowser) => Promise<T>,
) {
  const publicHosts = new Map<string, Promise<boolean>>();
  const publicHost = (name: string) => {
    const host = name.replace(/\.$/u, "");
    if (
      isIP(host.replace(/^\[|\]$/g, "")) ||
      !host.includes(".") ||
      /\.(?:localhost|local|internal)$/i.test(host)
    )
      return Promise.resolve(false);
    const previous = publicHosts.get(host);
    if (previous) return previous;
    const checked = lookup(host, { all: true }).then(
      (addresses) =>
        addresses.length > 0 &&
        addresses.every(({ address, family }) =>
          family === 4
            ? !privateReferenceAddresses.check(address, "ipv4")
            : /^[23]/.test(address),
        ),
      () => false,
    );
    publicHosts.set(host, checked);
    return checked;
  };
  return withBrowser(signal, (browser) => {
    const open = async <R>(
      destination: URL,
      inspect: (page: Page) => Promise<R>,
      linksOnly = false,
    ): Promise<R | null> =>
      withPage(
        browser,
        signal,
        {
          viewport: viewports.desktop,
        },
        async (page) => {
          await page.setBypassServiceWorker(true);
          if (linksOnly) await page.setJavaScriptEnabled(false);
          await page.setRequestInterception(true);
          page.on("request", (request) => {
            if (request.isInterceptResolutionHandled()) return;
            const url = new URL(request.url());
            const allowed =
              !signal.aborted &&
              ["GET", "HEAD", "OPTIONS"].includes(request.method()) &&
              (["data:", "blob:"].includes(url.protocol) ||
                (["https:", "http:"].includes(url.protocol) &&
                  !url.port &&
                  !url.username &&
                  !url.password &&
                  (!linksOnly ||
                    (request.resourceType() === "document" &&
                      url.hostname.replace(/^www\./, "") ===
                        destination.hostname.replace(/^www\./, "")))));
            const check =
              allowed && (url.protocol === "http:" || url.protocol === "https:")
                ? publicHost(url.hostname)
                : allowed;
            void Promise.resolve(check)
              .then((pass) =>
                pass && !signal.aborted
                  ? request.continue()
                  : request.abort("blockedbyclient"),
              )
              .catch(() => undefined);
          });
          const response = await page.goto(destination.href, {
            waitUntil: "domcontentloaded",
            timeout: linksOnly ? 5_000 : 8_000,
          });
          if (!response?.ok()) return null;
          return await inspect(page);
        },
      );
    return run({
      links: async (url) =>
        (await open(
          url,
          (page) =>
            page.$$eval("a[href]", (links) =>
              links.map((link) => ({
                url: (link as HTMLAnchorElement).href,
                label: (
                  link.textContent?.trim() ||
                  link.getAttribute("aria-label") ||
                  link.getAttribute("title") ||
                  ""
                ).replace(/\s+/g, " "),
                inHeading: Boolean(
                  link.closest("h1") || link.querySelector("h1"),
                ),
              })),
            ),
          true,
        )) ?? [],
      capture: (url) =>
        open(url, async (page) => {
          await Promise.all([
            waitForNetworkIdle(page, 1_500, 350),
            waitForViewportReady(page, 1_500),
          ]);
          const { title, text } = await pageSummary(page, false);
          if (pageWasBlocked("public", 200, title, text)) return null;
          await dismissPageObstructions(page);
          const bytes = await captureViewportScreenshot(page);
          return { url: sanitizedUrl(page.url()), bytes };
        }),
    });
  });
}

type SiteSweepPage = {
  path: string;
  routeFile: string | null;
  status: number;
  diagnostics: string[];
  brokenImages: string[];
  overflowPx: number;
  sourceNames: { file: string; excerpt: string }[];
};

export type SiteSweep = {
  pages: SiteSweepPage[];
  /** Linked paths that returned an error status, and the page that linked each. */
  brokenLinks: { href: string; status: number; from: string | null }[];
  /** Page files no opened path matched. */
  unreachedRoutes: string[];
  /** Linked paths left unopened by the page, route and time caps. */
  skipped: number;
  /** Paths of the images the opened pages actually displayed. */
  loadedImages: string[];
  durationMs: number;
};

const SWEEP_MAX_PAGES = 30;
const SWEEP_MAX_PER_ROUTE = 2;
const SWEEP_CONCURRENCY = 4;
const SWEEP_BUDGET_MS = 90_000;

async function scrollThroughPage(page: Page) {
  await page
    .evaluate(async () => {
      const height = document.documentElement.scrollHeight;
      for (let y = 0; y < height; y += window.innerHeight) {
        window.scrollTo(0, y);
        await new Promise((resolve) => setTimeout(resolve, 80));
      }
      window.scrollTo(0, 0);
    })
    .catch(() => undefined);
}

async function sweepPage(
  browser: Browser,
  origin: string,
  path: string,
  options: {
    signal: AbortSignal;
    routeFiles: string[];
    authoredFiles: string[];
  },
) {
  const destination = new URL(path, origin);
  return withPage(
    browser,
    options.signal,
    { viewport: viewports.desktop, previewOrigin: origin },
    async (page) => {
      const diagnostics = attachDiagnostics(page);
      const response = await navigate(page, destination, options.signal);
      await waitForDocumentReady(page, 8_000);
      await scrollThroughPage(page);
      await waitForNetworkIdle(page, 3_000, 500);
      const facts = await page.evaluate(() => {
        const pathOf = (value: string) => {
          const url = new URL(value, location.href);
          if (url.origin !== location.origin) return null;
          const clean =
            url.pathname.length > 1
              ? url.pathname.replace(/\/+$/, "")
              : url.pathname;
          return clean || "/";
        };
        const links = new Set<string>();
        for (const link of document.querySelectorAll("a[href]")) {
          const href = link.getAttribute("href") ?? "";
          if (/^(?:mailto|tel|javascript):/i.test(href) || href.startsWith("#"))
            continue;
          try {
            const found = pathOf(href);
            if (found) links.add(found);
          } catch {}
        }
        const broken = new Set<string>();
        const loaded = new Set<string>();
        for (const image of document.images) {
          if (!image.currentSrc || !image.getClientRects().length) continue;
          let source: URL;
          try {
            source = new URL(image.currentSrc, location.href);
          } catch {
            continue;
          }
          if (source.origin !== location.origin) continue;
          const shown =
            source.pathname === "/_next/image"
              ? decodeURIComponent(
                  source.searchParams.get("url") ?? source.pathname,
                )
              : source.pathname;
          if (image.complete && image.naturalWidth === 0) broken.add(shown);
          else if (image.naturalWidth > 0) loaded.add(shown);
        }
        return {
          text: (document.body?.innerText ?? "").slice(0, 30_000),
          links: [...links],
          brokenImages: [...broken].slice(0, 6),
          loadedImages: [...loaded],
          overflowPx: Math.max(
            0,
            document.documentElement.scrollWidth -
              document.documentElement.clientWidth,
          ),
        };
      });
      const brokenSet = new Set(facts.brokenImages);
      const result: SiteSweepPage = {
        path,
        routeFile: routeFileFor(path, options.routeFiles),
        status: response?.status() ?? 0,
        diagnostics: diagnostics
          .filter(
            (entry) =>
              !(
                (entry.kind === "http" || entry.kind === "request-failed") &&
                entry.url &&
                [...brokenSet].some((image) => entry.url!.includes(image))
              ),
          )
          .map((entry) => entry.message),
        brokenImages: facts.brokenImages,
        overflowPx: facts.overflowPx,
        sourceNames: visibleSourceNames(facts.text, options.authoredFiles),
      };
      return { result, links: facts.links, loaded: facts.loadedImages };
    },
  );
}

/** Opens the pages of a running site from its root and its page files, and reports what visitors would hit. */
async function sweepSiteAt(
  browser: Browser,
  origin: string,
  options: {
    signal: AbortSignal;
    routeFiles: string[];
    authoredFiles: string[];
  },
): Promise<SiteSweep> {
  const started = Date.now();
  const queue: string[] = [
    ...new Set(["/", ...staticRoutePaths(options.routeFiles)]),
  ];
  const queued = new Set(queue);
  const linkedFrom = new Map<string, string>();
  const perRoute = new Map<string, number>();
  const pages: SiteSweepPage[] = [];
  const loaded = new Set<string>();
  let skipped = 0;
  let running = 0;

  await new Promise<void>((resolve, reject) => {
    const pump = () => {
      if (options.signal.aborted) return reject(options.signal.reason);
      while (
        running < SWEEP_CONCURRENCY &&
        queue.length > 0 &&
        pages.length + running < SWEEP_MAX_PAGES &&
        Date.now() - started < SWEEP_BUDGET_MS
      ) {
        const path = queue.shift()!;
        const file = routeFileFor(path, options.routeFiles);
        const dynamic = file && /\[/.test(file);
        if (dynamic && (perRoute.get(file) ?? 0) >= SWEEP_MAX_PER_ROUTE) {
          skipped += 1;
          continue;
        }
        if (file) perRoute.set(file, (perRoute.get(file) ?? 0) + 1);
        running += 1;
        sweepPage(browser, origin, path, options)
          .then(({ result, links, loaded: images }) => {
            pages.push(result);
            images.forEach((image) => loaded.add(image));
            for (const link of links) {
              if (
                queued.has(link) ||
                /\.[a-z0-9]{1,6}$/i.test(link.split("/").at(-1) ?? "") ||
                /^\/(?:api|_next)(?:\/|$)/.test(link)
              )
                continue;
              queued.add(link);
              linkedFrom.set(link, path);
              queue.push(link);
            }
          })
          .catch((error) => {
            if (options.signal.aborted) return reject(error);
            pages.push({
              path,
              routeFile: routeFileFor(path, options.routeFiles),
              status: 0,
              diagnostics: [
                `The page could not be opened: ${error instanceof Error ? error.message.split("\n")[0] : String(error)}`.slice(
                  0,
                  300,
                ),
              ],
              brokenImages: [],
              overflowPx: 0,
              sourceNames: [],
            });
          })
          .finally(() => {
            running -= 1;
            pump();
          });
      }
      if (running === 0) {
        skipped += queue.length;
        resolve();
      }
    };
    pump();
  });

  const visited = new Set(
    pages
      .map((page) => page.routeFile)
      .filter((file): file is string => Boolean(file)),
  );
  return {
    pages: pages.sort((a, b) => a.path.localeCompare(b.path)),
    brokenLinks: pages
      .filter((page) => page.status >= 400)
      .map((page) => ({
        href: page.path,
        status: page.status,
        from: linkedFrom.get(page.path) ?? null,
      })),
    unreachedRoutes: options.routeFiles.filter((file) => !visited.has(file)),
    skipped,
    loadedImages: [...loaded],
    durationMs: Date.now() - started,
  };
}

/** The site sweep for a project's running preview. */
export async function sweepProjectSite(options: {
  projectId: string;
  signal: AbortSignal;
  routeFiles: string[];
  authoredFiles: string[];
}) {
  const origin = await getPreviewOrigin(options.projectId, options.signal);
  return withBrowser(options.signal, (browser) =>
    sweepSiteAt(browser, origin, options),
  );
}
