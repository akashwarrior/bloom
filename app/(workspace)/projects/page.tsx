import { redirect } from "next/navigation";
import {
  dehydrate,
  HydrationBoundary,
  QueryClient,
} from "@tanstack/react-query";
import { ProjectsScreen } from "@/components/workspace/projects";
import { getServerSession } from "@/lib/auth";
import { listUserProjects } from "@/lib/projects/access.server";
import { projectsListQueryKey } from "@/lib/projects/query";

export const metadata = { title: "Projects · Bloom" };

export default async function Page() {
  const session = await getServerSession();
  if (!session) redirect("/login");
  const firstPage = await listUserProjects(session.user.id, { limit: 14 });
  const queryClient = new QueryClient();
  queryClient.setQueryData(projectsListQueryKey({ limit: 14 }), {
    pages: [firstPage],
    pageParams: [null],
  });
  return (
    <HydrationBoundary state={dehydrate(queryClient)}>
      <ProjectsScreen />
    </HydrationBoundary>
  );
}
