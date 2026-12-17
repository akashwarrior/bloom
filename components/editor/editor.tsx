"use client";

import Link from "next/link";
import { Bud } from "@/components/brand";
import { ProjectConversation } from "@/components/project-chat";
import { useBilling } from "@/hooks/use-billing";
import type { ProjectChatSnapshot } from "@/lib/project-chat/protocol";
import { cn } from "@/lib/utils";
import { Files } from "./files";
import { HistoryPanel } from "./history";
import { Preview } from "./preview";
import { EditorSessionProvider, useEditor } from "./session";
import { TopBar } from "./top-bar";

type EditorProps = {
  projectId: string;
  title: string;
  initial: string;
  initialChat: ProjectChatSnapshot;
};

export function Editor(props: EditorProps) {
  return (
    <EditorSessionProvider projectId={props.projectId} title={props.title}>
      <Studio {...props} />
    </EditorSessionProvider>
  );
}

function Studio({ projectId, initial, initialChat }: EditorProps) {
  const s = useEditor();
  return (
    <main className="flex h-svh flex-col overflow-hidden bg-background">
      <TopBar initial={initial} />
      <div className="flex min-h-0 flex-1">
        <aside
          className={cn(
            "flex min-h-0 w-full shrink-0 flex-col md:w-81 lg:w-104 xl:w-115",
            (s.panel === "preview" || s.panel === "files") && "max-md:hidden",
          )}
        >
          <div
            className={cn(
              "flex min-h-0 flex-1 flex-col",
              s.panel === "history" && "hidden",
            )}
          >
            <CreditNotice />
            <ProjectConversation
              projectId={projectId}
              initialChat={initialChat}
            />
          </div>
          {s.panel === "history" && <HistoryPanel />}
        </aside>
        {s.panel === "files" ? (
          <Files className="mb-3.5 md:mr-3.5" />
        ) : (
          <Preview
            className={cn(
              "md:mr-3.5 md:mb-3.5",
              s.panel !== "preview" && "max-md:hidden",
              "max-md:mx-2 max-md:mb-2",
            )}
          />
        )}
      </div>
    </main>
  );
}

function CreditNotice() {
  const { data } = useBilling();
  if (data?.credits !== 0) return null;
  return (
    <aside
      role="status"
      className="mx-3.5 mt-1.5 mb-3 flex shrink-0 flex-wrap items-center gap-2 rounded-2xl bg-accent/70 p-3 text-xs text-muted-foreground"
    >
      <Bud />
      <span>You’re out of credits.</span>
      <Link
        href="/plans"
        className="ml-auto font-medium text-accent-foreground hover:underline"
      >
        Add credits
      </Link>
    </aside>
  );
}
