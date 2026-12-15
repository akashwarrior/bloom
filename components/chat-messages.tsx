import type { UserInputResponse } from "@/ai/tools/request-user-input";
import type { FileUIPart } from "ai";
import type {
  FailedChatRun,
  ProjectChatMessage as ChatMessage,
} from "@/lib/project-chat/protocol";
import Image from "next/image";
import {
  memo,
  useCallback,
  useEffect,
  useRef,
  useState,
  type SubmitEvent,
} from "react";
import {
  AlertOctagonIcon,
  CircleCheckIcon,
  CopyIcon,
  FileIcon,
  LoaderCircleIcon,
  MousePointerClickIcon,
  PencilIcon,
  RefreshCcwIcon,
  TrashIcon,
} from "lucide-react";
import { ChatRunActivity } from "./chat-run-activity";
import { MessageImages } from "./message-images";
import {
  getActivityDetails,
  activityDetails,
} from "@/lib/project-chat/activity";
import { Streamdown, type StreamdownProps } from "streamdown";
import { toast } from "sonner";

import { BloomLogo } from "@/components/brand";
import {
  Attachment,
  AttachmentContent,
  AttachmentDescription,
  AttachmentGroup,
  AttachmentMedia,
  AttachmentTitle,
  AttachmentTrigger,
} from "@/components/ui/attachment";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { Button } from "@/components/ui/button";
import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from "@/components/ui/collapsible";
import {
  Empty,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
} from "@/components/ui/empty";
import {
  MessageScroller,
  MessageScrollerButton,
  MessageScrollerContent,
  MessageScrollerItem,
  MessageScrollerProvider,
  MessageScrollerViewport,
} from "@/components/ui/message-scroller";
import {
  Questionnaire,
  QuestionnaireActions,
  QuestionnaireChoice,
  QuestionnaireChoiceDescription,
  QuestionnaireChoices,
  QuestionnaireError,
  QuestionnaireInput,
  QuestionnaireItem,
  QuestionnaireNext,
  QuestionnairePrevious,
  QuestionnaireProgress,
  QuestionnaireSubmit,
  QuestionnaireTitle,
} from "@/components/ui/questionnaire";
import { cn } from "@/lib/utils";
import {
  getMessageFiles,
  getMessageText,
  isImageMediaType,
} from "@/lib/project-chat/message";
import { selectionKey, selectionLabel } from "@/lib/design-mode/selection";

function Markdown(props: StreamdownProps) {
  return (
    <Streamdown
      controls={{
        table: false,
        code: false,
        mermaid: false,
      }}
      {...props}
    />
  );
}

type ChatMessagePart = ChatMessage["parts"][number];
type FilePart = Extract<ChatMessagePart, FileUIPart>;
type UserInputPart = Extract<
  ChatMessagePart,
  { type: "tool-requestUserInput" }
>;

type ChatMessagesProps = {
  projectId: string;
  failedRuns: FailedChatRun[];
  messages: ChatMessage[];
  busy: boolean;
  editingMessageId: string | null;
  onDelete: (messageId: string) => Promise<void>;
  onEdit: (message: ChatMessage) => void;
  onRegenerate: ({ messageId }: { messageId: string }) => Promise<void>;
  onSubmitUserInput: (
    toolCallId: string,
    output: UserInputResponse,
  ) => void | PromiseLike<void>;
};

/** A user message, cut to six lines with a toggle when it runs longer. */
function UserText({ text }: { text: string }) {
  const body = useRef<HTMLDivElement>(null);
  const [expanded, setExpanded] = useState(false);
  const [overflows, setOverflows] = useState(false);

  useEffect(() => {
    const node = body.current;
    if (!node || expanded) return;
    // The message list skips rendering messages out of view; measure only rendered text.
    const observer = new ResizeObserver(() => {
      if (node.checkVisibility({ contentVisibilityAuto: true }))
        setOverflows(node.scrollHeight > node.clientHeight + 1);
    });
    observer.observe(node);
    return () => observer.disconnect();
  }, [expanded, text]);

  return (
    <>
      <div ref={body} className={cn(!expanded && "line-clamp-6")}>
        {text}
      </div>
      {(overflows || expanded) && (
        <button
          type="button"
          aria-expanded={expanded}
          onClick={() => setExpanded(!expanded)}
          className="mt-1.5 self-start text-xs font-medium text-primary underline-offset-4 hover:underline"
        >
          {expanded ? "Show less" : "Show more"}
        </button>
      )}
    </>
  );
}

type MessageAttachmentProps = {
  part: FilePart;
  compact?: boolean;
  editing?: boolean;
};

const MessageAttachment = memo(function MessageAttachment({
  part,
  compact = false,
  editing = false,
}: MessageAttachmentProps) {
  const filename = part.filename || "Attachment";
  const isImage = isImageMediaType(part.mediaType);

  return (
    <Attachment
      {...(compact ? { size: "sm" as const } : {})}
      className={cn(
        compact ? "w-64" : "max-w-40",
        editing && "ring-2 ring-primary ring-offset-2 ring-offset-background",
      )}
    >
      <AttachmentMedia variant={isImage ? "image" : "icon"}>
        {isImage ? (
          <Image
            src={part.url}
            alt={filename}
            fill
            unoptimized
            sizes={compact ? "32px" : "40px"}
            className="size-full object-cover"
          />
        ) : (
          <FileIcon />
        )}
      </AttachmentMedia>

      <AttachmentContent>
        <AttachmentTitle>{filename}</AttachmentTitle>
        <AttachmentDescription>{part.mediaType}</AttachmentDescription>
      </AttachmentContent>

      <AttachmentTrigger
        render={
          <a
            href={part.url}
            download={part.filename}
            target="_blank"
            rel="noopener noreferrer"
            aria-label={`Open ${filename}`}
          />
        }
      />
    </Attachment>
  );
});

type MessageActionsProps = {
  message: ChatMessage;
  busy: boolean;
  onCopy: (message: ChatMessage) => Promise<void>;
  onDelete: (messageId: string) => void;
  onEdit: (message: ChatMessage) => void;
  onRegenerate: (messageId: string) => Promise<void>;
};

function MessageActions({
  message,
  busy,
  onCopy,
  onDelete,
  onEdit,
  onRegenerate,
}: MessageActionsProps) {
  return (
    <div
      className={cn(
        "flex max-w-full items-center text-xs font-medium text-muted-foreground",
        message.role === "user" &&
          "opacity-100 transition-opacity sm:opacity-0 sm:group-hover:opacity-100 sm:group-focus-within:opacity-100",
      )}
    >
      <Button
        type="button"
        size="icon-sm"
        variant="ghost"
        aria-label="Copy message"
        onClick={() => void onCopy(message)}
      >
        <CopyIcon />
      </Button>

      {message.role === "user" ? (
        <>
          <Button
            type="button"
            size="icon-sm"
            variant="ghost"
            aria-label="Delete message"
            disabled={busy}
            onClick={() => onDelete(message.id)}
          >
            <TrashIcon />
          </Button>

          <Button
            type="button"
            size="icon-sm"
            variant="ghost"
            aria-label="Edit message"
            disabled={busy}
            onClick={() => onEdit(message)}
          >
            <PencilIcon />
          </Button>
        </>
      ) : (
        <Button
          type="button"
          size="icon-sm"
          variant="ghost"
          aria-label="Regenerate response"
          disabled={busy}
          onClick={() => void onRegenerate(message.id)}
        >
          <RefreshCcwIcon />
        </Button>
      )}
    </div>
  );
}

type AssistantMessagePartProps = {
  part: ChatMessagePart;
  busy: boolean;
  onSubmitUserInput: (
    toolCallId: string,
    output: UserInputResponse,
  ) => void | PromiseLike<void>;
};

const UserInputRequest = memo(function UserInputRequest({
  part,
  busy,
  onSubmit,
}: {
  part: UserInputPart;
  busy: boolean;
  onSubmit: (
    toolCallId: string,
    output: UserInputResponse,
  ) => void | PromiseLike<void>;
}) {
  const [submitting, setSubmitting] = useState(false);

  if (part.state === "output-available") {
    return (
      <Collapsible defaultOpen className="my-1 text-xs">
        <CollapsibleTrigger className="flex items-center gap-2 text-muted-foreground transition-colors hover:text-foreground">
          <CircleCheckIcon className="size-3.5 shrink-0" />
          <span>Answered the agent’s questions</span>
        </CollapsibleTrigger>
        <CollapsibleContent className="mt-1.5 space-y-1 pl-5.5 text-xs">
          {part.output.answers.map((answer) => {
            const question = part.input.questions.find(
              (item) => item.id === answer.questionId,
            );
            const option = question?.options?.find(
              (item) => item.id === answer.selectedOptionId,
            );
            return (
              <p key={answer.questionId}>
                <span className="text-muted-foreground">
                  {question?.header || answer.questionId}:
                </span>{" "}
                <span className="text-foreground">
                  {answer.text || option?.label || answer.selectedOptionId}
                </span>
              </p>
            );
          })}
        </CollapsibleContent>
      </Collapsible>
    );
  }

  if (part.state === "output-error" || part.state === "output-denied") {
    return (
      <div className="my-1 flex items-center gap-2 text-xs text-destructive">
        <AlertOctagonIcon className="size-3.5 shrink-0" />
        <span>Could not submit the answer</span>
      </div>
    );
  }

  if (part.state !== "input-available") {
    return (
      <div className="my-1 flex items-center gap-2 text-xs text-muted-foreground">
        <LoaderCircleIcon className="size-3.5 shrink-0 animate-spin text-primary" />
        <span>Preparing a question</span>
      </div>
    );
  }

  const questions = part.input.questions;
  const disabled = submitting || busy;
  const items = questions.map((question) => ({
    name: question.id,
    required: true,
    choices: question.options?.map((option) => ({
      value: option.id,
      disabled,
    })),
  }));

  const submit = async (event: SubmitEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (disabled) return;

    const form = event.currentTarget;
    const values = new FormData(form);
    const selected = new Map(
      Array.from(
        form.querySelectorAll<HTMLInputElement>('input[type="radio"]:checked'),
        ({ name, value }) => [name, value] as const,
      ),
    );
    const answers = questions.flatMap<UserInputResponse["answers"][number]>(
      (question) => {
        // Native form values share a name for choices and freeform answers.
        const selectedOptionId = selected.get(question.id);
        if (
          selectedOptionId &&
          question.options?.some(({ id }) => id === selectedOptionId)
        ) {
          return [{ questionId: question.id, selectedOptionId }];
        }
        const value = values.get(question.id);
        const text = typeof value === "string" ? value.trim() : "";
        return question.allowFreeText && text
          ? [{ questionId: question.id, text }]
          : [];
      },
    );
    if (answers.length !== questions.length) return;

    setSubmitting(true);
    try {
      await onSubmit(part.toolCallId, { answers });
    } catch (error) {
      toast.error(
        error instanceof Error ? error.message : "Failed to submit answer",
      );
      setSubmitting(false);
    }
  };

  return (
    <Questionnaire
      items={items}
      aria-label="Bloom’s questions"
      aria-busy={submitting}
      className="my-2 rounded-xl border bg-muted/30 p-3"
      onSubmit={submit}
    >
      {questions.length > 1 && <QuestionnaireProgress />}
      {questions.map((question) => (
        <QuestionnaireItem key={question.id} name={question.id} required>
          <QuestionnaireTitle>
            <span className="mb-1 block text-xs text-muted-foreground">
              {question.header}
            </span>
            {question.question}
          </QuestionnaireTitle>
          <QuestionnaireChoices>
            {question.options?.map((option) => (
              <QuestionnaireChoice
                key={option.id}
                value={option.id}
                disabled={disabled}
              >
                <span className="font-medium">{option.label}</span>
                {option.description && (
                  <QuestionnaireChoiceDescription>
                    {option.description}
                  </QuestionnaireChoiceDescription>
                )}
              </QuestionnaireChoice>
            ))}
            {question.allowFreeText && (
              <QuestionnaireInput
                aria-label={`${question.header} answer`}
                placeholder={
                  question.options?.length
                    ? "Or type another answer…"
                    : "Your answer…"
                }
                maxLength={2_000}
                disabled={disabled}
              />
            )}
          </QuestionnaireChoices>
          <QuestionnaireError />
        </QuestionnaireItem>
      ))}
      <QuestionnaireActions>
        <QuestionnairePrevious disabled={disabled} />
        <QuestionnaireNext disabled={disabled} />
        <QuestionnaireSubmit disabled={disabled}>
          {submitting ? "Submitting…" : "Continue"}
        </QuestionnaireSubmit>
      </QuestionnaireActions>
    </Questionnaire>
  );
});

const AssistantMessagePart = memo(function AssistantMessagePart({
  part,
  busy,
  onSubmitUserInput,
}: AssistantMessagePartProps) {
  if (part.type === "text") {
    return (
      <div className="ml-1 text-sm leading-relaxed wrap-break-word text-foreground/90">
        <Markdown
          className="space-y-2.5"
          mode={part.state === "streaming" ? "streaming" : "static"}
        >
          {part.text}
        </Markdown>
      </div>
    );
  }

  if (part.type === "tool-requestUserInput") {
    return (
      <UserInputRequest part={part} busy={busy} onSubmit={onSubmitUserInput} />
    );
  }

  return null;
});

type ChatMessageItemProps = {
  projectId: string;
  message: ChatMessage;
  busy: boolean;
  editing: boolean;
  showActions: boolean;
  onCopy: (message: ChatMessage) => Promise<void>;
  onDelete: (messageId: string) => void;
  onEdit: (message: ChatMessage) => void;
  onRegenerate: (messageId: string) => Promise<void>;
  onSubmitUserInput: (
    toolCallId: string,
    output: UserInputResponse,
  ) => void | PromiseLike<void>;
};

const ChatMessageItem = memo(function ChatMessageItem({
  projectId,
  message,
  busy,
  editing,
  showActions,
  onCopy,
  onDelete,
  onEdit,
  onRegenerate,
  onSubmitUserInput,
}: ChatMessageItemProps) {
  const isUserMessage = message.role === "user";
  const attachments = isUserMessage ? getMessageFiles(message) : [];
  const images = attachments.filter((part) => isImageMediaType(part.mediaType));
  const files = images.length
    ? attachments.filter((part) => !isImageMediaType(part.mediaType))
    : attachments;
  const text = isUserMessage ? getMessageText(message) : "";
  const selections = isUserMessage ? (message.metadata?.selections ?? []) : [];
  const details = activityDetails(message.parts);

  return (
    <div
      className={cn(
        "group relative flex flex-col w-full gap-2 text-sm",
        isUserMessage && "items-end gap-0.75 pt-2",
      )}
    >
      {isUserMessage ? (
        <>
          {images.length > 0 && (
            <MessageImages images={images} editing={editing} />
          )}
          {files.length > 0 && (
            <AttachmentGroup className="max-w-full">
              {files.map((part, index) => (
                <MessageAttachment
                  key={`${message.id}:file:${index}`}
                  part={part}
                  editing={editing}
                />
              ))}
            </AttachmentGroup>
          )}

          {selections.length > 0 && (
            <div className="flex max-w-full flex-wrap justify-end gap-1.5">
              {selections.map((selection) => (
                <span
                  key={selectionKey(selection)}
                  title={selection.text || selection.selector}
                  className="inline-flex max-w-56 items-center gap-1 rounded-md bg-primary/10 px-1.5 py-0.5 text-xs font-medium text-primary"
                >
                  <MousePointerClickIcon className="size-3 shrink-0" />
                  <span className="truncate">{selectionLabel(selection)}</span>
                </span>
              ))}
            </div>
          )}

          {text && (
            <div
              className={cn(
                "flex w-fit max-w-11/12 min-w-0 flex-col overflow-hidden rounded-2xl rounded-br-sm bg-muted px-4 py-3 text-sm leading-relaxed whitespace-pre-wrap wrap-break-word text-foreground transition-shadow",
                editing && "bg-accent ring-2 ring-primary ring-inset",
              )}
            >
              <UserText text={text} />
            </div>
          )}
        </>
      ) : (
        message.parts.map((part, index) =>
          part.type === "data-activity" ? (
            <ChatRunActivity
              key={part.data.runId}
              projectId={projectId}
              activity={part.data}
              liveParts={
                part.data.finishedAt === null
                  ? getActivityDetails(message.parts, part.data.runId)
                  : undefined
              }
            />
          ) : details.has(index) ? null : (
            <AssistantMessagePart
              key={
                "toolCallId" in part ? part.toolCallId : `${part.type}:${index}`
              }
              part={part}
              busy={busy}
              onSubmitUserInput={onSubmitUserInput}
            />
          ),
        )
      )}

      {showActions && (
        <MessageActions
          message={message}
          busy={busy}
          onCopy={onCopy}
          onDelete={onDelete}
          onEdit={onEdit}
          onRegenerate={onRegenerate}
        />
      )}
    </div>
  );
});

export const ChatMessages = memo(function ChatMessages({
  projectId,
  failedRuns,
  messages,
  busy,
  editingMessageId,
  onDelete,
  onEdit,
  onRegenerate,
  onSubmitUserInput,
}: ChatMessagesProps) {
  const [deleteId, setDeleteId] = useState<string | null>(null);
  const [isDeleting, setIsDeleting] = useState(false);

  const copyMessage = useCallback(async (message: ChatMessage) => {
    const text = getMessageText(message);

    if (!text) {
      toast.error("This message has no text to copy");
      return;
    }

    try {
      await navigator.clipboard.writeText(text);
      toast.success("Message copied");
    } catch {
      toast.error("Failed to copy message");
    }
  }, []);

  const confirmDelete = useCallback(async () => {
    if (!deleteId || busy || isDeleting) return;

    setIsDeleting(true);
    try {
      await onDelete(deleteId);
      setDeleteId(null);
    } catch (error) {
      toast.error(
        error instanceof Error ? error.message : "Failed to delete message",
      );
    } finally {
      setIsDeleting(false);
    }
  }, [busy, deleteId, isDeleting, onDelete]);

  const regenerateMessage = useCallback(
    async (messageId: string) => {
      if (busy) return;

      try {
        await onRegenerate({ messageId });
      } catch {
        toast.error("Failed to regenerate message");
      }
    },
    [busy, onRegenerate],
  );

  return (
    <>
      {messages.length ? (
        <MessageScrollerProvider
          key={projectId}
          autoScroll
          defaultScrollPosition="end"
        >
          <MessageScroller>
            <MessageScrollerViewport className="scroll-fade-y!">
              <MessageScrollerContent
                aria-busy={busy}
                className="mx-auto w-full max-w-2xl gap-0 px-2.25 pt-3 pb-5 md:px-5 md:pb-3.5"
              >
                {messages.map((message, index) => (
                  <MessageScrollerItem
                    key={message.id}
                    messageId={message.id}
                    scrollAnchor={message.role === "user"}
                  >
                    <ChatMessageItem
                      projectId={projectId}
                      message={message}
                      busy={busy}
                      editing={editingMessageId === message.id}
                      showActions={!busy || index !== messages.length - 1}
                      onCopy={copyMessage}
                      onDelete={setDeleteId}
                      onEdit={onEdit}
                      onRegenerate={regenerateMessage}
                      onSubmitUserInput={onSubmitUserInput}
                    />
                    {failedRuns
                      .filter((run) => run.targetMessageId === message.id)
                      .map((run) => (
                        <div key={run.id} className="my-2">
                          <ChatRunActivity
                            projectId={projectId}
                            activity={{
                              runId: run.id,
                              startedAt: run.startedAt,
                              finishedAt: run.finishedAt,
                            }}
                            outcome={
                              run.status === "STOPPED" ? "Stopped" : "Failed"
                            }
                          />
                          {run.error && (
                            <p className="text-xs text-muted-foreground">
                              {run.error}
                            </p>
                          )}
                        </div>
                      ))}
                  </MessageScrollerItem>
                ))}
              </MessageScrollerContent>
            </MessageScrollerViewport>
            <MessageScrollerButton aria-label="Jump to latest message" />
          </MessageScroller>
        </MessageScrollerProvider>
      ) : (
        <Empty className="p-4">
          <EmptyHeader className="gap-3">
            <EmptyMedia className="mb-0">
              <BloomLogo className="size-10 text-foreground motion-safe:animate-[spin_24s_linear_infinite]" />
            </EmptyMedia>
            <EmptyDescription className="max-w-2/3">
              Describe what you want Bloom to create or change.
            </EmptyDescription>
          </EmptyHeader>
        </Empty>
      )}

      <AlertDialog
        open={deleteId !== null}
        onOpenChange={(open) => {
          if (!open && !isDeleting) setDeleteId(null);
        }}
      >
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Delete this message?</AlertDialogTitle>
            <AlertDialogDescription>
              This message and every message after it will be permanently
              deleted.
            </AlertDialogDescription>
          </AlertDialogHeader>

          <AlertDialogFooter>
            <AlertDialogCancel disabled={isDeleting}>Cancel</AlertDialogCancel>
            <AlertDialogAction
              variant="destructive"
              disabled={isDeleting}
              onClick={(event) => {
                event.preventDefault();
                void confirmDelete();
              }}
            >
              {isDeleting ? "Deleting..." : "Delete"}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </>
  );
});
