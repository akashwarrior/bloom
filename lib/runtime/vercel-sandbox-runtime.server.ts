import "server-only";

import { randomUUID } from "node:crypto";
import { Readable } from "node:stream";
import { setTimeout as delay } from "node:timers/promises";
import { APIError, Sandbox, type Command, type Session } from "@vercel/sandbox";
import {
  PROJECT_TEMPLATE_REF,
  PROJECT_TEMPLATE_REPO,
} from "./project-template";
import {
  emptyRuntimeState,
  type RuntimeCommandInput,
  type RuntimeCommandOptions,
  type RuntimeState,
  type RuntimeWorkspace,
} from "./protocol";
import {
  diagnosticsFromOutput,
  normalizeRuntimeOutput,
} from "./runtime-diagnostics";
import type { CodeSearchInput } from "./source-files.server";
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
  type PreviewProbe,
  type SnapshotFilter,
  type SnapshotMode,
} from "./workspace-files.server";
import { SCRIPTS } from "./workspace-scripts";

const SANDBOX_IMAGE = "vcr.vercel.com/vercel/sandbox/node:26";
const port = 3000;
const sessionTimeout = 20 * 60_000;
const previewPid = "/tmp/bloom-preview.pid";
const previewLog = "/tmp/bloom-preview.log";

const templateDirName =
  PROJECT_TEMPLATE_REPO.replace(/\/+$/, "")
    .split("/")
    .pop()
    ?.replace(/\.git$/, "") || "bloom-workspace";

type SandboxPaths = {
  baseDir: string;
  root: string;
  metadataDir: string;
  revisionFile: string;
  dependencyFile: string;
};

function sandboxPaths(sandbox: Sandbox): SandboxPaths {
  const baseDir = (sandbox.cwd || "/vercel/sandbox").replace(/\/+$/, "") || "/";
  const prefix = baseDir === "/" ? "" : baseDir;
  const root = `${prefix}/${templateDirName}`;
  const metadataDir = `${prefix}/bloom-runtime`;
  return {
    baseDir,
    root,
    metadataDir,
    revisionFile: `${metadataDir}/revision`,
    dependencyFile: `${root}/node_modules/.bloom-manifest-hash`,
  };
}

function sandboxName(projectId: string) {
  return `bloom-${projectId}`;
}

async function getSandbox(projectId: string, signal?: AbortSignal) {
  try {
    return await Sandbox.get({ name: sandboxName(projectId), signal });
  } catch (error) {
    if (error instanceof APIError && error.response.status === 404) return null;
    throw error;
  }
}

async function runningSandbox(projectId: string, signal?: AbortSignal) {
  const sandbox = await getSandbox(projectId, signal);
  if (!sandbox || sandbox.status !== "running") {
    throw new Error(
      "Project sandbox is not running. Start its preview and try again.",
    );
  }
  return sandbox;
}

function collectOutput(limit: number) {
  let bytes = 0;
  let truncated = false;
  const chunks: Buffer[] = [];
  return {
    write(chunk: Buffer | string) {
      const data = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
      const remaining = limit - bytes;
      if (data.byteLength > remaining) truncated = true;
      if (remaining > 0) {
        const kept = data.subarray(0, remaining);
        chunks.push(kept);
        bytes += kept.byteLength;
      }
    },
    truncated: () => truncated,
    text: () => Buffer.concat(chunks).toString("utf8"),
  };
}

async function execute(
  session: Session,
  cmd: string,
  args: string[],
  {
    cwd,
    signal,
    timeoutMs = 60_000,
    stdin,
    outputLimit = COMMAND_OUTPUT_LIMIT,
  }: {
    cwd: string;
    signal?: AbortSignal;
    timeoutMs?: number;
    stdin?: string;
    outputLimit?: number;
  },
) {
  const stdout = collectOutput(outputLimit);
  const stderr = collectOutput(COMMAND_OUTPUT_LIMIT);
  const timeout = AbortSignal.timeout(timeoutMs);
  const executionSignal = signal ? AbortSignal.any([signal, timeout]) : timeout;
  let command: Command | undefined;
  let exitCode: number | null;
  try {
    const started = await session.runCommand({
      cmd,
      args,
      cwd,
      signal: executionSignal,
      timeoutMs,
      detached: true,
      env: { NEXT_TELEMETRY_DISABLED: "1", PNPM_CONFIG_PREFER_OFFLINE: "true" },
      stdin: stdin === undefined ? undefined : Readable.from([stdin]),
    });
    command = started;
    const readLogs = async () => {
      for await (const log of started.logs({ signal: executionSignal })) {
        (log.stream === "stdout" ? stdout : stderr).write(log.data);
      }
    };
    const [result] = await Promise.all([
      started.wait({ signal: executionSignal }),
      readLogs(),
    ]);
    exitCode = result.exitCode;
  } catch (error) {
    await command
      ?.kill("SIGKILL", { abortSignal: AbortSignal.timeout(3_000) })
      .catch(() => undefined);
    signal?.throwIfAborted();
    if (!timeout.aborted) throw error;
    exitCode = null;
  }
  signal?.throwIfAborted();
  const timedOut = timeout.aborted;
  return {
    exitCode: exitCode ?? (timedOut ? 124 : 1),
    stdout: stdout.text(),
    stderr: stderr.text(),
    timedOut,
    outputTruncated: stdout.truncated() || stderr.truncated(),
  };
}

function requireSuccess(
  result: Awaited<ReturnType<typeof execute>>,
  action: string,
) {
  if (result.exitCode !== 0) {
    const output = normalizeRuntimeOutput(result.stderr || result.stdout)
      .trim()
      .slice(-2000);
    throw new Error(
      output ? `${action} failed: ${output}` : `${action} failed`,
    );
  }
  return result.stdout;
}

function runNode(
  session: Session,
  script: string,
  args: string[],
  options: Parameters<typeof execute>[3],
) {
  return execute(session, "node", ["-e", script, ...args], options);
}

function runPnpm(
  session: Session,
  args: string[],
  cwd: string,
  signal?: AbortSignal,
) {
  return execute(session, "pnpm", pnpmArgs(args), {
    cwd,
    signal,
    timeoutMs: 240_000,
  });
}

const initWorkspace = `
  const fs = require("node:fs");
  const [root, metadataDir, stripGit] = process.argv.slice(1);
  fs.mkdirSync(root, { recursive: true });
  fs.mkdirSync(metadataDir, { recursive: true });
  if (stripGit === "1") {
    fs.rmSync(root + "/.git", { recursive: true, force: true });
  }
`;

async function syncFiles(
  session: Session,
  paths: SandboxPaths,
  files: RuntimeWorkspace["files"],
  mode: "replace" | "overlay",
  signal?: AbortSignal,
  deletedPaths: string[] = [],
) {
  const result = await runNode(
    session,
    SCRIPTS.workspaceSyncAndCheck,
    [
      paths.root,
      mode,
      "",
      "",
      "",
      previewPid,
      paths.dependencyFile,
      ...DEPENDENCY_MANIFESTS,
    ],
    { cwd: paths.root, signal, stdin: workspacePayload(files, deletedPaths) },
  );
  const state = JSON.parse(
    requireSuccess(result, "Synchronizing project files"),
  ) as {
    previewRunning: boolean;
    depsMatch: boolean;
  };
  if (!state.depsMatch) {
    requireSuccess(
      await runPnpm(
        session,
        ["install", "--prefer-offline"],
        paths.root,
        signal,
      ),
      "Installing project dependencies",
    );
    await recordDependencies(session, paths, signal);
  }
  return !state.previewRunning || !state.depsMatch;
}

async function recordDependencies(
  session: Session,
  paths: SandboxPaths,
  signal?: AbortSignal,
) {
  const marker = await runNode(
    session,
    SCRIPTS.dependencyMarker,
    [paths.root, paths.dependencyFile, ...DEPENDENCY_MANIFESTS],
    { cwd: paths.root, signal },
  );
  requireSuccess(marker, "Recording sandbox dependencies");
}

async function previewState(
  sandbox: Sandbox,
  includeLogs: boolean,
  signal?: AbortSignal,
): Promise<RuntimeState> {
  const paths = sandboxPaths(sandbox);
  const report = await runNode(
    sandbox.currentSession(),
    SCRIPTS.previewProbe,
    [
      previewPid,
      String(port),
      includeLogs ? previewLog : "",
      String(COMMAND_OUTPUT_LIMIT),
      paths.revisionFile,
    ],
    {
      cwd: paths.baseDir,
      signal,
      timeoutMs: 8_000,
      outputLimit: PREVIEW_PROBE_OUTPUT_LIMIT,
    },
  );
  const { listening, running, logs, revisionId } = JSON.parse(
    requireSuccess(report, "Checking sandbox preview"),
  ) as PreviewProbe;
  const status = listening ? "ready" : running ? "starting" : "error";
  const output = normalizeRuntimeOutput(logs);
  return {
    ...emptyRuntimeState(
      status,
      status === "error"
        ? "The preview process stopped. Restart it to continue."
        : null,
    ),
    previewUrl: listening ? sandbox.domain(port) : null,
    revisionId,
    logs: output ? [output] : [],
    diagnostics: diagnosticsFromOutput(output),
  };
}

async function startPreview(sandbox: Sandbox, signal?: AbortSignal) {
  const paths = sandboxPaths(sandbox);
  const session = sandbox.currentSession();
  requireSuccess(
    await runNode(session, SCRIPTS.processKiller, [previewPid], {
      cwd: paths.baseDir,
      signal,
    }),
    "Stopping the previous preview",
  );
  requireSuccess(
    await execute(session, "rm", ["-f", ".next/dev/lock"], {
      cwd: paths.root,
      signal,
    }),
    "Clearing the preview lock",
  );
  await session.runCommand({
    cmd: "node",
    args: [
      "-e",
      SCRIPTS.processRunner,
      previewProcessSpec(paths.root, port),
      previewPid,
      previewLog,
    ],
    cwd: paths.root,
    detached: true,
    env: { NEXT_TELEMETRY_DISABLED: "1" },
    signal,
  });

  const deadline = Date.now() + 30_000;
  let sawRunning = false;
  while (Date.now() < deadline) {
    const state = await previewState(sandbox, false, signal);
    if (state.status === "ready") return previewState(sandbox, true, signal);
    if (state.status === "starting") sawRunning = true;
    else if (sawRunning) break;
    await delay(750, undefined, { signal });
  }
  const state = await previewState(sandbox, true, signal);
  if (state.status === "ready") return state;
  throw new Error(
    state.logs[0]?.slice(-2000) || "The sandbox preview did not start in time.",
  );
}

async function readWorkspace(
  session: Session,
  paths: SandboxPaths,
  signal?: AbortSignal,
  mode: SnapshotMode = "full",
  filter: SnapshotFilter = {},
) {
  const filename = `/tmp/bloom-source-${randomUUID()}.json`;
  try {
    const result = await execute(
      session,
      "sh",
      [
        "-c",
        'output="$1"; shift; exec node "$@" > "$output"',
        "bloom-source",
        filename,
        "-e",
        SCRIPTS.sourceSnapshotReader,
        ...snapshotArgs(paths.root, mode, filter),
      ],
      { cwd: paths.root, signal },
    );
    requireSuccess(result, "Reading sandbox source");
    const stream = await session.readFile({ path: filename }, { signal });
    if (!stream) throw new Error("Sandbox source snapshot was not written");
    const output = collectOutput(SNAPSHOT_OUTPUT_LIMIT);
    for await (const chunk of stream) {
      signal?.throwIfAborted();
      output.write(chunk);
      if (output.truncated()) {
        throw new Error("Sandbox source exceeded the transfer limit");
      }
    }
    return output.text();
  } finally {
    await execute(session, "rm", ["-f", filename], {
      cwd: paths.baseDir,
      timeoutMs: 5_000,
    }).catch(() => undefined);
  }
}

async function writeRevision(
  session: Session,
  paths: SandboxPaths,
  revisionId: string | null,
  signal?: AbortSignal,
) {
  await session.writeFiles(
    [{ path: paths.revisionFile, content: Buffer.from(revisionId ?? "") }],
    { signal },
  );
}

async function runWorkspaceCommand(
  session: Session,
  paths: SandboxPaths,
  input: RuntimeCommandInput,
  signal?: AbortSignal,
) {
  const { executable } = input;
  const args = executable === "pnpm" ? pnpmArgs(input.args) : input.args;
  const pidFile = `/tmp/bloom-command-${randomUUID()}.pid`;
  let finished = false;
  try {
    const result = await runNode(
      session,
      SCRIPTS.processRunner,
      [processSpec(executable, args), pidFile],
      {
        cwd: input.cwd === "." ? paths.root : `${paths.root}/${input.cwd}`,
        signal,
        timeoutMs: input.timeoutMs,
      },
    );
    finished = !result.timedOut;
    return result;
  } finally {
    if (!finished) {
      await runNode(session, SCRIPTS.processKiller, [pidFile, "1000"], {
        cwd: paths.baseDir,
        timeoutMs: 5_000,
      }).catch(() => undefined);
    }
  }
}

const DEPENDENCY_MUTATING_ARGS = new Set([
  "install",
  "add",
  "i",
  "remove",
  "rm",
  "uninstall",
  "up",
  "update",
]);

export const vercelSandboxRuntime = {
  async ensure(workspace: RuntimeWorkspace, signal?: AbortSignal) {
    const needsScaffold =
      workspace.revisionId === null && workspace.files.length === 0;

    const sandbox = await Sandbox.getOrCreate({
      name: sandboxName(workspace.projectId),
      image: SANDBOX_IMAGE,
      ...(needsScaffold
        ? {
            source: {
              type: "git",
              url: PROJECT_TEMPLATE_REPO,
              revision: PROJECT_TEMPLATE_REF,
              depth: 1,
            },
          }
        : {}),
      resources: { vcpus: 2 },
      ports: [port],
      timeout: sessionTimeout,
      persistent: true,
      keepLastSnapshots: { count: 1 },
      resume: true,
      signal,
    });
    const session = sandbox.currentSession();
    const startedAt = session.startedAt?.getTime();
    if (startedAt && startedAt + session.timeout - Date.now() < 6 * 60_000) {
      await session.extendTimeout(6 * 60_000, { signal });
    }

    const paths = sandboxPaths(sandbox);
    requireSuccess(
      await runNode(
        session,
        initWorkspace,
        [paths.root, paths.metadataDir, needsScaffold ? "1" : "0"],
        { cwd: paths.baseDir, signal },
      ),
      "Creating sandbox workspace",
    );

    const restart = await syncFiles(
      session,
      paths,
      previewWorkspaceFiles(workspace),
      needsScaffold ? "overlay" : "replace",
      signal,
    );
    await writeRevision(session, paths, workspace.revisionId, signal);
    const state = restart
      ? await startPreview(sandbox, signal)
      : await previewState(sandbox, true, signal);
    return state.status === "ready" ? state : startPreview(sandbox, signal);
  },

  async getState(
    projectId: string,
    signal?: AbortSignal,
    includeLogs = true,
  ): Promise<RuntimeState> {
    const sandbox = await getSandbox(projectId, signal);
    if (!sandbox) return emptyRuntimeState();
    if (sandbox.status === "pending") return emptyRuntimeState("starting");
    if (sandbox.status !== "running") {
      return emptyRuntimeState(
        "error",
        "The preview session ended. Start it again to continue.",
      );
    }
    return previewState(sandbox, includeLogs, signal);
  },

  async snapshot(
    projectId: string,
    signal?: AbortSignal,
    mode?: SnapshotMode,
    filter?: SnapshotFilter,
  ) {
    const sandbox = await runningSandbox(projectId, signal);
    const paths = sandboxPaths(sandbox);
    return parseWorkspaceSnapshot(
      await readWorkspace(
        sandbox.currentSession(),
        paths,
        signal,
        mode,
        filter,
      ),
      mode,
    );
  },

  async search(
    projectId: string,
    input: CodeSearchInput,
    signal?: AbortSignal,
  ) {
    const sandbox = await runningSandbox(projectId, signal);
    const wsPaths = sandboxPaths(sandbox);
    const output = await readWorkspace(
      sandbox.currentSession(),
      wsPaths,
      signal,
      "search",
      { search: input },
    );
    return parseWorkspaceSearch(output);
  },

  async patchSource(
    projectId: string,
    files: RuntimeWorkspace["files"],
    deletedPaths: string[],
    signal?: AbortSignal,
  ) {
    const sandbox = await runningSandbox(projectId, signal);
    const paths = sandboxPaths(sandbox);
    if (
      await syncFiles(
        sandbox.currentSession(),
        paths,
        files,
        "overlay",
        signal,
        deletedPaths,
      )
    ) {
      await startPreview(sandbox, signal);
    }
  },

  async runCommand(
    projectId: string,
    input: RuntimeCommandInput,
    signal?: AbortSignal,
    { trackChanges = true }: RuntimeCommandOptions = {},
  ) {
    const sandbox = await runningSandbox(projectId, signal);
    const paths = sandboxPaths(sandbox);
    const session = sandbox.currentSession();
    const start = Date.now();
    const digest = async () =>
      parseWorkspaceSnapshot(
        await readWorkspace(session, paths, signal, "digest"),
        "digest",
      );
    const before = trackChanges ? await digest() : null;
    const result = await runWorkspaceCommand(session, paths, input, signal);
    const changes = before ? changedFiles(before, await digest()) : [];
    if (
      result.exitCode === 0 &&
      input.executable === "pnpm" &&
      input.args.some((arg) => DEPENDENCY_MUTATING_ARGS.has(arg))
    ) {
      await recordDependencies(session, paths, signal);
    }
    return {
      ...result,
      stdout: normalizeRuntimeOutput(result.stdout),
      stderr: normalizeRuntimeOutput(result.stderr),
      changedFiles: changes,
      durationMs: Date.now() - start,
    };
  },

  async restartPreview(projectId: string, signal?: AbortSignal) {
    const sandbox = await runningSandbox(projectId, signal);
    return startPreview(sandbox, signal);
  },

  async markRevision(projectId: string, revisionId: string | null) {
    const signal = AbortSignal.timeout(10_000);
    const sandbox = await runningSandbox(projectId, signal);
    const paths = sandboxPaths(sandbox);
    await writeRevision(sandbox.currentSession(), paths, revisionId, signal);
  },

  async remove(projectId: string) {
    const signal = AbortSignal.timeout(15_000);
    const sandbox = await getSandbox(projectId, signal);
    await sandbox?.delete({ signal });
  },
};
