"use client";

import { useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { formatDistanceToNowStrict } from "date-fns";
import { ChevronRight, LoaderCircle, Undo2, X } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { ScrollArea } from "@/components/ui/scroll-area";
import { ensureResponseOk, readJsonResponse } from "@/lib/http";
import { projectQueryKey, refreshProject } from "@/lib/projects/query";
import { Tool } from "./top-bar";
import { useEditor } from "./session";

type Revision = {
  id: string;
  summary: string;
  createdAt: string;
  fileCount: number;
};

export function HistoryPanel() {
  const s = useEditor();
  const client = useQueryClient();
  const [selected, select] = useState<string | null>(null);
  const [restoring, setRestoring] = useState(false);
  const versions = useQuery({
    queryKey: projectQueryKey(s.projectId, "versions"),
    queryFn: async ({ signal }) =>
      readJsonResponse<{
        currentRevisionId: string | null;
        revisions: Revision[];
      }>(
        await fetch(`/api/projects/${s.projectId}/revisions`, { signal }),
        "Failed to load versions",
      ),
  });
  const revisions = versions.data?.revisions ?? [];
  const current = versions.data?.currentRevisionId ?? null;
  const active = selected ?? current;

  async function restore(id: string) {
    setRestoring(true);
    try {
      await ensureResponseOk(
        await fetch(`/api/projects/${s.projectId}/revisions/${id}/restore`, {
          method: "POST",
        }),
        "Failed to restore version",
      );
      void refreshProject(client, s.projectId);
      select(null);
      toast.success("Version restored");
    } catch (error) {
      toast.error(
        error instanceof Error ? error.message : "Failed to restore version",
      );
    } finally {
      setRestoring(false);
    }
  }

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div className="flex shrink-0 items-center justify-between px-6 pt-4 pb-3">
        <h2 className="text-xl font-medium tracking-tight">Version history</h2>
        <Tool label="Close history" onClick={() => s.show("chat")}>
          <X />
        </Tool>
      </div>
      <ScrollArea className="min-h-0 flex-1">
        <div className="grid gap-1 px-4.5 pb-4">
          {versions.isPending ? (
            <LoaderCircle className="mx-auto mt-10 size-5 animate-spin text-muted-foreground" />
          ) : versions.isError ? (
            <Button variant="link" onClick={() => versions.refetch()}>
              Retry loading versions
            </Button>
          ) : revisions.length ? (
            revisions.map((revision, i) => (
              <Button
                key={revision.id}
                variant="ghost"
                aria-pressed={revision.id === active}
                onClick={() => select(revision.id)}
                className="h-auto justify-start gap-3 rounded-2xl px-2 py-3 text-left text-foreground aria-pressed:bg-muted aria-pressed:text-foreground"
              >
                <span className="grid size-7 shrink-0 place-items-center rounded-full bg-muted text-xs font-semibold text-muted-foreground group-aria-pressed/button:bg-accent group-aria-pressed/button:text-accent-foreground">
                  v{revisions.length - i}
                </span>
                <span className="min-w-0 flex-1">
                  <strong className="block truncate text-sm font-medium">
                    {revision.summary}
                  </strong>
                  <small
                    suppressHydrationWarning
                    className="block text-xs font-normal text-muted-foreground"
                  >
                    {revision.id === current
                      ? "Current version"
                      : formatDistanceToNowStrict(
                          new Date(revision.createdAt),
                          { addSuffix: true },
                        )}
                  </small>
                </span>
                <ChevronRight className="size-4" />
              </Button>
            ))
          ) : (
            <p className="py-10 text-center text-sm text-muted-foreground">
              No versions yet.
            </p>
          )}
        </div>
      </ScrollArea>
      {active && active !== current && (
        <div className="flex shrink-0 items-center justify-end gap-2 border-t px-4.5 py-3">
          <Button
            variant="ghost"
            onClick={() => select(null)}
            disabled={restoring}
          >
            Latest
          </Button>
          <Button onClick={() => void restore(active)} disabled={restoring}>
            {restoring ? <LoaderCircle className="animate-spin" /> : <Undo2 />}
            Restore
          </Button>
        </div>
      )}
    </div>
  );
}
