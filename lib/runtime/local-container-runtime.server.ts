import type { CodeSearchInput } from "@/lib/runtime/source-files.server";
import "server-only";

import { spawn } from "node:child_process";
import { createHash, randomUUID } from "node:crypto";
import { setTimeout as delay } from "node:timers/promises";

import { containerNameFor } from "@/lib/runtime/container-slot.server";
import {
  PREVIEW_INSPECTOR_CONTENT,
  PREVIEW_INSPECTOR_PATH,
} from "@/lib/runtime/preview-inspector";
import {
  emptyRuntimeState,
  type RuntimeCommandInput,
  type RuntimeCommandOptions,
  type RuntimeState,
  type RuntimeWorkspace,
} from "@/lib/runtime/protocol";
import {
  PROJECT_TEMPLATE_REF,
  PROJECT_TEMPLATE_REPO,
  PROJECT_TEMPLATE_SIGNATURE,
} from "@/lib/runtime/project-template";
import {
  diagnosticsFromOutput,
  fontDownloadFailed,
  normalizeRuntimeOutput,
} from "@/lib/runtime/runtime-diagnostics";

import { SCRIPTS } from "@/lib/runtime/workspace-scripts";
import {
  changedFiles,
  parseWorkspaceSearch,
  parseWorkspaceSnapshot,
  pnpmArgs,
  previewProcessSpec,
  previewWorkspaceFiles,
  processSpec,
  snapshotArgs,
  workspacePayload,
  COMMAND_OUTPUT_LIMIT,
  DEPENDENCY_MANIFESTS,
  PREVIEW_PROBE_OUTPUT_LIMIT,
  SNAPSHOT_OUTPUT_LIMIT,
  type CommandResult,
  type PreviewProbe,
  type SnapshotFilter,
  type SnapshotMode,
  type SyncMode,
} from "@/lib/runtime/workspace-files.server";

const CONTAINER_MEMORY = "4g";
const CONTAINER_CPUS = "4";
const PREVIEW_PORT = 3000;

const NODE_IMAGE = "node:26-bookworm-slim";
const BASE_IMAGE_PACKAGES = ["git", "ca-certificates"];
const BASE_IMAGE_REPOSITORY = "bloom-nextjs-base";
const BASE_IMAGE_BUILD_VERSION = "9";
const BASE_IMAGE_HASH = createHash("sha256")
  .update(
    JSON.stringify({
      buildVersion: BASE_IMAGE_BUILD_VERSION,
      nodeImage: NODE_IMAGE,
      packages: BASE_IMAGE_PACKAGES,
      template: PROJECT_TEMPLATE_SIGNATURE,
    }),
  )
  .digest("hex")
  .slice(0, 16);
const BASE_IMAGE = `${BASE_IMAGE_REPOSITORY}:${BASE_IMAGE_HASH}`;

const PROJECT_LABEL = "bloom.project-id";
const BASE_IMAGE_LABEL = "bloom.base-image";

const WORKSPACE_DIR = "/workspace";
const TEMPLATE_DIR = "/opt/bloom-template";
const PNPM_STORE_VOLUME = "bloom-pnpm-store";
const PNPM_STORE_DIR = "/pnpm/store";

const ACTIVE_PROJECT_FILE = "/tmp/bloom-active-project-id";
const PREVIEW_PID_FILE = "/tmp/bloom-preview.pid";
const PREVIEW_LOG_FILE = "/tmp/bloom-preview.log";
const DEPENDENCY_MARKER_FILE = `${WORKSPACE_DIR}/node_modules/.bloom-manifest-hash`;

const DEFAULT_TIMEOUT_MS = 4 * 60_000;
const PROJECT_INIT_TIMEOUT_MS = 8 * 60_000;
const PREVIEW_READY_TIMEOUT_MS = 30_000;

type DockerOptions = {
  signal?: AbortSignal;
  timeoutMs?: number;
  stdin?: string;
  outputLimit?: number;
};

type ContainerInfo =
  | { exists: false; running: false; projectId: null }
  | {
      exists: true;
      id: string;
      running: boolean;
      projectId: string;
      baseImage: string;
    };

type ContainerSlot = {
  name: string;
  queue: Promise<void>;
  activeProjectId: string | null;
  cachedPublishedPort: number | null;
};

const runtimeGlobal = globalThis as typeof globalThis & {
  bloomContainerSlots?: Map<string, ContainerSlot>;
  bloomBaseImageBuild?: Promise<string> | null;
};

const containerSlots = (runtimeGlobal.bloomContainerSlots ??= new Map());

function getSlot(containerName: string): ContainerSlot {
  let slot = containerSlots.get(containerName);
  if (!slot) {
    slot = {
      name: containerName,
      queue: Promise.resolve(),
      activeProjectId: null,
      cachedPublishedPort: null,
    };
    containerSlots.set(containerName, slot);
  }
  return slot;
}

function getSlotForProject(projectId: string): ContainerSlot {
  return getSlot(containerNameFor(projectId));
}

function throwIfAborted(signal?: AbortSignal) {
  if (signal?.aborted) {
    throw signal.reason ?? new Error("Runtime operation cancelled");
  }
}

function raceWithAbort<T>(
  promise: Promise<T>,
  signal?: AbortSignal,
): Promise<T> {
  if (!signal) return promise;
  if (signal.aborted) {
    return Promise.reject(
      signal.reason ?? new Error("Runtime operation cancelled"),
    );
  }
  return new Promise<T>((resolve, reject) => {
    const onAbort = () => {
      reject(signal.reason ?? new Error("Runtime operation cancelled"));
    };
    signal.addEventListener("abort", onAbort, { once: true });
    promise.then(
      (value) => {
        signal.removeEventListener("abort", onAbort);
        resolve(value);
      },
      (error) => {
        signal.removeEventListener("abort", onAbort);
        reject(error);
      },
    );
  });
}

async function withSlotLock<T>(
  slot: ContainerSlot,
  operation: () => Promise<T>,
  signal?: AbortSignal,
): Promise<T> {
  throwIfAborted(signal);

  const previous = slot.queue;
  let release!: () => void;
  slot.queue = new Promise<void>((resolve) => {
    release = resolve;
  });

  let acquired = false;
  try {
    await raceWithAbort(previous, signal);
    acquired = true;
    throwIfAborted(signal);
    return await operation();
  } finally {
    if (acquired) {
      release();
    } else {
      void previous.finally(() => release());
    }
  }
}

function pnpmCommand(args: string[]) {
  return {
    executable: "pnpm",
    args: pnpmArgs(args),
  };
}

function sharedContainerArgs({ sharedMetadataCache = false } = {}) {
  return [
    "--memory",
    CONTAINER_MEMORY,
    "--cpus",
    CONTAINER_CPUS,
    "--pids-limit",
    "768",
    "--cap-drop",
    "ALL",
    "--cap-add",
    "DAC_OVERRIDE",
    "--cap-add",
    "FOWNER",
    "--security-opt",
    "no-new-privileges:true",
    "--tmpfs",
    "/tmp:rw,nosuid,nodev,exec,mode=1777,size=512m",
    "--mount",
    `type=volume,source=${PNPM_STORE_VOLUME},target=${PNPM_STORE_DIR},volume-nocopy`,
    "--ulimit",
    "nofile=4096:4096",
    "--workdir",
    WORKSPACE_DIR,
    "--env",
    "HOME=/tmp/bloom-home",
    "--env",
    "NODE_OPTIONS=--max-old-space-size=3072",
    "--env",
    "NEXT_TELEMETRY_DISABLED=1",
    "--env",
    "PNPM_CONFIG_PREFER_OFFLINE=true",
    "--env",
    // Keep per-container metadata cache in /tmp so parallel containers do not race on lockfiles.
    `PNPM_CONFIG_CACHE_DIR=${sharedMetadataCache ? `${PNPM_STORE_DIR}/metadata` : "/tmp/pnpm-metadata"}`,
    "--env",
    `PNPM_STORE_DIR=${PNPM_STORE_DIR}`,
    "--env",
    `pnpm_config_store_dir=${PNPM_STORE_DIR}`,
  ];
}

function builderContainerArgs() {
  return [
    ...sharedContainerArgs({ sharedMetadataCache: true }),
    "--cap-add",
    "CHOWN",
    "--cap-add",
    "SETUID",
    "--cap-add",
    "SETGID",
    "--env",
    "DEBIAN_FRONTEND=noninteractive",
  ];
}

function dockerError(action: string, result: CommandResult) {
  const details = normalizeRuntimeOutput(result.stderr || result.stdout);
  if (
    /permission denied.*docker|docker\.sock.*permission denied/i.test(details)
  ) {
    return new Error(
      "Bloom cannot access the Docker daemon. Start rootless Docker for your user, or grant your user access to the running Docker daemon, then restart Bloom.",
    );
  }
  if (
    /cannot connect to the docker daemon|is the docker daemon running/i.test(
      details,
    )
  ) {
    return new Error(
      "Bloom cannot connect to Docker. Start the Docker daemon (rootless is recommended for local development) and try again.",
    );
  }
  return new Error(`${action} failed${details ? `:\n${details}` : ""}`);
}

function docker(
  args: string[],
  options?: DockerOptions,
): Promise<CommandResult> {
  return new Promise<CommandResult>((resolve, reject) => {
    const signal = options?.signal;
    if (signal?.aborted) {
      reject(signal.reason ?? new Error("Runtime command cancelled"));
      return;
    }

    const child = spawn("docker", args, {
      stdio: [options?.stdin === undefined ? "ignore" : "pipe", "pipe", "pipe"],
      env: process.env,
    });

    const outputLimit = options?.outputLimit ?? COMMAND_OUTPUT_LIMIT;
    const stdoutChunks: Buffer[] = [];
    const stderrChunks: Buffer[] = [];
    let stdoutBytes = 0;
    let stderrBytes = 0;
    let settled = false;
    let timedOut = false;
    let outputTruncated = false;

    const append = (chunks: Buffer[], currentBytes: number, chunk: Buffer) => {
      chunks.push(chunk);
      let bytes = currentBytes + chunk.length;

      if (bytes > outputLimit) {
        outputTruncated = true;
        let excess = bytes - outputLimit;

        while (excess > 0 && chunks.length > 0) {
          const first = chunks[0];
          if (first.length <= excess) {
            chunks.shift();
            bytes -= first.length;
            excess -= first.length;
          } else {
            chunks[0] = first.subarray(excess);
            bytes -= excess;
            excess = 0;
          }
        }
      }
      return bytes;
    };

    child.stdout?.on("data", (chunk: Buffer) => {
      stdoutBytes = append(stdoutChunks, stdoutBytes, chunk);
    });
    child.stderr?.on("data", (chunk: Buffer) => {
      stderrBytes = append(stderrChunks, stderrBytes, chunk);
    });

    if (options?.stdin !== undefined && child.stdin) {
      child.stdin.on("error", () => undefined);
      child.stdin.end(options.stdin);
    }

    const timeout = setTimeout(() => {
      timedOut = true;
      child.kill("SIGKILL");
    }, options?.timeoutMs ?? DEFAULT_TIMEOUT_MS);

    const abort = () => child.kill("SIGTERM");
    signal?.addEventListener("abort", abort, { once: true });
    if (signal?.aborted) abort();

    child.once("error", (error) => {
      if (settled) return;
      settled = true;
      clearTimeout(timeout);
      signal?.removeEventListener("abort", abort);
      reject(error);
    });

    child.once("close", (code, childSignal) => {
      if (settled) return;
      settled = true;
      clearTimeout(timeout);
      signal?.removeEventListener("abort", abort);

      if (signal?.aborted) {
        reject(signal.reason ?? new Error("Runtime command cancelled"));
        return;
      }

      resolve({
        exitCode:
          code ?? (timedOut ? 124 : childSignal === "SIGKILL" ? 137 : 1),
        stdout: Buffer.concat(stdoutChunks, stdoutBytes).toString("utf8"),
        stderr: Buffer.concat(stderrChunks, stderrBytes).toString("utf8"),
        timedOut,
        outputTruncated,
      });
    });
  });
}

function execNode(
  name: string,
  script: string,
  args: string[],
  options: DockerOptions & { workdir?: string } = {},
) {
  const { workdir, ...dockerOptions } = options;
  return docker(
    [
      "exec",
      ...(options.stdin === undefined ? [] : ["-i"]),
      ...(workdir ? ["--workdir", workdir] : []),
      name,
      "node",
      "-e",
      script,
      ...args,
    ],
    dockerOptions,
  );
}

async function terminateProcess(
  name: string,
  pidFile: string,
  waitForPidMs = 0,
) {
  const result = await execNode(
    name,
    SCRIPTS.processKiller,
    [pidFile, String(waitForPidMs)],
    { timeoutMs: 10_000 },
  );
  if (result.exitCode !== 0) {
    throw dockerError("Stopping container process", result);
  }
}

async function containerCommand(
  name: string,
  args: string[],
  signal?: AbortSignal,
  timeoutMs = DEFAULT_TIMEOUT_MS,
  cwd?: string,
) {
  throwIfAborted(signal);
  const pidFile = `/tmp/bloom-command-${randomUUID()}.pid`;

  try {
    const result = await execNode(
      name,
      SCRIPTS.processRunner,
      [processSpec(args[0], args.slice(1)), pidFile],
      { signal, timeoutMs, workdir: cwd },
    );

    if (result.timedOut) {
      await terminateProcess(name, pidFile, 1_000).catch(() => undefined);
    }
    return result;
  } catch (error) {
    await terminateProcess(name, pidFile, 1_000).catch(() => undefined);
    throw error;
  }
}

async function inspectContainer(
  slot: ContainerSlot,
  signal?: AbortSignal,
  { readOnly = false } = {},
): Promise<ContainerInfo> {
  const result = await docker(
    [
      "container",
      "inspect",
      "--format",
      `{{.Id}}|{{.State.Running}}|{{index .Config.Labels "${PROJECT_LABEL}"}}|{{index .Config.Labels "${BASE_IMAGE_LABEL}"}}`,
      slot.name,
    ],
    { signal, timeoutMs: 30_000 },
  );

  if (result.exitCode === 0) {
    const [id, runningStr, labelProjectId, baseImage] = result.stdout
      .trimEnd()
      .split("|", 4);
    if (
      !id ||
      !labelProjectId ||
      labelProjectId === "<no value>" ||
      !baseImage?.startsWith(`${BASE_IMAGE_REPOSITORY}:`)
    ) {
      throw new Error(`Docker container "${slot.name}" is not a Bloom runtime`);
    }
    const running = runningStr === "true";

    let detectedProjectId = slot.activeProjectId;

    if (!running) {
      detectedProjectId = null;
      if (!readOnly) {
        slot.activeProjectId = null;
        slot.cachedPublishedPort = null;
      }
    } else if (!detectedProjectId) {
      const activeFile = await docker(
        [
          "exec",
          slot.name,
          "sh",
          "-lc",
          `cat ${ACTIVE_PROJECT_FILE} 2>/dev/null || true`,
        ],
        { signal, timeoutMs: 5_000 },
      );
      const fromFile = activeFile.stdout.trim();
      if (fromFile) {
        detectedProjectId = fromFile;
        if (!readOnly) {
          slot.activeProjectId = fromFile;
        }
      }
    }

    return {
      exists: true,
      id,
      running,
      projectId: detectedProjectId || labelProjectId,
      baseImage,
    };
  }

  if (/no such (object|container)/i.test(result.stderr)) {
    if (!readOnly) {
      slot.activeProjectId = null;
      slot.cachedPublishedPort = null;
    }
    return { exists: false, running: false, projectId: null };
  }

  throw dockerError("Inspecting project container", result);
}

async function removeContainer(idOrName: string, signal?: AbortSignal) {
  const result = await docker(["rm", "--force", idOrName], {
    signal,
    timeoutMs: 60_000,
  });
  if (result.exitCode !== 0 && !/no such container/i.test(result.stderr)) {
    throw dockerError("Removing project container", result);
  }
}

async function createContainer(
  slot: ContainerSlot,
  projectId: string,
  baseImage: string,
  signal?: AbortSignal,
) {
  const result = await docker(
    [
      "run",
      "--detach",
      "--name",
      slot.name,
      "--label",
      `${PROJECT_LABEL}=${projectId}`,
      "--label",
      `${BASE_IMAGE_LABEL}=${baseImage}`,
      "--init",
      "--publish",
      `127.0.0.1::${PREVIEW_PORT}`,
      ...sharedContainerArgs(),
      baseImage,
      "tail",
      "-f",
      "/dev/null",
    ],
    { signal, timeoutMs: 4 * 60_000 },
  );
  if (result.exitCode !== 0) {
    throw dockerError("Creating project container", result);
  }
  slot.activeProjectId = projectId;
  slot.cachedPublishedPort = null;
}

async function startContainer(slot: ContainerSlot, signal?: AbortSignal) {
  const result = await docker(["start", slot.name], {
    signal,
    timeoutMs: 60_000,
  });
  if (result.exitCode !== 0) {
    throw dockerError("Starting project container", result);
  }
  slot.cachedPublishedPort = null;
}

async function ensureProjectContainer(
  slot: ContainerSlot,
  projectId: string,
  signal?: AbortSignal,
) {
  const info = await inspectContainer(slot, signal);
  const baseImage = await ensureBaseImage(signal);

  if (info.exists && info.baseImage !== baseImage) {
    await removeContainer(info.id, signal);
    await createContainer(slot, projectId, baseImage, signal);
    return;
  }
  if (!info.exists) {
    await createContainer(slot, projectId, baseImage, signal);
    return;
  }
  if (!info.running) {
    await startContainer(slot, signal);
  }

  slot.activeProjectId = projectId;
}

async function initializeProject(name: string, signal?: AbortSignal) {
  const cloned = await containerCommand(
    name,
    [
      "sh",
      "-lc",
      [
        "set -eu",
        'find "$1" -mindepth 1 -maxdepth 1 -exec rm -rf -- {} +',
        'git init -q "$1"',
        'git -C "$1" remote add origin "$2"',
        'git -C "$1" fetch --depth 1 origin "$3"',
        'git -C "$1" checkout -q --detach FETCH_HEAD',
        'rm -rf "$1/.git"',
      ].join("\n"),
      "bloom-clone-template",
      WORKSPACE_DIR,
      PROJECT_TEMPLATE_REPO,
      PROJECT_TEMPLATE_REF,
    ],
    signal,
    PROJECT_INIT_TIMEOUT_MS,
    WORKSPACE_DIR,
  );
  if (cloned.exitCode !== 0) {
    throw dockerError("Cloning the project template", cloned);
  }

  // Add "--frozen-lockfile" once pnpm-lock.yaml is committed in the template repo.
  const install = pnpmCommand(["install", "--prefer-offline"]);
  const installed = await containerCommand(
    name,
    [install.executable, ...install.args],
    signal,
    PROJECT_INIT_TIMEOUT_MS,
    WORKSPACE_DIR,
  );
  if (installed.exitCode !== 0) {
    throw dockerError("Installing project template dependencies", installed);
  }

  // Keep Bloom's internal preview inspector injected here so the repo stays decoupled.
  await syncAndCheckWorkspace(
    name,
    "",
    [{ path: PREVIEW_INSPECTOR_PATH, content: PREVIEW_INSPECTOR_CONTENT }],
    "overlay",
    signal,
  );

  await writeDependencyMarker(name, signal);
}

async function buildBaseImageIfMissing() {
  const inspected = await docker(["image", "inspect", BASE_IMAGE], {
    timeoutMs: 30_000,
  });
  if (inspected.exitCode === 0) {
    return BASE_IMAGE;
  }
  if (!/no such image|no such object/i.test(inspected.stderr)) {
    throw dockerError("Inspecting the prepared runtime image", inspected);
  }

  console.info(
    `[bloom-runtime] Building base image ${BASE_IMAGE} (one-time setup)...`,
  );
  const builder = `bloom-base-builder-${randomUUID()}`;
  const created = await docker(
    [
      "run",
      "--detach",
      "--name",
      builder,
      ...builderContainerArgs(),
      NODE_IMAGE,
      "tail",
      "-f",
      "/dev/null",
    ],
    { timeoutMs: 4 * 60_000 },
  );
  if (created.exitCode !== 0) {
    throw dockerError("Creating the prepared runtime image builder", created);
  }

  try {
    console.info(
      "[bloom-runtime] Step 1/5: Installing system packages & pnpm...",
    );
    const setupPackages = await containerCommand(
      builder,
      [
        "sh",
        "-lc",
        `apt-get update && apt-get install --yes --no-install-recommends ${BASE_IMAGE_PACKAGES.join(" ")} && apt-get clean && rm -rf /var/lib/apt/lists/* && npm install -g --no-audit --no-fund pnpm`,
      ],
      undefined,
      4 * 60_000,
      WORKSPACE_DIR,
    );
    if (setupPackages.exitCode !== 0) {
      throw dockerError("Setting up base image packages", setupPackages);
    }

    console.info(
      "[bloom-runtime] Step 2/5: Scaffolding Next.js & installing ui-sdk...",
    );
    await initializeProject(builder);

    console.info(
      "[bloom-runtime] Step 3/5: Saving clean source template to /opt/bloom-template...",
    );
    const copiedTemplate = await execNode(
      builder,
      SCRIPTS.copyTemplate,
      [WORKSPACE_DIR, TEMPLATE_DIR],
      { timeoutMs: 60_000 },
    );
    if (copiedTemplate.exitCode !== 0) {
      throw dockerError("Saving clean template directory", copiedTemplate);
    }

    console.info(
      "[bloom-runtime] Step 4/5: Pre-warming Next.js (.next) Turbopack cache...",
    );
    await execNode(
      builder,
      SCRIPTS.warmupNext,
      [WORKSPACE_DIR, String(PREVIEW_PORT)],
      { timeoutMs: 2 * 60_000 },
    );

    console.info("[bloom-runtime] Step 5/5: Committing prepared base image...");
    const committed = await docker(["commit", builder, BASE_IMAGE], {
      timeoutMs: 4 * 60_000,
    });
    if (committed.exitCode !== 0) {
      throw dockerError("Saving the prepared runtime image", committed);
    }

    console.info(`[bloom-runtime] Base image ${BASE_IMAGE} is ready!`);
  } finally {
    await removeContainer(builder).catch(() => undefined);
  }

  return BASE_IMAGE;
}

async function ensureBaseImage(signal?: AbortSignal) {
  throwIfAborted(signal);
  if (!runtimeGlobal.bloomBaseImageBuild) {
    runtimeGlobal.bloomBaseImageBuild = buildBaseImageIfMissing().finally(
      () => {
        runtimeGlobal.bloomBaseImageBuild = null;
      },
    );
    runtimeGlobal.bloomBaseImageBuild.catch(() => undefined);
  }
  return raceWithAbort(runtimeGlobal.bloomBaseImageBuild, signal);
}

async function writeDependencyMarker(name: string, signal?: AbortSignal) {
  const result = await execNode(
    name,
    SCRIPTS.dependencyMarker,
    [WORKSPACE_DIR, DEPENDENCY_MARKER_FILE, ...DEPENDENCY_MANIFESTS],
    { signal, timeoutMs: 30_000 },
  );
  if (result.exitCode !== 0) {
    throw dockerError("Recording installed project dependencies", result);
  }
}

async function syncAndCheckWorkspace(
  name: string,
  projectId: string,
  files: NonNullable<RuntimeWorkspace["assets"]>,
  mode: SyncMode,
  signal?: AbortSignal,
  deletedPaths: string[] = [],
): Promise<{ previewRunning: boolean; depsMatch: boolean }> {
  const result = await execNode(
    name,
    SCRIPTS.workspaceSyncAndCheck,
    [
      WORKSPACE_DIR,
      mode,
      TEMPLATE_DIR,
      projectId,
      ACTIVE_PROJECT_FILE,
      PREVIEW_PID_FILE,
      DEPENDENCY_MARKER_FILE,
      ...DEPENDENCY_MANIFESTS,
    ],
    { signal, timeoutMs: 60_000, stdin: workspacePayload(files, deletedPaths) },
  );

  if (result.exitCode !== 0) {
    throw dockerError("Synchronizing project workspace", result);
  }

  try {
    return JSON.parse(result.stdout) as {
      previewRunning: boolean;
      depsMatch: boolean;
    };
  } catch {
    return { previewRunning: false, depsMatch: false };
  }
}

async function syncWorkspaceAndDeps(
  name: string,
  workspace: RuntimeWorkspace,
  signal?: AbortSignal,
  deletedPaths?: string[],
): Promise<{ previewNeedsStart: boolean }> {
  const isFreshEmpty =
    workspace.revisionId === null && workspace.files.length === 0;
  // A saved revision already carries its complete source, even when switching projects.
  const mode: SyncMode = deletedPaths
    ? "overlay"
    : isFreshEmpty
      ? "reset"
      : "replace";

  const { previewRunning, depsMatch } = await syncAndCheckWorkspace(
    name,
    workspace.projectId,
    mode === "overlay"
      ? [...workspace.files, ...(workspace.assets ?? [])]
      : previewWorkspaceFiles(workspace),
    mode,
    signal,
    deletedPaths,
  );

  let dependenciesChanged = false;
  if (
    (deletedPaths ||
      workspace.files.some((file) => file.path === "package.json")) &&
    !depsMatch
  ) {
    const command = pnpmCommand(["install", "--prefer-offline"]);
    const result = await containerCommand(
      name,
      [command.executable, ...command.args],
      signal,
      4 * 60_000,
      WORKSPACE_DIR,
    );
    if (result.exitCode !== 0) {
      throw dockerError("Installing dependencies", result);
    }
    await writeDependencyMarker(name, signal);
    dependenciesChanged = true;
  }

  return { previewNeedsStart: !previewRunning || dependenciesChanged };
}

async function executeSourceReader(
  name: string,
  signal?: AbortSignal,
  mode: SnapshotMode = "full",
  filter: SnapshotFilter = {},
) {
  const result = await execNode(
    name,
    SCRIPTS.sourceSnapshotReader,
    snapshotArgs(WORKSPACE_DIR, mode, filter),
    {
      signal,
      timeoutMs: 60_000,
      outputLimit: SNAPSHOT_OUTPUT_LIMIT,
    },
  );

  if (result.exitCode !== 0) {
    throw dockerError("Reading project workspace", result);
  }
  if (result.outputTruncated) {
    throw new Error("Project source snapshot exceeded the transfer limit");
  }

  return result.stdout;
}

async function readContainerSourceSnapshot(
  name: string,
  signal?: AbortSignal,
  mode?: SnapshotMode,
  filter?: SnapshotFilter,
): Promise<RuntimeWorkspace["files"]> {
  const output = await executeSourceReader(name, signal, mode, filter);
  return parseWorkspaceSnapshot(output, mode);
}

async function previewIsRunning(name: string, signal?: AbortSignal) {
  const result = await docker(
    [
      "exec",
      name,
      "sh",
      "-lc",
      `test -s ${PREVIEW_PID_FILE} && kill -0 "$(cat ${PREVIEW_PID_FILE})"`,
    ],
    { signal, timeoutMs: 5_000 },
  );
  return result.exitCode === 0;
}

async function stopPreview(name: string) {
  await terminateProcess(name, PREVIEW_PID_FILE);
}

async function readPreviewLogs(name: string, signal?: AbortSignal) {
  const result = await docker(
    [
      "exec",
      name,
      "sh",
      "-lc",
      `tail -c ${COMMAND_OUTPUT_LIMIT} ${PREVIEW_LOG_FILE} 2>/dev/null || true`,
    ],
    { signal, timeoutMs: 30_000 },
  );
  return normalizeRuntimeOutput(result.stdout || result.stderr);
}

async function publishedPort(
  slot: ContainerSlot,
  signal?: AbortSignal,
  { readOnly = false } = {},
) {
  if (slot.cachedPublishedPort !== null) {
    return slot.cachedPublishedPort;
  }

  const result = await docker(["port", slot.name, `${PREVIEW_PORT}/tcp`], {
    signal,
    timeoutMs: 30_000,
  });
  if (result.exitCode !== 0) {
    throw dockerError("Reading project preview port", result);
  }

  const match = result.stdout
    .trim()
    .split("\n")[0]
    ?.match(/:(\d+)$/);
  const port = match?.[1] ? Number(match[1]) : 0;
  if (!Number.isInteger(port) || port <= 0) {
    throw new Error("Docker did not report the project's preview port.");
  }
  if (!readOnly) {
    slot.cachedPublishedPort = port;
  }
  return port;
}

async function previewResponds(
  port: number,
  timeoutMs = 2_000,
  signal?: AbortSignal,
) {
  try {
    const combinedSignal = signal
      ? AbortSignal.any([signal, AbortSignal.timeout(timeoutMs)])
      : AbortSignal.timeout(timeoutMs);
    const response = await fetch(`http://127.0.0.1:${port}`, {
      signal: combinedSignal,
    });
    await response.body?.cancel();
    return true;
  } catch {
    return false;
  }
}

async function probePreview(name: string, signal?: AbortSignal) {
  // Probe inside Docker so the published-port proxy cannot report false readiness.
  const result = await execNode(
    name,
    SCRIPTS.previewProbe,
    [
      PREVIEW_PID_FILE,
      String(PREVIEW_PORT),
      PREVIEW_LOG_FILE,
      String(COMMAND_OUTPUT_LIMIT),
    ],
    { signal, timeoutMs: 5_000, outputLimit: PREVIEW_PROBE_OUTPUT_LIMIT },
  );
  if (result.exitCode !== 0)
    throw dockerError("Checking project preview", result);
  return JSON.parse(result.stdout) as PreviewProbe;
}

async function waitForPreview(slot: ContainerSlot, signal?: AbortSignal) {
  const port = await publishedPort(slot, signal);
  const deadline = Date.now() + PREVIEW_READY_TIMEOUT_MS;

  while (Date.now() < deadline) {
    throwIfAborted(signal);
    if (await previewResponds(port, 12_000, signal)) return port;
    if (!(await previewIsRunning(slot.name, signal))) {
      const logs = await readPreviewLogs(slot.name, signal);
      throw new Error(
        `Project preview exited during startup${logs ? `:\n${logs}` : ""}`,
      );
    }
    await delay(200, undefined, { signal });
  }

  const logs = await readPreviewLogs(slot.name, signal);
  throw new Error(
    `Project preview did not become ready within ${PREVIEW_READY_TIMEOUT_MS / 1_000} seconds${logs ? `:\n${logs}` : ""}`,
  );
}

async function startPreview(slot: ContainerSlot, signal?: AbortSignal) {
  throwIfAborted(signal);
  await stopPreview(slot.name);

  const result = await docker(
    [
      "exec",
      "--detach",
      "--workdir",
      WORKSPACE_DIR,
      slot.name,
      "node",
      "-e",
      SCRIPTS.processRunner,
      previewProcessSpec(WORKSPACE_DIR, PREVIEW_PORT),
      PREVIEW_PID_FILE,
      PREVIEW_LOG_FILE,
    ],
    { signal, timeoutMs: 30_000 },
  );
  if (result.exitCode !== 0) {
    throw dockerError("Starting project preview", result);
  }

  try {
    return await waitForPreview(slot, signal);
  } catch (error) {
    await stopPreview(slot.name).catch(() => undefined);
    throw error;
  }
}

function buildRuntimeState(
  status: "ready" | "starting" | "error",
  port: number,
  revisionId: string | null,
  logs: string,
): RuntimeState {
  return {
    status,
    // Next dev accepts *.localhost for its browser transport. Keep preview
    // cookies on a separate host from Bloom's own localhost session.
    previewUrl:
      status === "ready" ? `http://bloom-preview.localhost:${port}` : null,
    revisionId,
    logs: logs ? [logs] : [],
    diagnostics: diagnosticsFromOutput(logs),
    error: null,
  };
}

class LocalContainerRuntime {
  async ensure(workspace: RuntimeWorkspace, signal?: AbortSignal) {
    const slot = getSlotForProject(workspace.projectId);
    return withSlotLock(
      slot,
      async () => {
        await ensureProjectContainer(slot, workspace.projectId, signal);
        const { previewNeedsStart } = await syncWorkspaceAndDeps(
          slot.name,
          workspace,
          signal,
        );
        const port =
          previewNeedsStart ||
          fontDownloadFailed(await readPreviewLogs(slot.name, signal))
            ? await startPreview(slot, signal)
            : await waitForPreview(slot, signal);
        const logs = await readPreviewLogs(slot.name, signal);

        return buildRuntimeState("ready", port, workspace.revisionId, logs);
      },
      signal,
    );
  }

  async snapshot(
    projectId: string,
    signal?: AbortSignal,
    mode?: SnapshotMode,
    filter?: SnapshotFilter,
  ) {
    const slot = getSlotForProject(projectId);
    return withSlotLock(
      slot,
      async () => {
        const active = await inspectContainer(slot, signal);
        if (
          !active.exists ||
          !active.running ||
          active.projectId !== projectId
        ) {
          throw new Error("Project runtime is not prepared");
        }
        return readContainerSourceSnapshot(slot.name, signal, mode, filter);
      },
      signal,
    );
  }

  async search(
    projectId: string,
    input: CodeSearchInput,
    signal?: AbortSignal,
  ) {
    const slot = getSlotForProject(projectId);
    return withSlotLock(
      slot,
      async () => {
        const active = await inspectContainer(slot, signal);
        if (!active.running || active.projectId !== projectId) {
          throw new Error("Project runtime is not prepared");
        }
        const output = await executeSourceReader(slot.name, signal, "search", {
          search: input,
        });
        return parseWorkspaceSearch(output);
      },
      signal,
    );
  }

  async patchSource(
    projectId: string,
    files: RuntimeWorkspace["files"],
    deletedPaths: string[],
    signal?: AbortSignal,
  ) {
    const slot = getSlotForProject(projectId);
    return withSlotLock(
      slot,
      async () => {
        const active = await inspectContainer(slot, signal);
        if (!active.running || active.projectId !== projectId) {
          throw new Error("Project runtime is not prepared");
        }
        const { previewNeedsStart } = await syncWorkspaceAndDeps(
          slot.name,
          { projectId, revisionId: null, files },
          signal,
          deletedPaths,
        );
        if (previewNeedsStart) await startPreview(slot, signal);
      },
      signal,
    );
  }

  async runCommand(
    projectId: string,
    input: RuntimeCommandInput,
    signal?: AbortSignal,
    { trackChanges = true }: RuntimeCommandOptions = {},
  ) {
    const slot = getSlotForProject(projectId);
    return withSlotLock(
      slot,
      async () => {
        const active = await inspectContainer(slot, signal);
        if (!active.running || active.projectId !== projectId) {
          throw new Error("Project runtime is not prepared");
        }
        const startedAt = Date.now();
        const before = trackChanges
          ? await readContainerSourceSnapshot(slot.name, signal, "digest")
          : null;
        const command =
          input.executable === "pnpm"
            ? pnpmCommand(input.args)
            : { executable: input.executable, args: input.args };

        const result = await containerCommand(
          slot.name,
          [command.executable, ...command.args],
          signal,
          input.timeoutMs,
          input.cwd === "." ? WORKSPACE_DIR : `${WORKSPACE_DIR}/${input.cwd}`,
        );

        const changes = before
          ? changedFiles(
              before,
              await readContainerSourceSnapshot(slot.name, signal, "digest"),
            )
          : [];

        if (
          result.exitCode === 0 &&
          input.executable === "pnpm" &&
          input.args.some((arg) => ["install", "add", "i"].includes(arg))
        ) {
          await writeDependencyMarker(slot.name, signal);
        }

        if (!(await previewIsRunning(slot.name, signal))) {
          await startPreview(slot, signal).catch(() => undefined);
        }

        return {
          exitCode: result.exitCode,
          stdout: normalizeRuntimeOutput(result.stdout),
          stderr: normalizeRuntimeOutput(result.stderr),
          durationMs: Date.now() - startedAt,
          timedOut: result.timedOut,
          outputTruncated: result.outputTruncated,
          changedFiles: changes,
        };
      },
      signal,
    );
  }

  async restartPreview(projectId: string, signal?: AbortSignal) {
    const slot = getSlotForProject(projectId);
    return withSlotLock(
      slot,
      async () => {
        const active = await inspectContainer(slot, signal);
        if (!active.exists || active.projectId !== projectId) {
          throw new Error("Project runtime is not prepared");
        }
        if (!active.running) {
          await startContainer(slot, signal);
        }

        const port = await startPreview(slot, signal);
        const logs = await readPreviewLogs(slot.name, signal);

        return buildRuntimeState("ready", port, null, logs);
      },
      signal,
    );
  }

  async getState(
    projectId: string,
    signal?: AbortSignal,
    includeLogs = true,
  ): Promise<RuntimeState> {
    const slot = getSlotForProject(projectId);
    const info = await inspectContainer(slot, signal, { readOnly: true });
    if (!info.exists || !info.running || info.projectId !== projectId) {
      return emptyRuntimeState();
    }

    const [port, preview] = await Promise.all([
      publishedPort(slot, signal, { readOnly: true }),
      probePreview(slot.name, signal),
    ]);
    const output = normalizeRuntimeOutput(preview.logs);
    const logs = includeLogs ? output : "";

    if (preview.listening) {
      if (!fontDownloadFailed(output)) {
        return buildRuntimeState("ready", port, null, logs);
      }
      return {
        ...buildRuntimeState("error", port, null, logs),
        error:
          "The preview could not download its Google fonts. Restart it to continue.",
      };
    }
    if (preview.running) {
      return buildRuntimeState("starting", port, null, logs);
    }
    return {
      ...buildRuntimeState("error", port, null, logs),
      error: "The preview process stopped. Restart it to continue.",
    };
  }
}

export const container = new LocalContainerRuntime();
