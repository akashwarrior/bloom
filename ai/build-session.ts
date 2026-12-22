import { isAppPageFile } from "@/lib/runtime/site-routes";
import type { DesignDirection } from "@/ai/design/direction";

import type { DesignNotes } from "@/ai/design/design-skill";
import type { ScrapeAction, SiteSweep } from "@/lib/runtime/web-scrape.server";

type PreviewShot = { url: string; label: string };

type PreviewProblems = {
  brokenImages?: string[];
  horizontalOverflowPx?: number;
};

type PreviewInteraction = {
  url: string;
  theme?: "light" | "dark";
  viewport: "mobile" | "tablet" | "desktop";
  actions: ScrapeAction[];
};

type PreviewViewport = "desktop" | "mobile";

export class BuildSession {
  liveReferences: Array<{ url: string; galleryUrl: string; title: string }> =
    [];
  readonly previewImages = new Map<PreviewViewport, string[]>();
  /** The project route the builder last captured; finishBuild captures it again after the final edit. */
  previewUrl: string | null = null;
  /** The last interaction whose steps ran; finishBuild replays it on the final source. */
  interaction: PreviewInteraction | null = null;
  placedArtwork: { name: string; localPath: string }[] = [];
  requestedReference?: DesignNotes["requestedReference"];
  /** The art direction written for this project, when it has one. */
  appliedDirection: DesignDirection | null = null;
  /** True once `designSite` applied a design in this run. */
  designedThisRun = false;
  /** DESIGN.md as written by the latest `designSite`, handed to the builder with the tool result. */
  designDoc: string | null = null;
  /** Project paths written during this run. */
  editedPaths = new Set<string>();
  /** The latest sweep of every page of the site, with the edit version it was taken at. */
  #siteSweep: { version: number; sweep: SiteSweep } | null = null;
  /** Why the latest finishBuild did not pass; a run that ends unverified reports it. */
  lastVerificationFailure: string | null = null;
  /** Increments on every source write; previews are only current for the same version. */
  #editVersion = 0;
  #previewedVersion: Record<PreviewViewport, number> = {
    desktop: -1,
    mobile: -1,
  };
  #previewRoutes: Partial<Record<PreviewViewport, string>> = {};
  readonly previewProblems: Record<PreviewViewport, PreviewProblems> = {
    desktop: {},
    mobile: {},
  };
  /** The last page route edited in this run; finishBuild verifies it without relying on a design brief. */
  #lastPagePath: string | null = null;
  /** The edit version that passed a full project typecheck. */
  #typecheckedVersion = -1;
  #interactionVersion = -1;
  #verifiedVersion = -1;

  get verificationIsCurrent() {
    return this.#verifiedVersion === this.#editVersion;
  }

  recordVerification() {
    this.#verifiedVersion = this.#editVersion;
    this.lastVerificationFailure = null;
  }

  recordVerificationFailure(message: string) {
    this.#verifiedVersion = -1;
    this.lastVerificationFailure = message.slice(0, 1_600);
  }

  recordEdit() {
    this.#editVersion += 1;
  }

  get editVersion() {
    return this.#editVersion;
  }

  recordPreview(
    viewport: PreviewViewport,
    shots: PreviewShot[] = [],
    url?: string,
    problems: PreviewProblems = {},
  ) {
    if (url) this.previewUrl = url;
    this.#previewRoutes[viewport] = url;
    this.previewProblems[viewport] = problems;
    this.#previewedVersion[viewport] = this.#editVersion;
    this.previewImages.set(
      viewport,
      shots.map((shot) => shot.url),
    );
  }

  recordSiteSweep(sweep: SiteSweep) {
    this.#siteSweep = { version: this.#editVersion, sweep };
  }

  get currentSiteSweep() {
    return this.#siteSweep?.version === this.#editVersion
      ? this.#siteSweep.sweep
      : null;
  }

  recordInteraction(interaction?: PreviewInteraction) {
    if (interaction) this.interaction = interaction;
    this.#interactionVersion = this.#editVersion;
  }

  get interactionIsCurrent() {
    return this.#interactionVersion === this.#editVersion;
  }

  /** Remembers the page route the main agent actually edited, not a route invented by the design tool. */
  recordFileChange(path: string, exists: boolean) {
    this.editedPaths.add(path);
    if (!isAppPageFile(path)) return;
    if (exists) this.#lastPagePath = path;
    else if (this.#lastPagePath === path) this.#lastPagePath = null;
  }

  get lastPagePath() {
    return this.#lastPagePath;
  }

  get hasEdits() {
    return this.#editVersion > 0;
  }

  /** A full typecheck passed for the current source version; later edits invalidate it. */
  get typecheckIsCurrent() {
    return this.#typecheckedVersion === this.#editVersion;
  }

  recordTypecheckPassed() {
    this.#typecheckedVersion = this.#editVersion;
  }

  invalidateTypecheck() {
    this.#typecheckedVersion = -1;
  }

  previewIsCurrent(viewport: PreviewViewport, route?: string) {
    return (
      this.#previewedVersion[viewport] === this.#editVersion &&
      (route === undefined || this.#previewRoutes[viewport] === route)
    );
  }
}
