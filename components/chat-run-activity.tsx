"use client";

import { useQuery } from "@tanstack/react-query";
import { Children, useEffect, useState, type ReactNode } from "react";
import {
  BookOpen,
  Brain,
  ChevronRight,
  CircleAlert,
  CircleCheck,
  FilePenLine,
  Files,
  FolderSearch,
  Globe,
  ImageIcon,
  Layers,
  LayoutTemplate,
  LoaderCircle,
  MessageSquareText,
  MonitorSmartphone,
  Palette,
  Search,
  Terminal,
  Wrench,
  type LucideIcon,
} from "lucide-react";
import { Bud } from "@/components/brand";
import { MessageImages } from "@/components/message-images";
import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from "@/components/ui/collapsible";
import { Skeleton } from "@/components/ui/skeleton";
import { STATUS } from "@/ai/message/data-part";
import { readJsonResponse } from "@/lib/http";
import type { ActivityMarker, ChatPart } from "@/lib/project-chat/activity";
import { cn } from "@/lib/utils";

type ToolPart = Extract<ChatPart, { toolCallId: string }>;
type Progress = { processed: number; total: number };

function duration(milliseconds: number) {
  const seconds = Math.max(0, Math.floor(milliseconds / 1000));

  return (
    (seconds >= 60 ? Math.floor(seconds / 60) + "m " : "") +
    (seconds % 60) +
    "s"
  );
}

const count = (n: number, noun: string) => `${n} ${noun}${n === 1 ? "" : "s"}`;

/** One entry in a run's activity: an icon, what happened, and the details when there are any. */
function Step({
  icon: Icon,
  title,
  meta,
  running,
  failed,
  wrap,
  children,
}: {
  icon: LucideIcon;
  title: ReactNode;
  meta?: string;
  running?: boolean;
  failed?: boolean;
  /** Lets a long title wrap instead of truncating, for the agent's own notes. */
  wrap?: boolean;
  children?: ReactNode;
}) {
  const line = (
    <>
      {failed ? (
        <CircleAlert className="mt-0.5 size-3.75 shrink-0" />
      ) : running ? (
        <LoaderCircle className="mt-0.5 size-3.75 shrink-0 motion-safe:animate-spin" />
      ) : (
        <Icon className="mt-0.5 size-3.75 shrink-0" strokeWidth={1.75} />
      )}
      <span className={cn("min-w-0 flex-1", !wrap && "truncate")}>{title}</span>
      {meta && (
        <small className="shrink-0 text-xs text-muted-foreground tabular-nums">
          {meta}
        </small>
      )}
    </>
  );
  const row =
    "flex min-h-8.5 w-full min-w-0 items-start gap-2.25 rounded-lg px-1.75 py-1.75 text-left";
  const tone = failed
    ? "text-destructive"
    : running
      ? "text-primary"
      : "text-foreground/80";
  if (!Children.toArray(children).length)
    return <div className={cn(row, tone)}>{line}</div>;
  return (
    <Collapsible className={tone}>
      <CollapsibleTrigger
        className={cn(
          row,
          "group hover:bg-muted focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-primary",
        )}
      >
        {line}
        <ChevronRight className="mt-0.5 size-3.5 shrink-0 text-muted-foreground transition-transform group-data-panel-open:rotate-90" />
      </CollapsibleTrigger>
      <CollapsibleContent className="grid gap-1.5 pt-0.5 pr-2 pb-2 pl-8 text-xs whitespace-pre-wrap text-muted-foreground">
        {children}
      </CollapsibleContent>
    </Collapsible>
  );
}

const Code = ({ children }: { children: ReactNode }) => (
  <code className="font-mono">{children}</code>
);

function failureOf(part: ToolPart) {
  if (part.state === "output-error") return part.errorText;
  if (part.state === "output-denied") return "Declined";
  const output: unknown =
    part.state === "output-available" ? part.output : null;
  if (output && typeof output === "object" && "error" in output) {
    const error = output.error;
    return error && typeof error === "object" && "message" in error
      ? String(error.message)
      : String(error);
  }
  return null;
}

function ToolStep({ part, progress }: { part: ToolPart; progress?: Progress }) {
  const running =
    part.state === "input-streaming" || part.state === "input-available";
  const failure = failureOf(part);
  const failed = Boolean(failure);
  const done = (verb: [string, string]) => (running ? verb[0] : verb[1]);

  switch (part.type) {
    case "tool-listFiles": {
      const files =
        part.output && "files" in part.output ? part.output.files : [];
      return (
        <Step
          icon={FolderSearch}
          running={running}
          failed={failed}
          title={
            running
              ? "Exploring the project"
              : `Found ${count(files.length, "file")}`
          }
        >
          {failure ??
            files.map((file) => <Code key={file.path}>{file.path}</Code>)}
        </Step>
      );
    }
    case "tool-readFiles": {
      const files = part.input?.files ?? [];
      return (
        <Step
          icon={Files}
          running={running}
          failed={failed}
          title={`${done(["Reading", "Read"])} ${files.length ? count(files.length, "file") : "project files"}`}
        >
          {failure ?? files.map((file, i) => <Code key={i}>{file?.path}</Code>)}
        </Step>
      );
    }
    case "tool-searchCode":
      return (
        <Step
          icon={Search}
          running={running}
          failed={failed}
          title={`${done(["Searching", "Searched"])} the code${part.input?.query ? ` for “${part.input.query}”` : ""}`}
        >
          {failure ??
            (part.output && "matches" in part.output
              ? `${count(part.output.matches.length, "match")} across ${count(part.output.searchedFiles, "file")}`
              : null)}
        </Step>
      );
    case "tool-uiDocs":
      return (
        <Step
          icon={BookOpen}
          running={running}
          failed={failed}
          title={`${done(["Reading", "Read"])} component docs`}
        >
          {failure ??
            part.input?.pages
              ?.map((page) => page?.name)
              .filter(Boolean)
              .join(", ")}
        </Step>
      );
    case "tool-webSearch":
      return (
        <Step
          icon={Globe}
          running={running}
          failed={failed}
          title={`${done(["Searching", "Searched"])} the web${part.input?.query ? ` for “${part.input.query}”` : ""}`}
        >
          {failure}
        </Step>
      );
    case "tool-searchReferences": {
      const references =
        part.output && "references" in part.output
          ? part.output.references
          : [];
      return (
        <Step
          icon={LayoutTemplate}
          running={running}
          failed={failed}
          title={`${done(["Finding", "Found"])} design references`}
        >
          {failure ??
            (references.length > 0 && (
              <MessageImages
                align="start"
                images={references.map((ref) => ({
                  url: ref.screenshot.url,
                  filename: ref.title,
                }))}
              />
            ))}
        </Step>
      );
    }
    case "tool-designSite": {
      const rejected =
        part.output &&
        "status" in part.output &&
        part.output.status === "error";
      return (
        <Step
          icon={Palette}
          running={running}
          failed={failed || rejected}
          title={
            running
              ? "Designing the site"
              : failed || rejected
                ? "Design needs another pass"
                : "Designed the site"
          }
        >
          {failure}
        </Step>
      );
    }
    case "tool-generateAsset": {
      const total = part.input?.assets?.length ?? 0;
      const assets =
        part.output && "assets" in part.output ? part.output.assets : [];
      const made = assets.flatMap((asset) =>
        asset.status === "success"
          ? [{ url: asset.url, filename: asset.name }]
          : [],
      );
      const missing = assets.flatMap((asset) =>
        asset.status === "error"
          ? [`${asset.name}: ${asset.error.message}`]
          : [],
      );
      return (
        <Step
          icon={ImageIcon}
          running={running}
          failed={failed || (assets.length > 0 && made.length === 0)}
          title={
            running
              ? `Generating ${count(total, "image")}`
              : `Generated ${made.length} of ${count(assets.length || total, "image")}`
          }
          meta={
            running && progress
              ? `${progress.processed}/${progress.total}`
              : undefined
          }
        >
          {failure}
          {made.length > 0 && <MessageImages align="start" images={made} />}
          {missing.map((line) => (
            <p key={line} className="text-destructive">
              {line}
            </p>
          ))}
        </Step>
      );
    }
    case "tool-webScrape": {
      const target = part.input?.url || "the page";
      const output =
        part.output && "screenshots" in part.output ? part.output : null;
      const problem =
        output && "interactionError" in output
          ? output.interactionError
          : undefined;
      return (
        <Step
          icon={MonitorSmartphone}
          running={running}
          failed={failed}
          title={`${done(["Capturing", "Captured"])} ${target}`}
        >
          {failure ?? problem}
          {output && output.screenshots.length > 0 && (
            <MessageImages
              align="start"
              images={output.screenshots.map((shot) => ({
                url: shot.url,
                filename: shot.name,
              }))}
            />
          )}
        </Step>
      );
    }
    case "tool-finishBuild": {
      const result =
        part.output && "verified" in part.output ? part.output : null;
      const blocked = result?.status === "failed";
      const checks = blocked ? result.blocking : result?.verified;
      return (
        <Step
          icon={CircleCheck}
          running={running}
          failed={failed || blocked}
          title={
            running
              ? "Checking the build"
              : blocked
                ? "Build checks found issues"
                : failed
                  ? "Build check failed"
                  : "Build checks passed"
          }
        >
          {failure ?? checks?.map((check, i) => <p key={i}>{check}</p>)}
        </Step>
      );
    }
    case "tool-applyChanges":
    case "tool-runCommand":
      // Their progress arrives as file-change and command entries.
      return failed ? (
        <Step icon={Wrench} failed title="Change rejected">
          {failure}
        </Step>
      ) : null;
    default:
      return (
        <Step
          icon={Wrench}
          running={running}
          failed={failed}
          title={part.type.replace(/^tool-/, "")}
        >
          {failure}
        </Step>
      );
  }
}

function ActivityStep({
  part,
  progress,
}: {
  part: ChatPart;
  progress?: Progress;
}) {
  if (part.type === "reasoning") {
    const thinking = part.state === "streaming";
    const text = part.text.trim();
    if (!thinking && !text) return null;
    return (
      <Step
        icon={Brain}
        running={thinking}
        title={thinking ? "Thinking" : "Thought"}
      >
        {text || null}
      </Step>
    );
  }

  if (part.type === "text") {
    return <Step icon={MessageSquareText} wrap title={part.text} />;
  }

  if (part.type === "data-file-changes") {
    const { status, files, error, warning } = part.data;
    const running = status === STATUS.LOADING;
    const failed =
      status === STATUS.ERROR || files.some((file) => file.status === "error");

    return (
      <Step
        icon={FilePenLine}
        running={running}
        failed={failed}
        title={
          failed
            ? "Couldn’t save every change"
            : `${running ? "Editing" : "Edited"} ${files.length === 1 ? files[0]!.path : count(files.length, "file")}`
        }
      >
        {files.length > 1 &&
          files.map((file) => (
            <Code key={file.path}>
              {file.path}
              {file.error && (
                <span className="text-destructive"> — {file.error}</span>
              )}
            </Code>
          ))}
        {error?.message ?? warning}
      </Step>
    );
  }

  if (part.type === "data-shell") {
    const { status, purpose, command, args, durationMs, exitCode, error } =
      part.data;

    const running = status === STATUS.LOADING;
    const failed = status === STATUS.ERROR;

    return (
      <Step
        icon={Terminal}
        running={running}
        failed={failed}
        title={
          purpose ||
          `${running ? "Running" : failed ? "Failed to run" : "Ran"} ${command}`
        }
        meta={
          durationMs !== undefined
            ? (durationMs / 1000).toFixed(1) + "s"
            : undefined
        }
      >
        <Code>{[command, ...args].join(" ")}</Code>
        {exitCode !== undefined && <span>Exit code {exitCode}</span>}
        {error?.message}
      </Step>
    );
  }

  if (part.type === "data-context-compaction") {
    return <Step icon={Layers} title="Summarised the earlier conversation" />;
  }

  if ("toolCallId" in part) {
    return <ToolStep part={part} progress={progress} />;
  }

  return null;
}

/** One agent run in the chat: its duration, and the steps it took when expanded. */
export function ChatRunActivity({
  projectId,
  activity,
  liveParts,
  outcome,
}: {
  projectId: string;
  activity: ActivityMarker["data"];
  liveParts?: ChatPart[];
  outcome?: "Stopped" | "Failed";
}) {
  const { runId, startedAt, finishedAt, hasDetails } = activity;
  const live = finishedAt === null;
  const expandable = live || hasDetails !== false;
  const [open, setOpen] = useState(false);
  const [now, setNow] = useState(Date.now);

  useEffect(() => {
    if (!live) return;
    const timer = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, [live]);

  const history = useQuery({
    queryKey: ["chat-run-activity", projectId, runId],
    enabled: !live && expandable && open,
    staleTime: Infinity,
    queryFn: async ({ signal }) =>
      readJsonResponse<{ parts: ChatPart[] }>(
        await fetch(`/api/projects/${projectId}/chat/runs/${runId}/activity`, {
          signal,
        }),
        "Couldn’t load run activity",
      ),
  });
  const parts = live ? liveParts : history.data?.parts;
  const note = live
    ? liveParts?.findLast((part) => part.type === "text")?.text
    : undefined;
  const progress = new Map(
    (parts ?? []).flatMap((part) =>
      part.type === "data-asset-progress"
        ? [[part.data.toolCallId, part.data] as const]
        : [],
    ),
  );
  const header = (
    <>
      <Bud
        className={cn("size-5", outcome === "Failed" && "text-destructive")}
      />

      {outcome ?? (live ? "In progress" : "Activity")}

      <span
        suppressHydrationWarning
        className="flex items-center gap-1.5 text-xs font-normal text-muted-foreground tabular-nums before:size-0.75 before:rounded-full before:bg-muted-foreground/50"
      >
        {duration((finishedAt ?? now) - startedAt)}
      </span>
    </>
  );
  const headerClass = cn(
    "-ml-1.25 flex min-h-7.5 items-center gap-1.5 rounded-lg py-1.25 px-2 text-sm font-medium",
    live && "text-primary",
    outcome === "Failed" && "text-destructive",
  );

  if (!expandable) {
    return (
      <div className="text-xs text-muted-foreground">
        <div className={headerClass}>{header}</div>
      </div>
    );
  }

  return (
    <Collapsible
      open={open}
      onOpenChange={setOpen}
      className="text-xs text-muted-foreground"
    >
      <CollapsibleTrigger
        className={cn(
          headerClass,
          "group transition-colors hover:bg-muted hover:text-foreground",
        )}
      >
        {header}
        <ChevronRight className="size-3.75 transition-transform group-data-panel-open:rotate-90" />
      </CollapsibleTrigger>

      {note && !open && (
        <p className="truncate pb-1 pl-6.5 text-muted-foreground">{note}</p>
      )}

      <CollapsibleContent
        className={cn(
          "ml-2.25 max-h-80 overflow-y-auto border-l pl-2.5",
          live && "flex flex-col-reverse",
        )}
      >
        {history.isError ? (
          <button
            type="button"
            className="px-1.75 py-1.25 text-primary"
            onClick={() => void history.refetch()}
          >
            Couldn’t load activity. Retry
          </button>
        ) : !parts && !live ? (
          <div role="status" className="grid gap-2 py-1.5">
            <span className="sr-only">Loading activity…</span>
            {Array.from({ length: 5 }, (_, i) => (
              <Skeleton key={i} className="h-5" />
            ))}
          </div>
        ) : parts?.length ? (
          <div className="min-w-0 shrink-0">
            {parts.map((part, i) => (
              <ActivityStep
                key={"toolCallId" in part ? part.toolCallId : i}
                part={part}
                progress={
                  "toolCallId" in part
                    ? progress.get(part.toolCallId)
                    : undefined
                }
              />
            ))}
          </div>
        ) : (
          <p className="px-1.75 py-1.25">{live ? "Starting…" : "No steps."}</p>
        )}
      </CollapsibleContent>
    </Collapsible>
  );
}
