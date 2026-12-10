import "server-only";

import { randomUUID } from "node:crypto";
import { appendFile, mkdir } from "node:fs/promises";
import path from "node:path";

const fields = new Set([
  "toolName",
  "toolCallId",
  "stepNumber",
  "status",
  "errorCode",
  "finishReason",
  "trigger",
  "messageId",
  "messageCount",
  "baseRevisionId",
  "revisionId",
  "durationMs",
  "sourceTokenCount",
  "estimatedTokens",
  "reportedInputTokens",
  "tokenLimit",
  "finalTextCharacters",
  "phase",
  "input",
  "output",
  "inputTokens",
  "cachedTokens",
  "outputTokens",
  "reasoningTokens",
  "pages",
  "issues",
  "modelId",
  "attempt",
  "delayMs",
  "assetIndex",
  "batchSize",
  "cached",
  "detail",
]);

function traceMetadata(data: unknown) {
  if (!data || typeof data !== "object") return {};
  return Object.fromEntries(
    Object.entries(data).flatMap(([key, value]) => {
      if (key === "error" && value instanceof Error)
        return [
          ["errorType", value.name],
          ["errorMessage", value.message.slice(0, 500)],
        ];
      if (
        !fields.has(key) ||
        !["number", "boolean", "string"].includes(typeof value)
      )
        return [];
      return [
        [
          key,
          typeof value === "string"
            ? value.slice(
                0,
                key === "detail" || key === "input" || key === "output"
                  ? 400
                  : 128,
              )
            : value,
        ],
      ];
    }),
  );
}

export class RequestTraceLogger {
  readonly traceId = randomUUID();
  readonly filePath: string;
  #seq = 0;
  #queue: Promise<void> = Promise.resolve();
  #background = new Set<Promise<unknown>>();
  #directoryReady = false;

  constructor(projectId: string) {
    const segment = projectId.replace(/[^a-zA-Z0-9_-]/g, "_").slice(0, 120);
    const timestamp = new Date().toISOString().replaceAll(":", "-");
    this.filePath = path.join(
      process.cwd(),
      "logs",
      segment,
      `${timestamp}_${this.traceId}.jsonl`,
    );
  }

  write(event: string, data?: unknown) {
    const line = JSON.stringify({
      seq: this.#seq++,
      timestamp: new Date().toISOString(),
      traceId: this.traceId,
      event,
      data: traceMetadata(data),
    });
    this.#queue = this.#queue
      .then(async () => {
        if (!this.#directoryReady) {
          await mkdir(path.dirname(this.filePath), { recursive: true });
          this.#directoryReady = true;
        }
        await appendFile(this.filePath, line + "\n", "utf8");
      })
      .catch(() => {
        this.#directoryReady = false;
      });
    return this.#queue;
  }

  async measurePhase<T>(
    phase: string,
    run: () => Promise<T>,
    details?: (result: T) => Record<string, unknown>,
  ) {
    const started = Date.now();
    let result: T | undefined;
    try {
      result = await run();
      return result;
    } finally {
      await this.write("phase.finished", {
        phase,
        durationMs: Date.now() - started,
        ...(result !== undefined && details ? details(result) : {}),
      });
    }
  }

  track(operation: PromiseLike<unknown>) {
    const tracked = Promise.resolve(operation).catch(() => undefined);
    this.#background.add(tracked);
    void tracked.finally(() => this.#background.delete(tracked));
    return tracked;
  }

  async flush() {
    await Promise.all(this.#background);
    await this.#queue;
  }
}
