export class HttpError extends Error {
  readonly status: number;
  readonly details?: Record<string, unknown>;

  constructor(
    status: number,
    message: string,
    details?: Record<string, unknown>,
  ) {
    super(message);
    this.status = status;
    this.details = details;
  }
}

export function jsonRequest(method: "POST" | "PATCH", body: unknown): RequestInit {
  return {
    method,
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  };
}

export async function ensureResponseOk(response: Response, fallback: string) {
  if (response.ok) return;

  const body = (await response.json().catch(() => null)) as {
    error?: unknown;
    code?: unknown;
  } | null;
  const message =
    typeof body?.error === "string" && body.error.trim()
      ? body.error
      : fallback;
  const details = typeof body?.code === "string" ? { code: body.code } : undefined;
  throw new HttpError(response.status, message, details);
}

export async function readJsonResponse<T>(
  response: Response,
  fallback: string,
): Promise<T> {
  await ensureResponseOk(response, fallback);
  return response.json() as Promise<T>;
}
