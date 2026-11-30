import type { QueryClient } from "@tanstack/react-query";

export type ProjectListItem = {
  id: string;
  title: string;
  starred: boolean;
  createdAt: string;
  updatedAt: string;
};

export type ProjectListPage = {
  projects: ProjectListItem[];
  nextCursor: string | null;
};

export type ProjectSort = "updatedAt" | "createdAt" | "title";

export const PROJECTS_QUERY_KEY = ["projects"] as const;

export function projectsListQueryKey({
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
  return [...PROJECTS_QUERY_KEY, query, sort, starred, limit] as const;
}

export function projectQueryKey(projectId: string, ...scope: string[]) {
  return ["project", projectId, ...scope];
}

export function refreshProject(client: QueryClient, projectId: string) {
  return client.invalidateQueries({
    queryKey: projectQueryKey(projectId),
    predicate: ({ queryKey }) => queryKey[2] !== "file",
  });
}
