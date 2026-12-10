import { z } from "zod";

export const projectPathSchema = z
  .string()
  .min(1)
  .max(500)
  .describe(
    "Project-relative POSIX path. Never absolute and never containing '..'.",
  );

export const globSchema = z
  .string()
  .min(1)
  .max(300)
  .describe("Project-relative glob such as 'app/**/*.tsx'.");

const TOOL_ERROR_MESSAGE_LIMIT = 2_000;

export const toolErrorSchema = z.strictObject({
  code: z.string().min(1).max(80),
  message: z.string().min(1).max(TOOL_ERROR_MESSAGE_LIMIT),
  recovery: z.string().min(1).max(500).optional(),
});

const toolFailureSchema = z.strictObject({
  status: z.literal("error"),
  error: toolErrorSchema,
});

function errorMessage(error: unknown) {
  if (typeof error === "string") return error;
  if (
    error &&
    typeof error === "object" &&
    "message" in error &&
    typeof error.message === "string"
  )
    return error.message;
  try {
    return JSON.stringify(error) ?? String(error);
  } catch {
    return String(error);
  }
}

export function toolError(code: string, error: unknown, recovery?: string) {
  const message =
    errorMessage(error).trim() || "The tool failed without an error message.";

  return {
    code,
    message:
      message.length > TOOL_ERROR_MESSAGE_LIMIT
        ? `${message.slice(0, TOOL_ERROR_MESSAGE_LIMIT - 1)}…`
        : message,
    ...(recovery ? { recovery } : {}),
  };
}

export function toolFailure(code: string, error: unknown, recovery?: string) {
  return {
    status: "error" as const,
    error: toolError(code, error, recovery),
  };
}

export function toolOutputSchema<T extends z.ZodType>(successSchema: T) {
  return z.union([successSchema, toolFailureSchema]);
}
