"use client";

import { useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import {
  keepPreviousData,
  useInfiniteQuery,
  useMutation,
  useQueryClient,
  type InfiniteData,
} from "@tanstack/react-query";
import { OUT_OF_CREDITS } from "@/lib/billing";
import { ensureResponseOk, readJsonResponse } from "@/lib/http";
import {
  PROJECTS_QUERY_KEY,
  projectsListQueryKey,
  type ProjectListItem,
  type ProjectListPage,
  type ProjectSort,
} from "@/lib/projects/query";
import { uploadProjectAssets } from "@/lib/projects/uploads.client";

export type { ProjectListItem, ProjectSort };

export function useProjects({
  query = "",
  sort = "updatedAt",
  starred = false,
  limit = 14,
}: {
  query?: string;
  sort?: ProjectSort;
  starred?: boolean;
  limit?: number;
} = {}) {
  const projectsQuery = useInfiniteQuery({
    queryKey: projectsListQueryKey({ query, sort, starred, limit }),
    initialPageParam: null as string | null,
    queryFn: async ({ pageParam: cursor, signal }) => {
      const searchParams = new URLSearchParams({ sort, limit: String(limit) });
      if (cursor) searchParams.set("cursor", cursor);
      if (query) searchParams.set("query", query);
      if (starred) searchParams.set("starred", "true");

      const response = await fetch(`/api/projects?${searchParams}`, { signal });
      return readJsonResponse<ProjectListPage>(
        response,
        "Failed to load projects",
      );
    },
    getNextPageParam: (lastPage) => lastPage.nextCursor,
    placeholderData: keepPreviousData,
    retry: (failureCount, error) =>
      failureCount < 2 &&
      (!("status" in error) ||
        typeof error.status !== "number" ||
        error.status >= 500),
  });

  const projects = useMemo(
    () => projectsQuery.data?.pages.flatMap((page) => page.projects) ?? [],
    [projectsQuery.data],
  );

  return {
    ...projectsQuery,
    projects,
    isFetchingNextPage:
      projectsQuery.isFetchingNextPage || projectsQuery.isPlaceholderData,
  };
}

/**
 * Creates a project and, when given a prompt or attachments, starts the build on the server
 * before navigating so `/projects/[id]` opens directly onto the live resumable run.
 */
export function useStartProject() {
  const queryClient = useQueryClient();
  const router = useRouter();
  const [starting, setStarting] = useState(false);

  async function start({
    title,
    brief = "",
    files = [],
  }: {
    title?: string;
    brief?: string;
    files?: File[];
  }) {
    const text = brief.trim();
    const hasPrompt = Boolean(text || files.length > 0);
    setStarting(true);
    let createdId: string | null = null;
    try {
      const createResponse = await fetch("/api/projects", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          ...(title ? { title } : {}),
          ...(hasPrompt ? { requireCredits: true } : {}),
        }),
      });
      const created = await readJsonResponse<ProjectListItem>(
        createResponse,
        "Could not create the project",
      );
      createdId = created.id;

      if (hasPrompt) {
        const attached =
          files.length > 0 ? await uploadProjectAssets(created.id, files) : [];
        const parts = [
          ...attached,
          ...(text ? [{ type: "text" as const, text }] : []),
        ];
        const chatResponse = await fetch(
          `/api/projects/${encodeURIComponent(created.id)}/chat`,
          {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
              requestId: crypto.randomUUID(),
              background: true,
              submission: {
                trigger: "submit-message",
                message: {
                  id: crypto.randomUUID(),
                  role: "user",
                  parts,
                },
              },
            }),
          },
        );
        await ensureResponseOk(chatResponse, "Could not start the build");
      }

      void queryClient.invalidateQueries({ queryKey: PROJECTS_QUERY_KEY });
      router.push("/projects/" + encodeURIComponent(created.id));
    } catch (error) {
      if (createdId) {
        void fetch(`/api/projects/${encodeURIComponent(createdId)}`, {
          method: "DELETE",
        }).catch(() => {});
      }
      setStarting(false);
      const message =
        error instanceof Error ? error.message : "Could not create the project";
      const code =
        error && typeof error === "object" && "code" in error
          ? (error as { code?: unknown }).code
          : undefined;
      if (code === OUT_OF_CREDITS) {
        toast.error(message, {
          action: {
            label: "Get credits",
            onClick: () => router.push("/plans"),
          },
        });
      } else {
        toast.error(message);
      }
      throw error;
    }
  }

  return { start, pending: starting };
}

async function patchProject(
  id: string,
  changes: { title: string } | { starred: boolean },
  fallback: string,
) {
  const response = await fetch(`/api/projects/${encodeURIComponent(id)}`, {
    method: "PATCH",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(changes),
  });
  return readJsonResponse<ProjectListItem>(response, fallback);
}

export function useRenameProject() {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: ({ id, title }: { id: string; title: string }) =>
      patchProject(id, { title }, "Failed to rename project"),
    onSuccess: () =>
      queryClient.invalidateQueries({ queryKey: PROJECTS_QUERY_KEY }),
  });
}

export function useToggleProjectStar() {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: ({ id, starred }: { id: string; starred: boolean }) =>
      patchProject(id, { starred }, "Failed to update star"),
    onMutate: async ({ id, starred }) => {
      await queryClient.cancelQueries({ queryKey: PROJECTS_QUERY_KEY });
      const previous = queryClient.getQueriesData<
        InfiniteData<ProjectListPage>
      >({
        queryKey: PROJECTS_QUERY_KEY,
      });
      for (const [key, data] of previous) {
        if (!data) continue;
        const starredFilter = key[3] === true;
        queryClient.setQueryData<InfiniteData<ProjectListPage>>(key, {
          ...data,
          pages: data.pages.map((page) => ({
            ...page,
            projects:
              starredFilter && !starred
                ? page.projects.filter((project) => project.id !== id)
                : page.projects.map((project) =>
                    project.id === id ? { ...project, starred } : project,
                  ),
          })),
        });
      }
      return { previous };
    },
    onError: (error, _variables, context) => {
      for (const [key, data] of context?.previous ?? []) {
        queryClient.setQueryData(key, data);
      }
      toast.error(
        error instanceof Error ? error.message : "Failed to update star",
      );
    },
    onSettled: () =>
      queryClient.invalidateQueries({ queryKey: PROJECTS_QUERY_KEY }),
  });
}

export function useDeleteProject() {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: async ({ id }: { id: string }) => {
      const response = await fetch(`/api/projects/${encodeURIComponent(id)}`, {
        method: "DELETE",
      });
      await ensureResponseOk(response, "Failed to delete project");
    },
    onSuccess: () =>
      queryClient.invalidateQueries({ queryKey: PROJECTS_QUERY_KEY }),
  });
}
