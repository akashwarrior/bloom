import { notFound, redirect } from "next/navigation";
import {
  dehydrate,
  HydrationBoundary,
  QueryClient,
} from "@tanstack/react-query";
import { Editor } from "@/components/editor/editor";
import { PreferencesProvider } from "@/components/providers/preferences-provider";
import { getServerSession } from "@/lib/auth";
import { BILLING_QUERY_KEY } from "@/lib/billing";
import { getBilling } from "@/lib/billing.server";
import { getPreferences } from "@/lib/preferences.server";
import { getProjectChatSnapshot } from "@/lib/project-chat/run.server";
import { getOwnedProject } from "@/lib/projects/access.server";
import { projectQueryKey } from "@/lib/projects/query";
import { getProjectRevisionTree } from "@/lib/projects/source.server";

export const metadata = { title: "Editor · Bloom" };

export default async function ProjectPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const [session, { id }] = await Promise.all([getServerSession(), params]);
  if (!session) redirect("/login");
  const project = await getOwnedProject(id, session.user.id);
  if (!project) notFound();

  const [snapshot, billing, preferences, files] = await Promise.all([
    getProjectChatSnapshot(project.id, session.user.id, {
      includeRunningMessages: true,
    }),
    getBilling(session.user.id),
    getPreferences(session.user.id),
    project.currentRevisionId
      ? getProjectRevisionTree(project.id, project.currentRevisionId).catch(
          () => ({
            revisionId: null,
            files: [],
          }),
        )
      : Promise.resolve({ revisionId: null, files: [] }),
  ]);
  if (!snapshot) notFound();

  const queryClient = new QueryClient();
  queryClient.setQueryData(BILLING_QUERY_KEY, billing);
  queryClient.setQueryData(projectQueryKey(project.id, "files"), files);

  return (
    <HydrationBoundary state={dehydrate(queryClient)}>
      <PreferencesProvider initial={preferences}>
        <Editor
          projectId={project.id}
          title={project.title}
          initial={session.user.name.trim().charAt(0).toUpperCase() || "U"}
          initialChat={snapshot}
        />
      </PreferencesProvider>
    </HydrationBoundary>
  );
}
