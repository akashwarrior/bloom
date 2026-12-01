/**
 * The conversation as the agent keeps it: provider-neutral, plain JSON, stored as is for replay
 * and in checkpoints. `ai/model/responses.ts` turns it into the Responses API's input items.
 *
 * Attachments are references to stored assets by id. Bytes are fetched only when a request is built.
 */

export type TextPart = { type: "text"; text: string };

export type FilePart = {
  type: "file";
  mediaType: string;
  filename?: string;
  /** A stored asset, read when the request is built. */
  assetId: string;
};

type ReasoningPart = {
  type: "reasoning";
  /** The provider's item id, sent back with the encrypted content. */
  id?: string;
  /** The summary the provider shared, if any. */
  text: string;
  /** The reasoning itself, encrypted by the provider; replayed so the model keeps its chain of thought. */
  encrypted?: string;
};

export type ToolCallPart = {
  type: "tool-call";
  toolCallId: string;
  toolName: string;
  input: unknown;
};

/** What the model reads of a tool's result: text, JSON, or text and images together. */
export type ToolOutput =
  | { type: "text"; value: string }
  | { type: "json"; value: unknown }
  | { type: "content"; value: Array<TextPart | FilePart> };

export type ToolResultPart = {
  type: "tool-result";
  toolCallId: string;
  toolName: string;
  output: ToolOutput;
};

export type UserMessage = {
  role: "user";
  content: string | Array<TextPart | FilePart>;
};
type AssistantMessage = {
  role: "assistant";
  content: Array<TextPart | ReasoningPart | ToolCallPart>;
};
type ToolMessage = { role: "tool"; content: ToolResultPart[] };

export type ModelMessage = UserMessage | AssistantMessage | ToolMessage;

export type AssistantPart = AssistantMessage["content"][number];

/** The text of a message's text parts. */
export function messageText(message: ModelMessage) {
  if (typeof message.content === "string") return message.content;
  return message.content
    .flatMap((part) => (part.type === "text" ? [part.text] : []))
    .join("\n");
}

/** Opens a user message Bloom writes itself (this turn's project state, a note before the step limit), not the client. */
const HARNESS_NOTE = "<bloom-note>";

export function harnessNote(text: string, files: FilePart[] = []): UserMessage {
  const note = `${HARNESS_NOTE}\n${text}\n</bloom-note>`;
  return {
    role: "user",
    content: files.length ? [{ type: "text", text: note }, ...files] : note,
  };
}

/** A message the user wrote, not one of Bloom's notes. */
export function isClientMessage(message: ModelMessage): message is UserMessage {
  return (
    message.role === "user" &&
    !messageText(message).trimStart().startsWith(HARNESS_NOTE)
  );
}

/** The images attached to the client's latest message: their own material for this request. */
export function requestImages(messages: ModelMessage[]) {
  const content = messages.findLast(isClientMessage)?.content;
  if (!Array.isArray(content)) return [];
  return content.flatMap((part) =>
    part.type === "file" && part.mediaType.startsWith("image/")
      ? [
          {
            assetId: part.assetId,
            name: part.filename || "Attached image",
            mediaType: part.mediaType,
          },
        ]
      : [],
  );
}
