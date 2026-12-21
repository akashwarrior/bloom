import { redirect } from "next/navigation";
import {
  dehydrate,
  HydrationBoundary,
  QueryClient,
} from "@tanstack/react-query";
import type { ReactNode } from "react";
import { getServerSession } from "@/lib/auth";
import { listUserProjects } from "@/lib/projects/access.server";
import { projectsListQueryKey } from "@/lib/projects/query";

export async function ProjectListProvider({
  limit,
  children,
}: {
  limit: number;
  children: ReactNode;
}) {
  const session = await getServerSession();
  if (!session) redirect("/login");
  const recent = await listUserProjects(session.user.id, { limit });
  const queryClient = new QueryClient();
  queryClient.setQueryData(projectsListQueryKey({ limit }), {
    pages: [recent],
    pageParams: [null],
  });
  return (
    <HydrationBoundary state={dehydrate(queryClient)}>
      {children}
    </HydrationBoundary>
  );
}
