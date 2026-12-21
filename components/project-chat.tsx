"use client";

import type { ElementSelection } from "@/ai/message/metadata";
import type { UserInputResponse } from "@/ai/tools/request-user-input";
import type {
  ChatRun,
  FailedChatRun,
  ProjectChatMessage,
  ProjectChatSnapshot,
} from "@/lib/project-chat/protocol";
import { applyChatBranch, type ChatBranch } from "@/lib/project-chat/branch";
import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { useRouter } from "next/navigation";
import { catchError, type ErrorInfo } from "next/error";
import { useChat } from "@ai-sdk/react";
import { useQueryClient } from "@tanstack/react-query";
import { DefaultChatTransport } from "ai";
import { CircleAlertIcon, RefreshCcwIcon } from "lucide-react";
import { toast } from "sonner";

import { ChatMessages } from "@/components/chat-messages";
import { usePreferences } from "@/components/providers/preferences-provider";
import { Button } from "@/components/ui/button";
import { refreshProject } from "@/lib/projects/query";
import { BILLING_QUERY_KEY, OUT_OF_CREDITS } from "@/lib/billing";
import { ensureResponseOk, jsonRequest, readJsonResponse } from "@/lib/http";
import type { ChatFilePart } from "@/lib/assets";
import {
  discardProjectAsset,
  uploadProjectAssets,
} from "@/lib/projects/uploads.client";
import {
  answeredUserInput,
  getMessageFiles,
  getMessageText,
  type EditingMessage,
} from "@/lib/project-chat/message";
import {
  ELEMENT_SELECTED_EVENT,
  MAX_SELECTIONS,
  SEND_TO_CHAT_EVENT,
  selectionKey,
  type SendToChatDetail,
} from "@/lib/design-mode/selection";
import {
  PromptInputAddButton,
  PromptInputMeter,
} from "@/components/prompt-input/prompt-controls";
import { PromptInputDictation } from "@/components/prompt-input/prompt-dictation";
import {
  PromptInput,
  PromptInputAttachments,
  PromptInputBody,
  PromptInputActions,
  PromptInputQueue,
  PromptInputSelections,
  PromptInputSubmit,
  PromptInputTextarea,
  PromptInputTools,
  type PromptMessage,
} from "@/components/prompt-input/prompt-input";

function playChime() {
  const context = new AudioContext();
  const start = context.currentTime;
  for (const [index, frequency] of [660, 880].entries()) {
    const oscillator = context.createOscillator();
    const gain = context.createGain();
    const at = start + index * 0.12;
    oscillator.type = "sine";
    oscillator.frequency.value = frequency;
    gain.gain.setValueAtTime(0.0001, at);
    gain.gain.exponentialRampToValueAtTime(0.12, at + 0.02);
    gain.gain.exponentialRampToValueAtTime(0.0001, at + 0.4);
    oscillator.connect(gain).connect(context.destination);
    oscillator.start(at);
    oscillator.stop(at + 0.42);
  }
  window.setTimeout(() => void context.close(), 800);
}

/** Tells the user a generation finished: a chime, and a system notification while the tab is hidden. */
function useCompletionAlert() {
  const {
    preferences: { completionSound, completionNotification },
  } = usePreferences();

  return useCallback(
    (title: string, body: string) => {
      if (completionSound) {
        try {
          playChime();
        } catch {
          // Audio can be blocked until the page has had a user gesture.
        }
      }
      if (
        completionNotification &&
        document.hidden &&
        "Notification" in window &&
        Notification.permission === "granted"
      ) {
        try {
          new Notification(title, { body, icon: "/icon.svg" });
        } catch {
          // Some browsers only support notifications through a service worker.
        }
      }
    },
    [completionNotification, completionSound],
  );
}

const ChatSessionErrorBoundary = catchError(function ChatSessionErrorFallback(
  _props: { children?: ReactNode },
  { retry }: ErrorInfo,
) {
  return (
    <div className="flex w-full max-w-2xl flex-1 flex-col items-center justify-center gap-3 p-6 text-center">
      <CircleAlertIcon className="size-6 text-destructive" />
      <div>
        <p className="font-medium">Couldn&apos;t load this chat</p>
        <p className="text-sm text-muted-foreground">
          Check your connection and try again.
        </p>
      </div>
      <Button variant="outline" onClick={retry}>
        <RefreshCcwIcon />
        Try again
      </Button>
    </div>
  );
});

function isFilePart(value: unknown): value is ChatFilePart {
  return (
    typeof value === "object" &&
    value !== null &&
    (value as { type?: unknown }).type === "file" &&
    typeof (value as { url?: unknown }).url === "string" &&
    typeof (value as { mediaType?: unknown }).mediaType === "string"
  );
}

type SubmissionReceipt = {
  id: string;
  accepted: boolean;
  error?: Error;
  onAccepted?: () => void;
};

function projectChatTransport(endpoint: string) {
  let receipt: SubmissionReceipt | undefined;
  let submitted: SubmissionReceipt | undefined;
  let onAccepted: (() => void) | undefined;
  let stopped = false;
  const transport = new DefaultChatTransport<ProjectChatMessage>({
    api: endpoint,
    prepareReconnectToStreamRequest: () => ({ api: `${endpoint}/stream` }),
    prepareSendMessagesRequest: ({ messageId, messages, trigger, body }) => {
      const requestId = crypto.randomUUID();
      receipt = { id: requestId, accepted: false, onAccepted };
      submitted ??= receipt;
      onAccepted = undefined;
      stopped = false;
      return {
        body: body?.retryRunId
          ? { requestId, retryRunId: body.retryRunId }
          : {
              requestId,
              submission: { trigger, messageId, message: messages.at(-1) },
            },
      };
    },
  });
  return {
    transport,
    receipt: () => receipt,
    // The request the composer sent. A request the chat sends by itself afterwards has its own receipt.
    submitted: () => submitted,
    reset(accept?: () => void) {
      receipt = submitted = undefined;
      onAccepted = accept;
    },
    // A stopped run is not continued by the chat itself; the user's next request or answer clears this.
    continues: () => !stopped,
    setStopped(value: boolean) {
      stopped = value;
    },
    accept(requestId: string | undefined) {
      if (!receipt || receipt.id !== requestId || receipt.accepted) return;
      receipt.accepted = true;
      receipt.onAccepted?.();
    },
  };
}

type ProjectChatSessionProps = {
  projectId: string;
  initialChat: ProjectChatSnapshot;
};

/** The transport reports a rejected request with its raw response body as the message. */
function parseChatError(error: Error): { message: string; code?: string } {
  try {
    const body = JSON.parse(error.message) as {
      error?: unknown;
      code?: unknown;
    };
    if (typeof body.error === "string") {
      return {
        message: body.error,
        code: typeof body.code === "string" ? body.code : undefined,
      };
    }
  } catch {
    // Not a JSON error body.
  }
  return { message: error.message || "Chat request failed" };
}

function ProjectChatSession({
  projectId,
  initialChat,
}: ProjectChatSessionProps) {
  const initialActive = initialChat.run?.status === "RUNNING";
  const [editingMessage, setEditingMessage] = useState<EditingMessage | null>(
    null,
  );
  const [failedRuns, setFailedRuns] = useState<FailedChatRun[]>(
    initialChat.failedRuns,
  );
  const [run, setRun] = useState<ChatRun | null>(initialChat.run);
  const [settling, setSettling] = useState(false);
  const [selections, setSelections] = useState<ElementSelection[]>([]);
  const [focusComposer, setFocusComposer] = useState(true);
  const draftSelectionsRef = useRef<ElementSelection[]>([]);
  const activeRunId = useRef<string | null>(
    initialActive ? (initialChat.run?.id ?? null) : null,
  );
  const pendingStop = useRef<string | null>(null);
  const reconciliation = useRef<Promise<ChatRun | null> | null>(null);
  const reconciliationOrder = useRef({ requested: 0, applied: 0 });
  const applyStreamBranch = useRef<((branch: ChatBranch) => void) | null>(null);
  const client = useQueryClient();
  const router = useRouter();
  const alertCompletion = useCompletionAlert();
  const endpoint = `/api/projects/${projectId}/chat`;

  const connection = useMemo(() => projectChatTransport(endpoint), [endpoint]);

  const requestStop = useCallback(
    async (runId: string) => {
      try {
        const response = await fetch(
          `${endpoint}/stop`,
          jsonRequest("POST", { runId }),
        );
        if (response.status === 409) return;
        await ensureResponseOk(response, "Failed to stop run");
      } catch (error) {
        toast.error(
          error instanceof Error ? error.message : "Failed to stop run",
        );
      }
    },
    [endpoint],
  );

  const {
    messages,
    sendMessage,
    status,
    regenerate,
    setMessages,
    addToolOutput,
    resumeStream,
  } = useChat<ProjectChatMessage>({
    id: projectId,
    messages: initialChat.messages ?? [],
    transport: connection.transport,
    resume: initialActive,
    sendAutomaticallyWhen: ({ messages }) =>
      connection.continues() && answeredUserInput(messages),
    onData(part) {
      if (part.type === "data-run") {
        const { branch } = part.data;
        if (branch) {
          const order = reconciliationOrder.current;
          order.applied = ++order.requested;
          applyStreamBranch.current?.(branch);
        }
        activeRunId.current = part.data.id;
        connection.accept(part.data.requestId);
        if (pendingStop.current === part.data.requestId) {
          pendingStop.current = null;
          void requestStop(part.data.id);
        }
      }
    },
    onError(error) {
      const sent = connection.receipt();
      if (sent) sent.error = error;
      const { message, code } = parseChatError(error);
      if (code === OUT_OF_CREDITS) {
        void client.invalidateQueries({ queryKey: BILLING_QUERY_KEY });
        toast.error(message, {
          action: {
            label: "Get credits",
            onClick: () => router.push("/plans"),
          },
        });
      } else {
        toast.error(message);
      }
    },
    onFinish() {
      setSettling(true);
      reconciliation.current = reconcile()
        .then((result) => {
          setSettling(false);
          return result;
        })
        .catch(() => null);
    },
  });

  useLayoutEffect(() => {
    applyStreamBranch.current = (branch) => {
      setMessages((current) => applyChatBranch(current, branch));
      // The attempts made on the message's earlier text went with the edit.
      if (branch.editedMessage)
        setFailedRuns((runs) =>
          runs.filter((run) => run.targetMessageId !== branch.messageId),
        );
    };
    return () => {
      applyStreamBranch.current = null;
    };
  }, [setMessages]);

  const streaming = status === "streaming" || status === "submitted";

  const reconcile = useCallback(
    async (signal?: AbortSignal) => {
      const order = reconciliationOrder.current;
      const sequence = ++order.requested;
      const currentReceipt = connection.receipt();
      const result = await readJsonResponse<ProjectChatSnapshot>(
        await fetch(endpoint, { cache: "no-store", signal }),
        "Failed to check chat status",
      );
      if (
        signal?.aborted ||
        sequence < order.applied ||
        currentReceipt !== connection.receipt()
      )
        return null;
      order.applied = sequence;
      connection.accept(result.run?.requestId);
      if (
        result.run?.id === activeRunId.current &&
        result.run.status !== "RUNNING"
      ) {
        void client.invalidateQueries({ queryKey: BILLING_QUERY_KEY });
        const waiting = result.messages?.at(-1)?.parts.some(
          (part) =>
            part.type === "tool-requestUserInput" && part.state === "input-available",
        );
        if (result.run.status === "COMMITTED" && !waiting) {
          alertCompletion("Bloom finished", "Your project is ready to preview.");
        }
      }
      setRun(result.run);
      setFailedRuns(result.failedRuns);
      activeRunId.current =
        result.run?.status === "RUNNING" ? result.run.id : null;
      if (result.run && pendingStop.current === result.run.requestId) {
        pendingStop.current = null;
        if (result.run.status === "RUNNING") void requestStop(result.run.id);
      }
      if (result.messages) {
        setMessages(result.messages);
        void refreshProject(client, projectId);
      }
      return result.run;
    },
    [
      alertCompletion,
      client,
      connection,
      endpoint,
      projectId,
      requestStop,
      setMessages,
    ],
  );

  useEffect(() => {
    if (streaming || (!settling && run?.status !== "RUNNING")) return;
    const controller = new AbortController();
    const check = async () => {
      try {
        const current = await reconcile(controller.signal);
        if (controller.signal.aborted) return;
        setSettling(false);
        if (current?.status === "RUNNING") await resumeStream();
      } catch {
        // Keep checking when there is no stream and the status request fails.
      }
      if (!controller.signal.aborted) timer = window.setTimeout(check, 2_000);
    };
    let timer = window.setTimeout(check, 2_000);
    return () => {
      controller.abort();
      window.clearTimeout(timer);
    };
  }, [reconcile, resumeStream, run?.status, settling, streaming]);

  const stopRun = async () => {
    connection.setStopped(true);
    if (activeRunId.current) return requestStop(activeRunId.current);
    const sent = connection.receipt();
    if (sent && !sent.accepted && !sent.error) {
      pendingStop.current = sent.id;
      return;
    }
    const current = await reconcile().catch(() => null);
    if (current?.status === "RUNNING") await requestStop(current.id);
  };

  const busy = streaming || settling || run?.status === "RUNNING";
  const retryRun = async () => {
    if (!run?.canRetry || busy) return;
    await sendMessage(undefined, { body: { retryRunId: run.id } });
  };

  useEffect(() => {
    function onSendToChat(event: Event) {
      const { text, selections } = (event as CustomEvent<SendToChatDetail>)
        .detail;
      if (busy) {
        toast.info("Bloom is still working. Try again when it finishes.");
        return;
      }
      sendMessage({ text, metadata: { selections } });
    }

    window.addEventListener(SEND_TO_CHAT_EVENT, onSendToChat);
    return () => window.removeEventListener(SEND_TO_CHAT_EVENT, onSendToChat);
  }, [busy, sendMessage]);

  useEffect(() => {
    function onElementSelected(event: Event) {
      const selection = (event as CustomEvent<ElementSelection>).detail;
      if (!selection) return;

      setSelections((current) => {
        const key = selectionKey(selection);
        if (current.some((item) => selectionKey(item) === key)) {
          return current;
        }
        return [...current, selection].slice(-MAX_SELECTIONS);
      });
    }

    window.addEventListener(ELEMENT_SELECTED_EVENT, onElementSelected);
    return () =>
      window.removeEventListener(ELEMENT_SELECTED_EVENT, onElementSelected);
  }, []);

  const startEditingMessage = useCallback(
    (message: ProjectChatMessage) => {
      if (!editingMessage) {
        draftSelectionsRef.current = selections;
      }
      setFocusComposer(false);
      setEditingMessage({
        id: message.id,
        text: getMessageText(message),
        files: getMessageFiles(message),
        ...(message.metadata ? { metadata: message.metadata } : {}),
      });
      setSelections(message.metadata?.selections ?? []);
    },
    [editingMessage, selections],
  );

  const cancelEditingMessage = useCallback(() => {
    setEditingMessage(null);
    setSelections(draftSelectionsRef.current);
    setFocusComposer(true);
  }, []);

  const deleteMessage = useCallback(
    async (messageId: string) => {
      const response = await fetch(
        `/api/projects/${projectId}/chat/messages/${encodeURIComponent(messageId)}`,
        { method: "DELETE" },
      );

      await ensureResponseOk(response, "Failed to delete message");

      const deleteIndex = messages.findIndex(
        (message) => message.id === messageId,
      );

      if (deleteIndex !== -1) {
        const removedIds = new Set(
          messages.slice(deleteIndex).map(({ id }) => id),
        );

        const remaining = messages.slice(0, deleteIndex);
        setMessages(remaining);
        if (editingMessage && removedIds.has(editingMessage.id)) {
          cancelEditingMessage();
        }
      }

      void refreshProject(client, projectId);
      setRun(null);
      toast.success("Message deleted");
    },
    [
      cancelEditingMessage,
      client,
      editingMessage,
      messages,
      projectId,
      setMessages,
    ],
  );

  const upload = useCallback(
    async (
      file: File,
      {
        signal,
        onProgress,
      }: { signal: AbortSignal; onProgress: (progress: number) => void },
    ) => {
      const [part] = await uploadProjectAssets(projectId, [file], {
        signal,
        onProgress,
      });
      return part;
    },
    [projectId],
  );

  const discard = useCallback(
    (entry: { result?: unknown }) => {
      if (!isFilePart(entry.result)) return;
      void discardProjectAsset(projectId, entry.result).catch(() => undefined);
    },
    [projectId],
  );

  const send = async ({
    text,
    files,
    selections: messageSelections,
  }: PromptMessage) => {
    const parts = files.flatMap((file) =>
      isFilePart(file.result) ? [file.result] : [],
    );
    const fileParts = parts.length > 0 ? { files: parts } : {};
    const selected = messageSelections ?? [];
    const metadata =
      selected.length > 0
        ? { ...(editingMessage?.metadata ?? {}), selections: selected }
        : editingMessage?.metadata?.selections
          ? { selections: undefined }
          : undefined;
    const metadataPart = metadata ? { metadata } : {};

    connection.reset(editingMessage ? cancelEditingMessage : undefined);
    reconciliation.current = null;
    await sendMessage({
      text,
      ...fileParts,
      ...(editingMessage ? { messageId: editingMessage.id } : {}),
      ...metadataPart,
    });
    await reconciliation.current;
    const sent = connection.submitted();
    if (!sent?.accepted && sent?.error) throw sent.error;
  };

  return (
    <>
      <ChatMessages
        projectId={projectId}
        failedRuns={failedRuns}
        messages={messages}
        busy={busy}
        editingMessageId={editingMessage?.id ?? null}
        onDelete={deleteMessage}
        onEdit={startEditingMessage}
        onRegenerate={regenerate}
        onSubmitUserInput={(toolCallId, output: UserInputResponse) => {
          connection.setStopped(false);
          return addToolOutput({
            tool: "requestUserInput",
            toolCallId,
            output,
          });
        }}
      />

      <div
        key="composer"
        className="mx-auto w-full max-w-3xl px-4 pb-3"
        onKeyDown={(event) => {
          if (
            event.key !== "Escape" ||
            event.defaultPrevented ||
            event.repeat ||
            event.nativeEvent.isComposing ||
            event.nativeEvent.keyCode === 229 ||
            !event.currentTarget.contains(event.target as Node) ||
            event.currentTarget.querySelector("[data-dictating]")
          )
            return;
          if (!busy && !editingMessage) return;
          event.preventDefault();
          if (busy) void stopRun();
          else cancelEditingMessage();
        }}
      >
        {settling && !streaming && (
          <p role="status" className="mb-2 px-3 text-xs text-muted-foreground">
            Checking whether the run was saved…
          </p>
        )}
        {run?.canRetry && !busy && (
          <div className="mb-2 flex items-center justify-between gap-3 rounded-lg bg-muted/60 px-3 py-1.5 text-xs">
            <span>{run.error}</span>
            <Button
              type="button"
              size="xs"
              variant="outline"
              onClick={() => void retryRun()}
            >
              Retry run
            </Button>
          </div>
        )}
        {editingMessage ? (
          <div className="mb-2 flex items-center justify-between gap-3 rounded-lg bg-muted/60 px-3 py-1.5 text-xs text-muted-foreground">
            <span>Editing message</span>
            <Button
              type="button"
              size="xs"
              variant="ghost"
              disabled={busy}
              onClick={cancelEditingMessage}
            >
              Cancel
            </Button>
          </div>
        ) : null}

        <PromptInput
          key={editingMessage?.id ?? "new"}
          status={busy && !streaming ? "submitted" : status}
          onStop={() => void stopRun()}
          onSubmit={send}
          defaultValue={editingMessage?.text ?? ""}
          initialFiles={editingMessage?.files}
          upload={upload}
          onDiscard={discard}
          selections={selections}
          onSelectionsChange={setSelections}
          maxLength={8000}
          draftKey={editingMessage ? undefined : projectId}
        >
          <PromptInputQueue />
          <PromptInputSelections />

          <PromptInputBody>
            <PromptInputAttachments />

            <PromptInputTools>
              <PromptInputAddButton />
            </PromptInputTools>

            <PromptInputTextarea
              autoFocus={editingMessage !== null || focusComposer}
              placeholder={
                editingMessage
                  ? "Edit your message"
                  : "Describe what you want to generate"
              }
            />

            <PromptInputActions>
              <PromptInputMeter />
              <PromptInputDictation />
              <PromptInputSubmit />
            </PromptInputActions>
          </PromptInputBody>
        </PromptInput>
      </div>
    </>
  );
}

export function ProjectConversation(props: ProjectChatSessionProps) {
  return (
    <ChatSessionErrorBoundary>
      <ProjectChatSession {...props} />
    </ChatSessionErrorBoundary>
  );
}
