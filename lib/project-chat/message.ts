import {
  lastAssistantMessageIsCompleteWithToolCalls,
  type UIMessage,
} from "ai";
import type { Metadata } from "@/ai/message/metadata";
import type { ChatFilePart } from "@/lib/assets";

export type EditingMessage = {
  id: string;
  text: string;
  files: ChatFilePart[];
  metadata?: Metadata;
};

export function isImageMediaType(mediaType: string) {
  return mediaType === "image" || mediaType.startsWith("image/");
}

export function getMessageText(message: Pick<UIMessage, "parts">) {
  return message.parts.reduce(
    (text, part) =>
      part.type === "text" ? `${text}${text ? "\n\n" : ""}${part.text}` : text,
    "",
  );
}

export function getMessageFiles(message: Pick<UIMessage, "parts">) {
  return message.parts.filter(
    (part): part is ChatFilePart => part.type === "file",
  );
}

/**
 * True when the latest reply ends on a questionnaire the user has answered, the
 * one case the chat sends a request by itself. A stopped run also ends on
 * finished tool calls and is not a request to continue.
 */
export function answeredUserInput(messages: UIMessage[]) {
  const parts = messages.at(-1)?.parts ?? [];
  const lastStep = parts.slice(
    parts.findLastIndex((part) => part.type === "step-start") + 1,
  );
  return (
    lastStep.some((part) => part.type === "tool-requestUserInput") &&
    lastAssistantMessageIsCompleteWithToolCalls({ messages })
  );
}
