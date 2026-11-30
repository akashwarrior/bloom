import "server-only";

const DEFAULT_CONTAINER_NAME =
  process.env.BLOOM_RUNTIME_CONTAINER ?? "bloom-runtime";
const CONTAINER_HEADER = "x-bloom-runtime-container";

const benchmarkContainers = new Set(
  (process.env.BLOOM_BENCHMARK_CONTAINERS ?? "").split(",").filter(Boolean),
);

const globalState = globalThis as typeof globalThis & {
  bloomProjectContainers?: Map<string, string>;
};

const projectBindings = (globalState.bloomProjectContainers ??= new Map());

export function resolveRequestContainer(request: Request): string | null {
  if (!benchmarkContainers.size) return null;
  const raw = request.headers.get(CONTAINER_HEADER)?.trim();
  if (!raw) return null;
  if (!benchmarkContainers.has(raw)) {
    throw new Error("Container is outside this benchmark run");
  }
  return raw;
}

export function bindProjectContainer(projectId: string, containerName: string) {
  if (!benchmarkContainers.size) return true;
  const bound = projectBindings.get(projectId);
  if (bound) return bound === containerName;
  projectBindings.set(projectId, containerName);
  return true;
}

export function containerNameFor(projectId: string): string {
  return projectBindings.get(projectId) ?? DEFAULT_CONTAINER_NAME;
}
