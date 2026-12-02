import { normalizeProjectPath } from "../projects/path.ts";
import { RUNTIME_EXECUTABLES, type RuntimeCommandInput } from "./protocol.ts";

export class RuntimeCommandRejectedError extends Error {
  override name = "RuntimeCommandRejectedError";
}

export function prepareRuntimeCommand(
  input: RuntimeCommandInput,
): RuntimeCommandInput {
  try {
    if (!RUNTIME_EXECUTABLES.includes(input.executable)) {
      throw new Error(`Runtime executable is not allowed: ${input.executable}`);
    }
    const cwd = input.cwd === "." ? "." : normalizeProjectPath(input.cwd);
    if (input.args.some((arg) => arg.includes("\0"))) {
      throw new Error("Command arguments cannot contain null bytes");
    }
    assertForegroundCommand(input.executable, input.args);
    return { ...input, cwd };
  } catch (error) {
    throw new RuntimeCommandRejectedError(
      error instanceof Error ? error.message : String(error),
      { cause: error },
    );
  }
}

export function assertForegroundCommand(executable: string, args: string[]) {
  // Only the words that name the command count; the body of an inline script (`node -e "..."`) is data.
  const inlineScript =
    executable === "node" && /^(?:-e|--eval|-p|--print)$/.test(args[0] ?? "");
  const command = inlineScript
    ? []
    : args.filter((arg) => !arg.startsWith("-") && !/\s/.test(arg)).slice(0, 4);
  if (
    command.some((word) => /^(?:dev|start|serve)$/i.test(word)) ||
    args.some((arg) => /^(?:--watch|--watchall|--ui)$/i.test(arg))
  ) {
    throw new Error(
      "Persistent development servers and watch modes are not allowed; webScrape owns preview startup",
    );
  }

  if (
    executable === "pnpm" &&
    ["install", "i"].includes(args[0] ?? "") &&
    typeof args[1] === "string" &&
    !args[1].startsWith("-")
  ) {
    throw new Error(
      "Use `pnpm add <package>` to add dependencies; `pnpm install` accepts no package names",
    );
  }
}
