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
  const code = typeof body?.code === "string" ? body.code : undefined;

  throw Object.assign(new Error(message), {
    status: response.status,
    ...(code && { code }),
  });
}

export async function readJsonResponse<T>(
  response: Response,
  fallback: string,
): Promise<T> {
  await ensureResponseOk(response, fallback);
  return response.json() as Promise<T>;
}
