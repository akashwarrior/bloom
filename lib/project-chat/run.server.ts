import "server-only";

import type { NextRequest } from "next/server";

import {
  activeChatRunFilter,
  getActiveChatRunId,
  nextChatRunLease,
  settleFailedRun,
  recoverInterruptedRun,
  registerChatRun,
} from "@/lib/project-chat/runs.server";
import {
  chatStreams,
  chatUnavailable,
  resumeChatStream,
  streamResponse,
} from "@/lib/project-chat/streams.server";
import {
  answeredQuestions,
  deleteMessageBranch,
  getProjectMessages,
  getStoredMessages,
  messageAssetIds,
  persistUserMessage,
  rowModelMessages,
  stageUserInputContinuation,
  userModelMessage,
} from "@/lib/project-chat/messages.server";
import type {
  ProjectChatMessage,
  ProjectChatSnapshot,
} from "@/lib/project-chat/protocol";
import {
  acquireWorkspace,
  workspaceBusy,
} from "@/lib/runtime/workspace-owner.server";

import { z } from "zod";

import { BuildSession } from "@/ai/build-session";
import { metadataSchema } from "@/ai/message/metadata";
import { Prisma } from "@/generated/prisma/client";
import { ChatMessageRole } from "@/generated/prisma/enums";
import {
  assetIdsIn,
  checkpointCanSeedGeneration,
  checkpointForStorage,
  type MessageBoundary,
} from "@/ai/context/checkpoint";
import { runAgent, turnContext, type AgentOutcome } from "@/ai/agent";
import { projectAssets } from "@/ai/model/assets.server";
import type { ModelMessage } from "@/ai/model/messages";
import {
  sseStream,
  UIMessageBuilder,
  type UIChunk,
  type UIPart,
} from "@/ai/ui-stream";
import {
  DESIGN_STATE_PATH,
  readDesignState,
} from "@/ai/design/write-design-system.server";
import { getAssetIdFromUrl } from "@/lib/assets";
import { normalizeSubmittedMessageAssets } from "@/lib/projects/uploads.server";
import prisma from "@/lib/prisma";
import {
  prepareProjectRevision,
  publishProjectHead,
  getProjectRevisionFiles,
  getRevisionBeforeMessage,
} from "@/lib/projects/source.server";
import { RequestTraceLogger } from "@/ai/trace-logger.server";
import {
  captureProjectSourceSnapshot,
  markRuntimeRevision,
  changedWorkspacePaths,
  ensureProjectBaseline,
  prepareProjectRuntime,
  reloadCommittedRuntime,
} from "@/lib/runtime/runtime-service.server";

import {
  getChatBranch,
  replacedDesign,
  submissionSchema,
  userMessageSchema,
  type ChatSubmission,
} from "./branch";
import { getActivityDetails, type ActivityMarker } from "./activity";
import { assertCanGenerate, chargeGeneration } from "@/lib/billing.server";
import { HttpError, parseJson, route } from "@/lib/http.server";
import { requireProject } from "@/lib/projects/access.server";

const latestRunOrder = [
  { createdAt: "desc" },
  { id: "desc" },
] satisfies Prisma.ChatRunOrderByWithRelationInput[];
/** A submitted message: a user's, or the reply whose questions the user answered. */
const submittedMessageSchema = z.union([
  userMessageSchema,
  z.object({
    id: z.string().min(1).max(128),
    role: z.literal("assistant"),
    parts: z.array(z.record(z.string(), z.unknown())).max(2_000),
    metadata: metadataSchema,
  }),
]);

const chatRequestSchema = z.union([
  z.strictObject({
    requestId: z.uuid(),
    submission: submissionSchema,
    background: z.boolean().optional(),
  }),
  z.strictObject({ requestId: z.uuid(), retryRunId: z.uuid() }),
]);

const INVALID_MESSAGE = "Invalid message";

function invalidMessageResponse() {
  return Response.json({ error: INVALID_MESSAGE }, { status: 400 });
}

function retryUnavailable() {
  return Response.json(
    { error: "This turn is no longer available to retry." },
    { status: 409 },
  );
}

function canRetryRun(run: {
  status: string;
  targetMessageId: string | null;
  submission: unknown;
}) {
  return Boolean(
    run.targetMessageId &&
    run.submission &&
    (run.status === "FAILED" || run.status === "STOPPED"),
  );
}

function findProjectMessage(
  projectId: string,
  messageId: string,
  role: ChatMessageRole,
) {
  return prisma.chatMessage.findFirst({
    where: { id: messageId, projectId, role },
    select: {
      id: true,
      createdAt: true,
      parts: role === ChatMessageRole.ASSISTANT,
    },
  });
}

export async function getProjectChatSnapshot(
  projectId: string,
  userId: string,
  options?: { includeRunningMessages?: boolean },
): Promise<ProjectChatSnapshot | null> {
  await recoverInterruptedRun(projectId);
  return prisma.$transaction(
    async (tx) => {
      const [run, head, attempts] = await Promise.all([
        tx.chatRun.findFirst({
          where: { projectId },
          orderBy: latestRunOrder,
          select: {
            id: true,
            requestId: true,
            status: true,
            error: true,
            submission: true,
            targetMessageId: true,
            targetMessage: {
              select: { id: true, projectId: true, createdAt: true },
            },
            createdAt: true,
            finishedAt: true,
          },
        }),
        tx.project.findUnique({
          where: { id: projectId, userId },
          select: { currentRevisionId: true },
        }),
        tx.chatRun.findMany({
          where: {
            projectId,
            status: { in: ["FAILED", "STOPPED"] },
            targetMessageId: { not: null },
            finishedAt: { not: null },
          },
          orderBy: [{ createdAt: "asc" }, { id: "asc" }],
          select: {
            id: true,
            targetMessageId: true,
            createdAt: true,
            finishedAt: true,
            status: true,
            error: true,
          },
        }),
      ]);
      if (!head) return null;

      let messages: ProjectChatMessage[] | undefined;
      if (run?.status !== "RUNNING") {
        messages = await getProjectMessages(projectId, userId, tx);
      } else if (options?.includeRunningMessages) {
        const parsed = submissionSchema.safeParse(run.submission);
        const branch = parsed.success ? getChatBranch(parsed.data) : undefined;
        const target = run.targetMessage;
        if (
          branch &&
          target?.id === branch.messageId &&
          target.projectId === projectId
        ) {
          const prefix = await getProjectMessages(
            projectId,
            userId,
            tx,
            target,
          );
          messages = branch.editedMessage
            ? [...prefix, branch.editedMessage]
            : prefix;
        } else {
          messages = await getProjectMessages(projectId, userId, tx);
        }
      }

      const summary = run && {
        id: run.id,
        requestId: run.requestId,
        status: run.status,
        error: run.error,
        canRetry: canRetryRun(run),
        startedAt: run.createdAt.getTime(),
        finishedAt: run.finishedAt?.getTime() ?? null,
      };
      const failedRuns = attempts.flatMap((attempt) =>
        attempt.targetMessageId && attempt.finishedAt
          ? [
              {
                id: attempt.id,
                targetMessageId: attempt.targetMessageId,
                status: attempt.status,
                error: attempt.error,
                startedAt: attempt.createdAt.getTime(),
                finishedAt: attempt.finishedAt.getTime(),
              },
            ]
          : [],
      );
      return {
        messages,
        failedRuns,
        run: summary,
        revisionId: head.currentRevisionId,
      } satisfies ProjectChatSnapshot;
    },
    { isolationLevel: "RepeatableRead" },
  );
}

export const getProjectChat = route(
  async (request: NextRequest, { params }: RouteContext<"/api/projects/[id]/chat">) => {
    const project = await requireProject(request, (await params).id);
    const result = await getProjectChatSnapshot(project.id, project.userId);
    if (!result) throw new HttpError(404, "Project not found");
    return Response.json(result, {
      headers: { "Cache-Control": "no-store" },
    });
  },
);

export const startProjectChat = route(
  async (request: NextRequest, { params }: RouteContext<"/api/projects/[id]/chat">) => {
    const project = await requireProject(request, (await params).id);
    const { id } = project;
    const chatRequest = await parseJson(
      request,
      chatRequestSchema,
      INVALID_MESSAGE,
    );
    const { requestId } = chatRequest;
    await recoverInterruptedRun(id);
    const existing = await prisma.chatRun.findUnique({
      where: { projectId_requestId: { projectId: id, requestId } },
      select: { id: true, status: true },
    });
    if (existing) {
      if (existing.status === "RUNNING") {
        try {
          const response = await resumeChatStream(existing.id, request.signal);
          if (response.status !== 204) return response;
        } catch {
          return chatUnavailable();
        }
      }
      return Response.json(
        { error: "This request was already accepted.", runId: existing.id },
        { status: 409 },
      );
    }

    if (await getActiveChatRunId(id)) return workspaceBusy();
    const lease = await acquireWorkspace(id);
    if (!lease) return workspaceBusy();
    const { run, unregister } = registerChatRun(id);
    const handleLeaseLost = () => run.controller.abort(lease.signal.reason);
    lease.signal.addEventListener("abort", handleLeaseLost, { once: true });
    if (lease.signal.aborted) handleLeaseLost();
    const finish = async () => {
      lease.signal.removeEventListener("abort", handleLeaseLost);
      unregister();
      await lease.release();
    };
    let streaming = false;
    try {
      let body: ChatSubmission;
      if ("retryRunId" in chatRequest) {
        const latestRun = await prisma.chatRun.findFirst({
          where: { projectId: id },
          orderBy: latestRunOrder,
          select: {
            id: true,
            status: true,
            targetMessageId: true,
            submission: true,
          },
        });
        if (
          latestRun?.id !== chatRequest.retryRunId ||
          !canRetryRun(latestRun)
        ) {
          return retryUnavailable();
        }
        const retry = submissionSchema.safeParse(latestRun.submission);
        if (!retry.success) return retryUnavailable();
        body = retry.data;
      } else {
        body = chatRequest.submission;
      }
      let context: Awaited<ReturnType<typeof chatStreams>>["context"];
      try {
        ({ context } = await chatStreams());
      } catch {
        return chatUnavailable();
      }
      const background =
        "background" in chatRequest && Boolean(chatRequest.background);
      const { response, started } = await serveProjectChat({
        id,
        userId: project.userId,
        body,
        background,
        context,
        run,
        requestId,
        finish,
        workspaceSignal: lease.signal,
      });
      streaming = started;
      return response;
    } catch (error) {
      // route() turns an HttpError into its response; the lease is released below either way.
      if (error instanceof HttpError) throw error;
      if (
        error instanceof Prisma.PrismaClientKnownRequestError &&
        error.code === "P2002"
      ) {
        return workspaceBusy();
      }
      console.error("Failed to start chat run", error);
      return Response.json(
        { error: "Failed to start chat. You can retry." },
        { status: 500 },
      );
    } finally {
      if (!streaming) {
        try {
          if (run.runId) {
            await settleFailedRun(
              run.runId,
              "Failed to start chat. You can retry.",
            ).catch(console.error);
          }
        } finally {
          await finish();
        }
      }
    }
  },
);

async function serveProjectChat({
  id,
  userId,
  body,
  background = false,
  context,
  run,
  requestId,
  finish,
  workspaceSignal,
}: {
  id: string;
  userId: string;
  body: ChatSubmission;
  background?: boolean;
  context: Awaited<ReturnType<typeof chatStreams>>["context"];
  run: ReturnType<typeof registerChatRun>["run"];
  requestId: string;
  finish: () => Promise<void>;
  workspaceSignal: AbortSignal;
}): Promise<{ response: Response; started: boolean }> {
  const signal = run.controller.signal;
  const logger = new RequestTraceLogger(id);
  const reject = (response: Response) => ({ response, started: false });
  const rejectRequest = async (errorCode: string, error?: unknown) => {
    await logger.write("request.rejected", { errorCode, error });
    return reject(invalidMessageResponse());
  };

  if (body.trigger === "regenerate-message" && !body.messageId) {
    return rejectRequest("MISSING_MESSAGE_ID");
  }

  const submitted = submittedMessageSchema.safeParse(body.message);
  if (!submitted.success)
    return rejectRequest("INVALID_MESSAGE", submitted.error);
  let lastMessage = submitted.data as ProjectChatMessage;

  await logger.write("messages.validated", {
    trigger: body.trigger,
    messageId: body.messageId,
  });

  const isRegeneration = body.trigger === "regenerate-message";
  const isUserSubmission = !isRegeneration && lastMessage.role === "user";
  const isUserInputContinuation =
    !isRegeneration && lastMessage.role === "assistant";

  if (!isUserInputContinuation) await assertCanGenerate(userId);

  if (isUserInputContinuation) {
    try {
      const continuedMessage = await stageUserInputContinuation(
        id,
        lastMessage,
        logger,
      );
      if (!continuedMessage) {
        return reject(invalidMessageResponse());
      }
      lastMessage = continuedMessage;
    } catch (error) {
      await logger.write("message.continuation_error", { error });
      return reject(invalidMessageResponse());
    }
  }

  if (isUserSubmission) {
    const normalizedMessage = await normalizeSubmittedMessageAssets(
      id,
      lastMessage,
    );
    if (!normalizedMessage) {
      return reject(invalidMessageResponse());
    }
    lastMessage = normalizedMessage;
  }

  const branchMessageRole = isRegeneration
    ? ChatMessageRole.ASSISTANT
    : isUserSubmission && body.messageId
      ? ChatMessageRole.USER
      : null;
  const branchMessage =
    branchMessageRole && body.messageId
      ? await findProjectMessage(id, body.messageId, branchMessageRole)
      : null;

  if (branchMessageRole && !branchMessage) {
    return reject(
      Response.json({ error: "Message not found" }, { status: 404 }),
    );
  }

  if (
    isUserSubmission &&
    branchMessage &&
    branchMessage.id !== lastMessage.id
  ) {
    return reject(invalidMessageResponse());
  }

  const regeneratedMessage = isRegeneration ? branchMessage : null;
  const editedMessage = isUserSubmission ? branchMessage : null;
  const branchBoundary = regeneratedMessage ?? editedMessage ?? undefined;
  const submission = { ...body, message: lastMessage };
  const branch = branchBoundary ? getChatBranch(submission) : undefined;
  const revisionBeforeEdit = editedMessage
    ? await getRevisionBeforeMessage(id, editedMessage)
    : null;
  const leaseExpiresAt = nextChatRunLease();
  const runRecord = await prisma.$transaction(async (tx) => {
    if (isUserSubmission) {
      const edit = editedMessage
        ? { boundary: editedMessage, revisionId: revisionBeforeEdit }
        : undefined;
      await persistUserMessage(tx, id, lastMessage, edit);
    }
    return tx.chatRun.create({
      data: {
        projectId: id,
        requestId,
        leaseExpiresAt,
        targetMessageId: branchMessage?.id ?? lastMessage.id,
        // An applied edit is an ordinary turn, so retrying it runs the message again without branching.
        submission: JSON.parse(
          JSON.stringify(
            editedMessage
              ? { trigger: body.trigger, message: lastMessage }
              : submission,
          ),
        ) as Prisma.InputJsonValue,
      },
      select: { id: true, createdAt: true },
    });
  });
  run.startHeartbeat(runRecord.id, leaseExpiresAt);

  const session = new BuildSession();
  const turn: Turn = {
    projectId: id,
    userId,
    runId: runRecord.id,
    lastMessage,
    regeneratedMessage,
    editedMessage,
    branchBoundary,
    continuation: isUserInputContinuation,
  };

  const execute = async (send: (chunk: UIChunk) => void) => {
    const builder = new UIMessageBuilder(
      isUserInputContinuation ? (lastMessage.parts as UIPart[]) : [],
    );
    const responseId = isUserInputContinuation
      ? lastMessage.id
      : crypto.randomUUID();
    const write = (chunk: UIChunk) => {
      builder.apply(chunk);
      send(chunk);
    };
    const activity: ActivityMarker = {
      type: "data-activity",
      id: runRecord.id,
      data: {
        runId: runRecord.id,
        startedAt: runRecord.createdAt.getTime(),
        finishedAt: null,
      },
    };
    send({
      type: "data-run",
      data: { id: runRecord.id, requestId, branch },
      transient: true,
    });
    send({ type: "start", messageId: responseId });
    write(activity);

    let prepared: Prepared | undefined;
    let outcome: AgentOutcome | undefined;
    let saved: Awaited<ReturnType<typeof saveTurn>> | null = null;
    try {
      prepared = await prepareContext(turn, session, signal, logger);
      signal.throwIfAborted();
      outcome = await runAgent({
        projectId: id,
        session,
        logger,
        signal,
        write,
        messages: prepared.messages,
        requiredAssetIds: prepared.requiredAssetIds,
      });
      signal.throwIfAborted();
      const finalText = outcome.text.trim();
      const complete =
        outcome.awaitingUserInput ||
        (!outcome.generationFailed &&
          outcome.finishReason === "stop" &&
          finalText.length > 0);
      if (!complete) {
        await logger.write("generation.incomplete", {
          finishReason: outcome.finishReason,
          finalTextCharacters: finalText.length,
        });
        throw new Error("The agent did not finish.");
      }
      const changedPaths = await changedWorkspacePaths(
        id,
        prepared.baseRevisionId,
        signal,
      );
      const unverifiedFailure =
        outcome.failedSourceTools.size > 0 ||
        (changedPaths.length > 0 &&
          !session.verificationIsCurrent &&
          (!session.typecheckIsCurrent ||
            session.lastVerificationFailure !== null));
      if (unverifiedFailure) {
        throw new Error("The agent did not finish the source changes.");
      }
      saved = await saveTurn({
        turn,
        prepared,
        outcome,
        changedPaths,
        responseId,
        parts: builder.parts,
        activity,
        signal,
      });
      await markRuntimeRevision(id, saved.revisionId);
      await logger.write("response.persisted", {
        revisionId: saved.revisionId,
        changedPaths,
      });
    } catch (error) {
      await logger.write("response.incomplete", { error });
      await prisma.chatRun
        .updateMany({
          where: { id: runRecord.id, status: "RUNNING" },
          data: {
            failedActivity: getActivityDetails(
              builder.parts as ProjectChatMessage["parts"],
              runRecord.id,
            ) as unknown as Prisma.InputJsonValue,
          },
        })
        .catch(console.error);
      await settleFailedRun(
        runRecord.id,
        session.lastVerificationFailure ??
          "The run ended before completion. The last saved version is still available.",
        workspaceSignal.aborted
          ? undefined
          : () => reloadCommittedRuntime(id, workspaceSignal),
      ).catch(console.error);
    } finally {
      await finish();
      await logger.flush();
    }

    if (saved) {
      send({
        ...activity,
        data: {
          ...activity.data,
          finishedAt: saved.finishedAt,
          hasDetails:
            getActivityDetails(
              builder.parts as ProjectChatMessage["parts"],
              runRecord.id,
            ).length > 0,
        },
      });
      send({
        type: "finish",
        finishReason: outcome?.awaitingUserInput ? "tool-calls" : "stop",
      });
    } else if (signal.aborted) {
      send({ type: "abort" });
    } else if (!outcome || outcome.generationFailed) {
      send({
        type: "error",
        errorText: "Generation was interrupted. You can retry this run.",
      });
    } else {
      send({ type: "finish", finishReason: outcome.finishReason });
    }
  };

  const events = await context.createNewResumableStream(runRecord.id, () =>
    sseStream(
      new ReadableStream<UIChunk>({
        start(controller) {
          void execute((chunk) => controller.enqueue(chunk))
            .catch((error) => {
              console.error("Chat generation failed", error);
              controller.enqueue({
                type: "error",
                errorText:
                  "Generation was interrupted. You can retry this run.",
              });
            })
            .finally(() => controller.close());
        },
      }),
    ),
  );

  if (!events) return reject(chatUnavailable());
  if (background) {
    // Keep the resumable Redis stream pumping via after(); discard the unused local consumer queue.
    void events.cancel().catch(() => {});
    return {
      response: Response.json({ runId: runRecord.id }, { status: 202 }),
      started: true,
    };
  }
  return { response: streamResponse(events), started: true };
}

/** What one run acts on. */
type Turn = {
  projectId: string;
  userId: string;
  runId: string;
  /** The submitted message: a new or edited user message, or the reply whose questions were answered. */
  lastMessage: ProjectChatMessage;
  regeneratedMessage: (MessageBoundary & { parts?: unknown }) | null;
  editedMessage: MessageBoundary | null;
  /** Where the conversation branches: the regenerated reply or the edited message. */
  branchBoundary?: MessageBoundary;
  continuation: boolean;
};

type Prepared = Awaited<ReturnType<typeof prepareContext>>;

/**
 * The run's context: the stored checkpoint (when it still holds), the stored turns since, and the
 * message to act on. That message is stored with this turn's context, so later turns replay it as sent.
 */
async function prepareContext(
  turn: Turn,
  session: BuildSession,
  signal: AbortSignal,
  logger: RequestTraceLogger,
) {
  const {
    projectId,
    lastMessage,
    regeneratedMessage,
    editedMessage,
    branchBoundary,
    continuation,
  } = turn;
  const expectedRevisionId = await ensureProjectBaseline(projectId, signal);
  const baseRevisionId = regeneratedMessage
    ? ((await getRevisionBeforeMessage(projectId, regeneratedMessage)) ??
      expectedRevisionId)
    : expectedRevisionId;

  const checkpoint = await prisma.projectContextCheckpoint.findUnique({
    where: { projectId },
    select: {
      throughMessageId: true,
      checkpointMessages: true,
      throughMessage: { select: { id: true, createdAt: true } },
    },
  });
  // A continuation rewrites the checkpointed reply's ending, and a branch before it replaces it.
  const usable =
    checkpoint &&
    (!continuation || checkpoint.throughMessageId !== lastMessage.id) &&
    checkpointCanSeedGeneration(checkpoint.throughMessage, branchBoundary)
      ? checkpoint
      : null;
  const checkpointMessages = usable
    ? (usable.checkpointMessages as unknown as ModelMessage[])
    : null;
  const seed =
    checkpointMessages &&
    (await projectAssets(projectId).available(assetIdsIn(checkpointMessages)))
      ? checkpointMessages
      : null;
  const rows = await getStoredMessages(projectId, {
    before: branchBoundary,
    after: seed ? usable!.throughMessage : undefined,
  });

  // The user message this run answers: the one just sent or edited, or the one before a regenerated reply.
  const runUser = continuation
    ? null
    : editedMessage || lastMessage.role === "user"
      ? lastMessage
      : (() => {
          const row = rows.findLast(
            ({ role }) => role === ChatMessageRole.USER,
          );
          return row
            ? ({
                id: row.id,
                role: "user",
                parts: row.parts,
                metadata: row.metadata ?? undefined,
              } as ProjectChatMessage)
            : null;
        })();
  const needsSource = Boolean(runUser?.metadata?.selections?.length);
  const source = await getProjectRevisionFiles(
    projectId,
    baseRevisionId,
    needsSource ? undefined : [DESIGN_STATE_PATH],
  );
  const savedDesign = readDesignState(source.files);
  // Edits keep the existing design contract. A redesign replaces it when the agent calls designSite.
  session.appliedDirection = savedDesign?.direction ?? null;

  const messages: ModelMessage[] = [...(seed ?? [])];
  let storedModelParts: ModelMessage[] = [];
  if (continuation) {
    const last = rows.at(-1);
    if (last?.id !== lastMessage.id)
      throw new Error("The questionnaire is no longer the latest message.");
    for (const row of rows.slice(0, -1))
      messages.push(...rowModelMessages(row));
    storedModelParts = rowModelMessages(last);
    const answers = answeredQuestions(storedModelParts, lastMessage.parts);
    if (answers) storedModelParts = [...storedModelParts, answers];
    messages.push(...storedModelParts);
  } else {
    const replaced = regeneratedMessage
      ? replacedDesign(regeneratedMessage.parts)
      : null;
    const contextNote = turnContext({
      paths: source.paths,
      designed: Boolean(savedDesign),
      replaced: replaced && {
        focus: replaced.focus,
        screenshotAssetId: replaced.screenshot
          ? getAssetIdFromUrl(replaced.screenshot)
          : null,
      },
    });
    const runUserMessages = runUser
      ? [contextNote, userModelMessage(runUser, source.files)]
      : [contextNote];
    for (const row of rows) {
      if (row.id !== runUser?.id) messages.push(...rowModelMessages(row));
    }
    messages.push(...runUserMessages);
    if (runUser) {
      await prisma.chatMessage.update({
        where: { id: runUser.id },
        data: {
          modelParts: runUserMessages as unknown as Prisma.InputJsonValue,
        },
      });
    }
  }

  const latestUser =
    runUser ??
    [...rows].reverse().find(({ role }) => role === ChatMessageRole.USER);
  const requiredAssetIds = latestUser
    ? messageAssetIds([{ parts: latestUser.parts } as ProjectChatMessage])
    : [];
  await prepareProjectRuntime(
    projectId,
    {
      revisionId: baseRevisionId,
      ...(needsSource ? { files: source.files } : {}),
    },
    signal,
  );
  await logger.write("generation.prepared", {
    baseRevisionId,
    messageCount: messages.length,
  });
  return {
    baseRevisionId,
    expectedRevisionId,
    messages,
    storedModelParts,
    requiredAssetIds,
  };
}

/** Commits the run: its revision, its reply (the parts the chat shows and the model items it replays), and the checkpoint. */
async function saveTurn({
  turn,
  prepared,
  outcome,
  changedPaths,
  responseId,
  parts,
  activity,
  signal,
}: {
  turn: Turn;
  prepared: Prepared;
  outcome: AgentOutcome;
  changedPaths: string[];
  responseId: string;
  parts: UIPart[];
  activity: ActivityMarker;
  signal: AbortSignal;
}) {
  const {
    projectId,
    userId,
    runId,
    regeneratedMessage,
    branchBoundary,
    continuation,
    lastMessage,
  } = turn;
  const { baseRevisionId, expectedRevisionId } = prepared;
  const publish = changedPaths.length
    ? await prepareProjectRevision({
        projectId,
        expectedRevisionId,
        parentRevisionId: baseRevisionId,
        files: await captureProjectSourceSnapshot(projectId, signal),
        authorType: "AGENT",
      })
    : null;
  const checkpoint =
    outcome.compacted && outcome.completedStep
      ? checkpointForStorage(outcome.finalMessages)
      : null;

  return prisma.$transaction(async (tx) => {
    signal.throwIfAborted();
    const committed = await tx.chatRun.updateMany({
      where: { id: runId, ...activeChatRunFilter(), stopRequestedAt: null },
      data: { status: "COMMITTED", leaseExpiresAt: null },
    });
    if (committed.count !== 1) throw new Error("The run has already ended.");
    if (!continuation) await chargeGeneration(tx, userId, runId);
    const revisionId = publish ? (await publish(tx)).id : baseRevisionId;
    if (!publish)
      await publishProjectHead(tx, projectId, expectedRevisionId, revisionId);
    if (regeneratedMessage)
      await deleteMessageBranch(tx, projectId, regeneratedMessage, true);
    const finishedAt = new Date();
    const data = {
      revisionId,
      parts: parts.map((part) =>
        part.type === "data-activity" && part.id === activity.id
          ? {
              ...part,
              data: { ...activity.data, finishedAt: finishedAt.getTime() },
            }
          : part,
      ) as unknown as Prisma.InputJsonValue,
      modelParts: [
        ...prepared.storedModelParts,
        ...outcome.responseMessages,
      ] as unknown as Prisma.InputJsonValue,
    };
    if (continuation) {
      await tx.chatMessage.update({
        where: {
          id: lastMessage.id,
          projectId,
          role: ChatMessageRole.ASSISTANT,
        },
        data,
      });
    } else {
      await tx.chatMessage.create({
        data: {
          projectId,
          id: responseId,
          role: ChatMessageRole.ASSISTANT,
          ...data,
        },
      });
    }
    if (checkpoint) {
      const stored = {
        throughMessageId: responseId,
        checkpointMessages:
          checkpoint.checkpointMessages as unknown as Prisma.InputJsonValue,
        retainedAssetIds: checkpoint.retainedAssetIds,
      };
      await tx.projectContextCheckpoint.upsert({
        where: { projectId },
        create: { projectId, ...stored },
        update: stored,
      });
    } else if (branchBoundary || continuation) {
      await tx.projectContextCheckpoint.deleteMany({ where: { projectId } });
    }
    await tx.chatRun.update({
      where: { id: runId },
      data: {
        resultRevisionId: revisionId,
        responseMessageId: responseId,
        finishedAt,
        submission: Prisma.DbNull,
      },
    });
    return { revisionId, finishedAt: finishedAt.getTime() };
  });
}
