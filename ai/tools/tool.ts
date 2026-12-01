import { z } from "zod";

import type { ModelMessage, ToolOutput } from "../model/messages.ts";

type ToolCallOptions = {
  toolCallId: string;
  signal: AbortSignal;
  /** The conversation as the model saw it in the step that made the call. */
  messages: ModelMessage[];
};

/**
 * A tool the model can call. `execute` returns the result the chat shows; `toModelOutput` chooses
 * what the model reads of it, by default all of it. A tool without `execute` is answered by the
 * client (the run stops until it is). `outputSchema`, when given, is checked before the result is used.
 */
type AgentTool<Input = unknown, Output = unknown> = {
  description: string;
  inputSchema: z.ZodType<Input, unknown>;
  outputSchema?: z.ZodType<Output, unknown>;
  execute?: (
    input: Input,
    options: ToolCallOptions,
  ) => Promise<Output> | Output;
  toModelOutput?: (options: {
    input: Input;
    output: Output;
    toolCallId: string;
  }) => ToolOutput | Promise<ToolOutput>;
};

// Tools differ in their input and output types; a set holds any of them.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export type ToolSet = Record<string, AgentTool<any, any>>;

export function tool<Input, Output>(
  definition: AgentTool<Input, Output>,
): AgentTool<Input, Output> {
  return definition;
}

const parameters = new WeakMap<z.ZodType, Record<string, unknown>>();

/** The parameters JSON schema the model sees, as the model API takes it; converted once per schema. */
export function toolParameters(schema: z.ZodType): Record<string, unknown> {
  let converted = parameters.get(schema);
  if (!converted) {
    converted = z.toJSONSchema(schema, {
      target: "draft-7",
      io: "input",
      unrepresentable: "any",
    }) as Record<string, unknown>;
    parameters.set(schema, converted);
  }
  return converted;
}

/** A tool's result as the model reads it. */
export async function modelOutputOf(
  tool: ToolSet[string],
  input: unknown,
  output: unknown,
  toolCallId: string,
): Promise<ToolOutput> {
  if (tool.toModelOutput)
    return tool.toModelOutput({ input, output, toolCallId });
  return typeof output === "string"
    ? { type: "text", value: output }
    : { type: "json", value: output ?? null };
}

type InputOf<T> = T extends { inputSchema: infer Schema extends z.ZodType }
  ? z.output<Schema>
  : never;
type OutputOf<T> = T extends { execute?: (...args: never[]) => infer Result }
  ? Awaited<Result>
  : never;

/** A tool set as the chat's messages type it: each tool's input and output. */
export type UITools<Tools extends ToolSet> = {
  [Name in keyof Tools]: {
    input: InputOf<Tools[Name]>;
    output: OutputOf<Tools[Name]>;
  };
};
