"use client";

import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Check, Copy, FileCode2, LoaderCircle } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { ScrollArea, ScrollBar } from "@/components/ui/scroll-area";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { readJsonResponse } from "@/lib/http";
import { projectQueryKey } from "@/lib/projects/query";
import { cn } from "@/lib/utils";
import { Tool } from "./top-bar";
import { useEditor } from "./session";

const preferred = ["app/page.tsx", "app/layout.tsx", "app/globals.css"];

export function Files({ className }: { className?: string }) {
  const s = useEditor();
  const files = s.files.data?.files ?? [];
  const revisionId = s.files.data?.revisionId;
  const [chosen, choose] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const tabs = preferred.filter((path) =>
    files.some((file) => file.path === path),
  );
  const path = files.some((file) => file.path === chosen)
    ? chosen
    : tabs[0] ?? files[0]?.path ?? null;
  const binary =
    files.find((file) => file.path === path)?.mediaType ===
    "application/octet-stream";
  const file = useQuery({
    queryKey: projectQueryKey(
      s.projectId,
      "file",
      revisionId ?? "",
      path ?? "",
    ),
    enabled: Boolean(revisionId && path) && !binary,
    staleTime: Infinity,
    queryFn: async ({ signal }) =>
      readJsonResponse<{ content: string }>(
        await fetch(
          `/api/projects/${s.projectId}/files?${new URLSearchParams({ path: path!, revision: revisionId! })}`,
          {
            signal,
          },
        ),
        "Failed to load file",
      ),
  });
  const code = file.data?.content ?? "";

  return (
    <section
      className={cn(
        "flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden rounded-2xl border bg-background",
        className,
      )}
    >
      <div className="flex h-12.5 shrink-0 items-center gap-1 border-b px-2">
        {tabs.map((tab) => (
          <Button
            key={tab}
            variant="ghost"
            size="sm"
            aria-pressed={path === tab}
            className="rounded-lg text-xs text-foreground aria-pressed:bg-accent aria-pressed:text-accent-foreground"
            onClick={() => {
              choose(tab);
              setCopied(false);
            }}
          >
            {tab.split("/").pop()}
          </Button>
        ))}
        {files.length > 0 && (
          <Select
            value={path}
            onValueChange={(next) => {
              if (!next) return;
              choose(next);
              setCopied(false);
            }}
          >
            <SelectTrigger
              size="sm"
              aria-label="Open file"
              className={cn(
                "ml-1 h-8 max-w-64 rounded-lg border-0 text-xs shadow-none",
                path &&
                  !tabs.includes(path) &&
                  "bg-accent text-accent-foreground",
              )}
            >
              <SelectValue placeholder="All files">
                {(value: string | null) =>
                  value && !tabs.includes(value)
                    ? value
                    : `All files · ${files.length}`
                }
              </SelectValue>
            </SelectTrigger>
            <SelectContent className="max-h-80">
              {files.map((entry) => (
                <SelectItem
                  key={entry.path}
                  value={entry.path}
                  className="font-mono text-xs"
                >
                  {entry.path}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        )}
        {code && (
          <Tool
            label="Copy code"
            className="ml-auto"
            onClick={async () => {
              try {
                await navigator.clipboard.writeText(code);
                setCopied(true);
              } catch {
                toast.error("Select the code and copy it manually.");
              }
            }}
          >
            {copied ? <Check /> : <Copy />}
          </Tool>
        )}
      </div>
      {s.files.isPending || file.isFetching ? (
        <LoaderCircle className="mx-auto mt-10 size-5 animate-spin text-muted-foreground" />
      ) : s.files.isError || file.isError ? (
        <Button
          variant="link"
          className="m-auto"
          onClick={() => void (s.files.isError ? s.files : file).refetch()}
        >
          Retry loading {s.files.isError ? "files" : "file"}
        </Button>
      ) : !path ? (
        <div className="grid flex-1 place-items-center text-center text-sm text-muted-foreground">
          <div>
            <FileCode2 className="mx-auto mb-3 size-9 opacity-50" />
            No saved files yet
          </div>
        </div>
      ) : binary ? (
        <p className="p-4 text-sm text-muted-foreground">Binary file</p>
      ) : (
        <ScrollArea className="min-h-0 flex-1">
          <pre className="py-4 font-mono text-xs leading-relaxed">
            <code className="table">
              {code.split("\n").map((line, i) => (
                <span key={i} className="table-row">
                  <span className="table-cell w-12 pr-4 text-right text-muted-foreground select-none">
                    {i + 1}
                  </span>
                  <span className="table-cell pr-6 whitespace-pre">{line}</span>
                </span>
              ))}
            </code>
          </pre>
          <ScrollBar orientation="horizontal" />
        </ScrollArea>
      )}
    </section>
  );
}
