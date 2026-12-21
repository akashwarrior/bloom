import "server-only";
import { isDeepStrictEqual } from "node:util";
import { AssetStatus, ChatMessageRole } from "@/generated/prisma/enums";
import { Prisma } from "@/generated/prisma/client";
import type { MessageBoundary } from "@/ai/context/checkpoint";
import type { FilePart, ModelMessage, TextPart } from "@/ai/model/messages";
import { validateUserInputResponse } from "@/ai/tools/request-user-input";
import type { RequestTraceLogger } from "@/ai/trace-logger.server";
import { HttpError } from "@/lib/http";
import { getAssetIdFromUrl } from "@/lib/assets";
import { describeSelections } from "@/lib/design-mode/selection";
import { getMessageFiles } from "@/lib/project-chat/message";
import prisma from "@/lib/prisma";
import { publishProjectHead } from "@/lib/projects/source.server";
import type { RuntimeFile } from "@/lib/runtime/protocol";

import { withoutActivityDetails } from "./activity";
import type { ProjectChatMessage } from "./protocol";

type StoredModelRow = {
  role: ChatMessageRole;
  parts: unknown;
  metadata: unknown;
  modelParts: unknown;
};

/** A user message as the model reads it: its text, attachments, and the elements it selected in the preview. */
export function userModelMessage(
  message: Pick<ProjectChatMessage, "parts" | "metadata">,
  files: RuntimeFile[],
): ModelMessage {
  const content: Array<TextPart | FilePart> = [];
  for (const part of message.parts) {
    if (part.type === "text" && part.text)
      content.push({ type: "text", text: part.text });
    if (part.type === "file") {
      const assetId = getAssetIdFromUrl(part.url);
      if (assetId)
        content.push({
          type: "file",
          assetId,
          mediaType: part.mediaType,
          filename: part.filename,
        });
    }
  }
  const selections = message.metadata?.selections;
  if (selections?.length)
    content.push({ type: "text", text: describeSelections(selections, files) });
  return { role: "user", content };
}

/**
 * A stored message as the model replays it: exactly what was sent and received. A user message is
 * stored with the turn context it was first sent with, so the provider's cached prefix still matches.
 */
export function rowModelMessages(row: StoredModelRow): ModelMessage[] {
  if (row.modelParts) return row.modelParts as ModelMessage[];
  if (row.role === ChatMessageRole.ASSISTANT) return [];
  return [
    userModelMessage(
      {
        parts: row.parts as ProjectChatMessage["parts"],
        metadata: row.metadata as ProjectChatMessage["metadata"],
      },
      [],
    ),
  ];
}

/**
 * The answers the user gave to the agent's questions at the end of a turn, as the tool results the
 * model reads before it continues.
 */
export function answeredQuestions(
  modelParts: ModelMessage[],
  parts: ProjectChatMessage["parts"],
): ModelMessage | null {
  const answered = new Set(
    modelParts.flatMap((message) =>
      message.role === "tool"
        ? message.content.map((part) => part.toolCallId)
        : [],
    ),
  );
  const results = parts.flatMap((part) =>
    part.type === "tool-requestUserInput" &&
    part.state === "output-available" &&
    !answered.has(part.toolCallId)
      ? [
          {
            type: "tool-result" as const,
            toolCallId: part.toolCallId,
            toolName: "requestUserInput",
            output: { type: "json" as const, value: part.output },
          },
        ]
      : [],
  );
  return results.length ? { role: "tool", content: results } : null;
}

const oldestFirst = [
  { createdAt: "asc" },
  { id: "asc" },
] satisfies Prisma.ChatMessageOrderByWithRelationInput[];
const newestFirst = [
  { createdAt: "desc" },
  { id: "desc" },
] satisfies Prisma.ChatMessageOrderByWithRelationInput[];

export async function getProjectMessages(
  projectId: string,
  userId: string,
  db: Prisma.TransactionClient,
  before?: MessageBoundary,
): Promise<ProjectChatMessage[]> {
  const messages = await db.chatMessage.findMany({
    where: {
      projectId,
      project: { userId },
      ...(before ? messageBoundaryFilter(before, "before") : {}),
    },
    orderBy: oldestFirst,
    select: { id: true, role: true, parts: true, metadata: true },
  });

  return messages.map(toProjectChatMessage);
}

function messageBoundaryFilter(
  boundary: MessageBoundary,
  direction: "before" | "after",
) {
  const before = direction === "before";

  return {
    OR: [
      {
        createdAt: before
          ? { lt: boundary.createdAt }
          : { gt: boundary.createdAt },
      },
      {
        createdAt: boundary.createdAt,
        id: before ? { lt: boundary.id } : { gt: boundary.id },
      },
    ],
  };
}

export function messageAssetIds(messages: ProjectChatMessage[]) {
  return [
    ...new Set(
      messages.flatMap((message) =>
        getMessageFiles(message).flatMap((part) => {
          const assetId = getAssetIdFromUrl(part.url);
          return assetId ? [assetId] : [];
        }),
      ),
    ),
  ];
}

export async function persistUserMessage(
  tx: Prisma.TransactionClient,
  projectId: string,
  message: ProjectChatMessage,
  edit?: { boundary: MessageBoundary; revisionId: string | null },
) {
  const assetIds = messageAssetIds([message]);
  if (assetIds.length) {
    const claimed = await tx.asset.updateMany({
      where: { id: { in: assetIds }, projectId, status: AssetStatus.READY },
      data: { claimedAt: new Date() },
    });
    if (claimed.count !== assetIds.length)
      throw new HttpError(409, "One or more attachments are unavailable");
  }

  const data = {
    parts: message.parts as unknown as Prisma.InputJsonValue,
    metadata:
      message.metadata === undefined
        ? Prisma.DbNull
        : (message.metadata as Prisma.InputJsonValue),
  };
  if (edit) {
    // Publish the edit and its source baseline together before generation starts.
    await deleteMessageBranch(tx, projectId, edit.boundary, false);
    await tx.chatMessage.update({
      where: { id: message.id, projectId, role: ChatMessageRole.USER },
      data: { ...data, modelParts: Prisma.DbNull },
    });
    const head = await tx.project.findUniqueOrThrow({
      where: { id: projectId },
      select: { currentRevisionId: true },
    });
    await publishProjectHead(
      tx,
      projectId,
      head.currentRevisionId,
      edit.revisionId,
    );
    return;
  }

  const existing = await tx.chatMessage.findUnique({
    where: { id: message.id },
    select: {
      id: true,
      createdAt: true,
      projectId: true,
      role: true,
      parts: true,
      metadata: true,
    },
  });
  if (!existing) {
    await tx.chatMessage.create({
      data: { id: message.id, projectId, role: ChatMessageRole.USER, ...data },
    });
    return;
  }
  if (
    existing.projectId !== projectId ||
    existing.role !== ChatMessageRole.USER ||
    !isDeepStrictEqual(existing.parts, message.parts) ||
    !isDeepStrictEqual(existing.metadata ?? null, message.metadata ?? null)
  ) {
    throw new HttpError(409, "Message already exists");
  }
  const newer = await tx.chatMessage.findFirst({
    where: { projectId, ...messageBoundaryFilter(existing, "after") },
    select: { id: true },
  });
  if (newer) throw new HttpError(409, "This message already has a later turn");
}

export async function deleteMessageBranch(
  tx: Prisma.TransactionClient,
  projectId: string,
  boundary: MessageBoundary,
  includeBoundary: boolean,
) {
  await tx.chatMessage.deleteMany({
    where: {
      projectId,
      OR: [
        ...(includeBoundary ? [{ id: boundary.id }] : []),
        ...messageBoundaryFilter(boundary, "after").OR,
      ],
    },
  });
  // An edited message keeps its row, so the attempts made on its earlier text are detached here.
  if (!includeBoundary) {
    await tx.chatRun.updateMany({
      where: {
        projectId,
        targetMessageId: boundary.id,
        status: { in: ["FAILED", "STOPPED"] },
      },
      data: { targetMessageId: null },
    });
  }
  // The message relation clears retry targets when their branch is removed.
  await tx.chatRun.updateMany({
    where: {
      projectId,
      targetMessageId: null,
      submission: { not: Prisma.DbNull },
    },
    data: { submission: Prisma.DbNull },
  });
}

/** A stored message as the chat shows it: a reply without its runs' activity, which the chat loads when it is opened. */
export function toProjectChatMessage(row: {
  id: string;
  role: ChatMessageRole;
  parts: unknown;
  metadata: unknown;
}): ProjectChatMessage {
  const parts = row.parts as ProjectChatMessage["parts"];
  return {
    id: row.id,
    role: row.role === ChatMessageRole.USER ? "user" : "assistant",
    parts:
      row.role === ChatMessageRole.ASSISTANT
        ? withoutActivityDetails(parts)
        : parts,
    ...(row.metadata != null
      ? { metadata: row.metadata as ProjectChatMessage["metadata"] }
      : {}),
  };
}

export async function stageUserInputContinuation(
  projectId: string,
  submittedMessage: ProjectChatMessage,
  logger: RequestTraceLogger,
): Promise<ProjectChatMessage | null> {
  const reject = async (reason: string, data?: Record<string, unknown>) => {
    await logger.write("message.continuation_rejected", {
      messageId: submittedMessage.id,
      detail: reason,
      ...data,
    });
    return null;
  };

  if (submittedMessage.role !== "assistant") return reject("not-assistant");

  const storedRecord = await prisma.chatMessage.findFirst({
    where: { projectId },
    orderBy: newestFirst,
    select: { id: true, role: true, parts: true, metadata: true },
  });
  if (
    storedRecord?.id !== submittedMessage.id ||
    storedRecord.role !== ChatMessageRole.ASSISTANT
  ) {
    return reject("questionnaire-is-not-latest");
  }
  // The stored reply with every part, so the run continues it rather than its chat view.
  const storedMessage: ProjectChatMessage = {
    id: storedRecord.id,
    role: "assistant",
    parts: storedRecord.parts as ProjectChatMessage["parts"],
  };

  // Earlier requestUserInput calls in this assistant message are already
  // answered, and the client resends them with every continuation.
  const pendingToolCallIds = new Set(
    storedMessage.parts.flatMap((part) =>
      part.type === "tool-requestUserInput" && part.state === "input-available"
        ? [part.toolCallId]
        : [],
    ),
  );

  if (pendingToolCallIds.size === 0) return reject("no-pending-input");

  const submittedOutputs = new Map(
    submittedMessage.parts.flatMap((part) =>
      part.type === "tool-requestUserInput" &&
      part.state === "output-available" &&
      pendingToolCallIds.has(part.toolCallId)
        ? [[part.toolCallId, part.output] as const]
        : [],
    ),
  );

  if (submittedOutputs.size !== pendingToolCallIds.size) {
    return reject("answers-incomplete", {
      pendingToolCallIds: [...pendingToolCallIds],
      answeredToolCallIds: [...submittedOutputs.keys()],
    });
  }

  const parts = storedMessage.parts.map((part) => {
    if (
      part.type !== "tool-requestUserInput" ||
      part.state !== "input-available" ||
      !submittedOutputs.has(part.toolCallId)
    ) {
      return part;
    }

    return {
      ...part,
      state: "output-available" as const,
      output: validateUserInputResponse(
        part.input,
        submittedOutputs.get(part.toolCallId),
      ),
    };
  });

  return { ...storedMessage, parts };
}

type StoredMessageRow = MessageBoundary & StoredModelRow;

/** The project's stored messages between two boundaries, in conversation order. */
export function getStoredMessages(
  projectId: string,
  { before, after }: { before?: MessageBoundary; after?: MessageBoundary } = {},
): Promise<StoredMessageRow[]> {
  return prisma.chatMessage.findMany({
    where: {
      projectId,
      AND: [
        ...(before ? [messageBoundaryFilter(before, "before")] : []),
        ...(after ? [messageBoundaryFilter(after, "after")] : []),
      ],
    },
    orderBy: oldestFirst,
    select: {
      id: true,
      createdAt: true,
      role: true,
      parts: true,
      metadata: true,
      modelParts: true,
    },
  });
}
