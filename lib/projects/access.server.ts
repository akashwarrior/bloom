import { auth } from "@/lib/auth";
import "server-only";

import prisma from "@/lib/prisma";
import { HttpError, requireUserId } from "@/lib/http.server";
import type {
  ProjectListItem,
  ProjectListPage,
  ProjectSort,
} from "@/lib/projects/query";
import {
  bindProjectContainer,
  resolveRequestContainer,
} from "@/lib/runtime/container-slot.server";

export function getOwnedProject(projectId: string, userId: string) {
  return prisma.project.findFirst({
    where: { id: projectId, userId },
    select: { id: true, userId: true, title: true, currentRevisionId: true },
  });
}

export async function requireProject(request: Request, projectId: string) {
  const project = await getOwnedProject(
    projectId,
    await requireUserId(request),
  );
  if (!project) throw new HttpError(404, "Project not found");

  let containerName: string | null;
  try {
    containerName = resolveRequestContainer(request);
  } catch (error) {
    throw new HttpError(
      400,
      error instanceof Error ? error.message : "Invalid runtime container",
    );
  }
  if (containerName && !bindProjectContainer(project.id, containerName)) {
    throw new HttpError(409, "Project is already bound to another container");
  }

  return project;
}

export const projectSummarySelect = {
  id: true,
  title: true,
  starredAt: true,
  createdAt: true,
  updatedAt: true,
} as const;

type ProjectSummaryRow = {
  id: string;
  title: string;
  starredAt: Date | null;
  createdAt: Date;
  updatedAt: Date;
};

export function toProjectListItem(row: ProjectSummaryRow): ProjectListItem {
  return {
    id: row.id,
    title: row.title,
    starred: row.starredAt !== null,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  };
}

export async function listUserProjects(
  userId: string,
  {
    cursor,
    limit = 14,
    query = "",
    sort = "updatedAt",
    starred = false,
  }: {
    cursor?: string;
    limit?: number;
    query?: string;
    sort?: ProjectSort;
    starred?: boolean;
  } = {},
): Promise<ProjectListPage> {
  const direction = sort === "title" ? "asc" : "desc";
  const rows = await prisma.project.findMany({
    where: {
      userId,
      ...(starred && { starredAt: { not: null } }),
      ...(query && { title: { contains: query, mode: "insensitive" } }),
    },
    orderBy: [{ [sort]: direction }, { id: direction }],
    ...(cursor && { cursor: { id: cursor, userId }, skip: 1 }),
    take: limit + 1,
    select: projectSummarySelect,
  });
  const page = rows.slice(0, limit).map(toProjectListItem);
  return {
    projects: page,
    nextCursor: rows.length > limit ? page.at(-1)!.id : null,
  };
}

/** The signed-in user's project, or null when there is no session or the project is not theirs. */
export async function getRequestProject(request: Request, projectId: string) {
  const session = await auth.api.getSession({ headers: request.headers });
  return session ? getOwnedProject(projectId, session.user.id) : null;
}
