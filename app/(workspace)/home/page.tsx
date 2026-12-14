import { redirect } from "next/navigation";
import {
  dehydrate,
  HydrationBoundary,
  QueryClient,
} from "@tanstack/react-query";
import { HomeScreen } from "@/components/workspace/home";
import { getServerSession } from "@/lib/auth";
import { listUserProjects } from "@/lib/projects/access.server";
import { projectsListQueryKey } from "@/lib/projects/query";

export const metadata = { title: "Home · Bloom" };

export default async function HomePage() {
  const session = await getServerSession();
  if (!session) redirect("/login");
  const recent = await listUserProjects(session.user.id, { limit: 3 });
  const queryClient = new QueryClient();
  queryClient.setQueryData(projectsListQueryKey({ limit: 3 }), {
    pages: [recent],
    pageParams: [null],
  });
  return (
    <HydrationBoundary state={dehydrate(queryClient)}>
      <HomeScreen />
    </HydrationBoundary>
  );
}
