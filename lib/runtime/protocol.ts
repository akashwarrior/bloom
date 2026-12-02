export type RuntimeFile = {
  path: string;
  content: string;
  encoding?: "base64";
  size?: number;
};

export const RUNTIME_EXECUTABLES = ["pnpm", "node"] as const;

export type RuntimeCommandInput = {
  executable: (typeof RUNTIME_EXECUTABLES)[number];
  args: string[];
  cwd: string;
  timeoutMs: number;
};

export type RuntimeCommandOptions = {
  /** Internal checks can skip collecting the workspace diff. */
  trackChanges?: boolean;
};

export type RuntimeDiagnostic = {
  source: "runtime" | "preview";
  level: "error" | "warning" | "info";
  message: string;
  timestamp: number;
};

type RuntimeStatus =
  "idle" | "busy" | "preparing" | "installing" | "starting" | "ready" | "error";

export type RuntimeState = {
  status: RuntimeStatus;
  previewUrl: string | null;
  revisionId: string | null;
  logs: string[];
  diagnostics: RuntimeDiagnostic[];
  error: string | null;
};

export function emptyRuntimeState(
  status: RuntimeStatus = "idle",
  error: string | null = null,
): RuntimeState {
  return {
    status,
    previewUrl: null,
    revisionId: null,
    logs: [],
    diagnostics: [],
    error,
  };
}

export type RuntimeWorkspace = {
  projectId: string;
  revisionId: string | null;
  files: RuntimeFile[];
  assets?: RuntimeFile[];
};
