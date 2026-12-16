"use client";

import {
  createContext,
  useContext,
  useMemo,
  useState,
  type ReactNode,
} from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { readJsonResponse } from "@/lib/http";
import { projectQueryKey } from "@/lib/projects/query";
import type { RuntimeState } from "@/lib/runtime/protocol";
import { staticRoutePaths } from "@/lib/runtime/site-routes";

export type Panel = "chat" | "preview" | "files" | "history";
type ProjectFile = { path: string; size: number; mediaType: string };

const initialRuntimeState: RuntimeState = {
  status: "starting",
  previewUrl: null,
  revisionId: null,
  logs: [],
  diagnostics: [],
  error: null,
};

function useProjectRuntime(projectId: string, visible: boolean) {
  const client = useQueryClient();
  const queryKey = projectQueryKey(projectId, "runtime");
  const endpoint = `/api/projects/${projectId}/runtime/prepare`;
  const status = useQuery<RuntimeState>({
    queryKey,
    enabled: visible,
    placeholderData: (data, previousQuery) =>
      previousQuery?.queryKey[1] === projectId ? data : undefined,
    refetchInterval: 3_000,
    refetchOnWindowFocus: true,
    retry: false,
    queryFn: async ({ signal }) => {
      const response = await fetch(endpoint, { signal, cache: "no-store" });
      return readJsonResponse<RuntimeState>(
        response,
        "Failed to check preview",
      );
    },
  });
  const activation = useMutation({
    mutationFn: async () => {
      const response = await fetch(endpoint, { method: "POST" });
      return readJsonResponse<RuntimeState>(
        response,
        "Failed to start preview",
      );
    },
    onSuccess: (state) => client.setQueryData(queryKey, state),
    onError: (error) => toast.error(error.message),
    onSettled: () => client.invalidateQueries({ queryKey }),
  });
  const state = status.isError
    ? {
        ...initialRuntimeState,
        status: "error" as const,
        error: status.error.message,
      }
    : (status.data ?? initialRuntimeState);
  return {
    state,
    activate: activation.mutate,
    activating: activation.isPending,
  };
}

function useEditorState({
  projectId,
  title,
}: {
  projectId: string;
  title: string;
}) {
  const [panel, setPanel] = useState<Panel>("chat");
  const [selecting, setSelecting] = useState(false);
  const [phone, setPhone] = useState(false);
  const [path, setPath] = useState("/");
  const [full, setFull] = useState(false);
  const [reload, setReload] = useState(0);
  const runtime = useProjectRuntime(projectId, panel !== "files");
  const files = useQuery({
    queryKey: projectQueryKey(projectId, "files"),
    queryFn: async ({ signal }) =>
      readJsonResponse<{ revisionId: string | null; files: ProjectFile[] }>(
        await fetch(`/api/projects/${projectId}/files`, { signal }),
        "Failed to load files",
      ),
  });
  const routes = useMemo(() => {
    const pages = (files.data?.files ?? [])
      .map((file) => file.path)
      .filter((file) => /^app\/(.+\/)?page\.[jt]sx?$/.test(file));
    return [...new Set(["/", ...staticRoutePaths(pages)])].sort();
  }, [files.data]);
  const previewUrl = runtime.state.previewUrl
    ? new URL(path.replace(/^\/*/, "/"), runtime.state.previewUrl).toString()
    : null;

  return {
    projectId,
    title,
    panel,
    show(next: Panel) {
      setFull(false);
      setSelecting(false);
      setPanel(next);
    },
    selecting,
    setSelecting,
    phone,
    setPhone,
    path,
    navigate(next: string) {
      setPath(next);
      setReload((n) => n + 1);
    },
    routes,
    files,
    full,
    setFull,
    reload,
    refresh: () => setReload((n) => n + 1),
    runtime,
    previewUrl,
  };
}

type EditorSession = ReturnType<typeof useEditorState>;

const SessionContext = createContext<EditorSession | null>(null);

export function EditorSessionProvider({
  projectId,
  title,
  children,
}: {
  projectId: string;
  title: string;
  children: ReactNode;
}) {
  const session = useEditorState({ projectId, title });
  return (
    <SessionContext.Provider value={session}>
      {children}
    </SessionContext.Provider>
  );
}

export function useEditor() {
  const session = useContext(SessionContext);
  if (!session) throw new Error("useEditor must be used inside the editor");
  return session;
}
