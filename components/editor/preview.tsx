"use client";

import { useEffect, useRef } from "react";
import { AlertTriangle, LoaderCircle } from "lucide-react";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { InlineEditor } from "./inline-editor";
import { PreviewControls } from "./top-bar";
import { useEditor } from "./session";

const statusLabels = {
  idle: "Waiting to start",
  preparing: "Preparing isolated runtime",
  installing: "Installing dependencies",
  starting: "Starting development server",
  ready: "Preview ready",
  error: "Preview failed",
  busy: "The local workspace is busy",
} as const;

export function Preview({ className }: { className?: string }) {
  const s = useEditor();
  const frame = useRef<HTMLIFrameElement>(null);
  const { state, activate, activating } = s.runtime;
  const { setFull, selecting } = s;

  useEffect(() => {
    function escape(e: KeyboardEvent) {
      if (e.key === "Escape" && !selecting) setFull(false);
    }
    document.addEventListener("keydown", escape);
    return () => document.removeEventListener("keydown", escape);
  }, [setFull, selecting]);

  return (
    <section
      className={cn(
        "flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden rounded-2xl border bg-background",
        s.full && "fixed inset-0 z-40 rounded-none border-0",
        className,
      )}
    >
      {s.full && (
        <div className="flex h-13 shrink-0 items-center px-3">
          <PreviewControls />
        </div>
      )}
      <div
        className={cn("relative min-h-0 flex-1", s.phone && "bg-muted p-3.5")}
      >
        {s.previewUrl ? (
          <iframe
            ref={frame}
            key={`${s.previewUrl}-${state.revisionId ?? ""}-${s.reload}`}
            src={s.previewUrl}
            title="Project preview"
            allow="cross-origin-isolated"
            className={cn(
              "block size-full border-0 bg-muted",
              s.phone && "mx-auto max-w-97.5 rounded-3xl shadow-lg",
            )}
          />
        ) : (
          <div className="grid size-full place-items-center bg-muted">
            <div className="max-w-sm px-6 text-center">
              {activating || state.status === "starting" ? (
                <LoaderCircle className="mx-auto mb-4 size-8 animate-spin text-primary" />
              ) : state.status === "error" ? (
                <AlertTriangle className="mx-auto mb-4 size-8 text-destructive" />
              ) : null}
              <p className="text-sm font-medium">
                {statusLabels[state.status]}
              </p>
              <p className="mt-2 text-xs leading-5 text-muted-foreground">
                {state.error ??
                  "The first start can take a moment while project dependencies are installed."}
              </p>
              {(state.status === "idle" || state.status === "error") &&
                !activating && (
                  <Button className="mt-3" size="sm" onClick={() => activate()}>
                    {state.status === "error"
                      ? "Restart preview"
                      : "Start preview"}
                  </Button>
                )}
            </div>
          </div>
        )}
        {selecting && s.previewUrl && (
          <InlineEditor key={`${s.previewUrl}-${s.reload}`} frame={frame} />
        )}
      </div>
    </section>
  );
}
