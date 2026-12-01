import type {
  FunctionTool,
  ResponseInputContent,
  ResponseInputItem,
} from "openai/resources/responses/responses";

import type {
  FilePart,
  ModelMessage,
  TextPart,
  ToolOutput,
} from "./messages.ts";
import { toolParameters, type ToolSet } from "../tools/tool.ts";

/** Reads a stored asset's bytes. */
export type ReadAsset = (assetId: string) => Promise<Uint8Array>;

type BuildOptions = { readAsset?: ReadAsset; cache?: Map<string, string> };

function textAttachment(filename: string | undefined, text: string) {
  const name = filename || "attachment.txt";
  return `Attached file "${name}":\n\n${text}\n\n[End of attached file "${name}"]`;
}

async function fileContent(
  part: FilePart,
  { readAsset, cache }: Required<BuildOptions>,
): Promise<ResponseInputContent> {
  let data = cache.get(part.assetId);
  if (!data) {
    data = Buffer.from(await readAsset(part.assetId)).toString("base64");
    cache.set(part.assetId, data);
  }
  // The model takes images and PDFs as files, but not text: text attachments are inlined.
  if (part.mediaType.startsWith("text/")) {
    return {
      type: "input_text",
      text: textAttachment(
        part.filename,
        Buffer.from(data, "base64").toString("utf8"),
      ),
    };
  }
  const url = `data:${part.mediaType};base64,${data}`;
  if (part.mediaType.startsWith("image/"))
    return { type: "input_image", image_url: url, detail: "auto" };
  return {
    type: "input_file",
    filename: part.filename || "attachment",
    file_data: url,
  };
}

async function content(
  parts: Array<TextPart | FilePart>,
  options: Required<BuildOptions>,
) {
  const items: ResponseInputContent[] = [];
  for (const part of parts) {
    items.push(
      part.type === "text"
        ? { type: "input_text", text: part.text }
        : await fileContent(part, options),
    );
  }
  return items;
}

async function toolOutput(output: ToolOutput, options: Required<BuildOptions>) {
  if (output.type === "text") return output.value;
  if (output.type === "json") return JSON.stringify(output.value ?? null);
  return content(output.value, options);
}

/**
 * The conversation as Responses input items. `cache` keeps attachments' base64 across a run's
 * steps, so each asset is read once.
 */
export async function responsesInput(
  messages: ModelMessage[],
  {
    readAsset = () =>
      Promise.reject(new Error("No asset store to read attachments from")),
    cache = new Map(),
  }: BuildOptions = {},
): Promise<ResponseInputItem[]> {
  const options = { readAsset, cache };
  const items: ResponseInputItem[] = [];
  for (const message of messages) {
    if (message.role === "user") {
      const parts =
        typeof message.content === "string"
          ? [{ type: "text" as const, text: message.content }]
          : message.content;
      const input = await content(parts, options);
      if (input.length) items.push({ role: "user", content: input });
      continue;
    }
    if (message.role === "assistant") {
      for (const part of message.content) {
        if (part.type === "reasoning") {
          // Reasoning goes back only with its encrypted form; without it the API rejects the item.
          if (!part.encrypted) continue;
          items.push({
            type: "reasoning",
            ...(part.id && { id: part.id }),
            encrypted_content: part.encrypted,
            summary: part.text
              ? [{ type: "summary_text", text: part.text }]
              : [],
          } as ResponseInputItem);
        } else if (part.type === "text") {
          if (part.text) items.push({ role: "assistant", content: part.text });
        } else {
          items.push({
            type: "function_call",
            call_id: part.toolCallId,
            name: part.toolName,
            arguments: JSON.stringify(part.input ?? {}),
          });
        }
      }
      continue;
    }
    for (const part of message.content) {
      items.push({
        type: "function_call_output",
        call_id: part.toolCallId,
        output: await toolOutput(part.output, options),
      });
    }
  }
  return items;
}

/** The tools as the API takes them. Not strict: optional fields and defaults are allowed. */
export function responsesTools(tools: ToolSet): FunctionTool[] {
  return Object.entries(tools).map(([name, tool]) => ({
    type: "function",
    name,
    description: tool.description,
    parameters: toolParameters(tool.inputSchema),
    strict: false,
  }));
}
