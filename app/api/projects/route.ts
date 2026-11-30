import { z } from "zod";

import { assertCanGenerate } from "@/lib/billing.server";
import {
  parseJson,
  parseSearchParams,
  requireUserId,
  route,
} from "@/lib/http.server";
import prisma from "@/lib/prisma";
import {
  listUserProjects,
  projectSummarySelect,
  toProjectListItem,
} from "@/lib/projects/access.server";

const listSchema = z.object({
  cursor: z.string().max(64).optional(),
  limit: z.coerce.number().int().min(1).max(50).default(14),
  query: z.string().trim().max(120).default(""),
  sort: z.enum(["updatedAt", "createdAt", "title"]).default("updatedAt"),
  starred: z
    .enum(["true", "false"])
    .transform((value) => value === "true")
    .default(false),
});

const createSchema = z.strictObject({
  title: z.string().trim().min(1).max(120).optional(),
  requireCredits: z.boolean().optional(),
});

export const GET = route(async (request) => {
  const userId = await requireUserId(request);
  const params = parseSearchParams(
    request,
    listSchema,
    "Invalid query parameters",
  );
  return Response.json(await listUserProjects(userId, params));
});

export const POST = route(async (request) => {
  const userId = await requireUserId(request);
  const { title = "Untitled project", requireCredits = false } =
    await parseJson(request, createSchema);
  if (requireCredits) await assertCanGenerate(userId);
  const project = await prisma.project.create({
    data: { userId, title },
    select: projectSummarySelect,
  });
  return Response.json(toProjectListItem(project), { status: 201 });
});
