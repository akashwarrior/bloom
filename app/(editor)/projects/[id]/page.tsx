import { notFound, redirect } from "next/navigation";
import {
  dehydrate,
  HydrationBoundary,
  QueryClient,
} from "@tanstack/react-query";
import { Editor } from "@/components/editor/editor";
import { getServerSession } from "@/lib/auth";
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

  const [snapshot, files] = await Promise.all([
    getProjectChatSnapshot(project.id, session.user.id, {
      includeRunningMessages: true,
    }),
    project.currentRevisionId
      ? getProjectRevisionTree(project.id, project.currentRevisionId).catch(
          () => null,
        )
      : Promise.resolve({ revisionId: null, files: [] }),
  ]);
  if (!snapshot) notFound();

  const queryClient = new QueryClient();
  // Let the client fetch if preloading failed or a run committed in between.
  if (files && files.revisionId === snapshot.revisionId) {
    queryClient.setQueryData(projectQueryKey(project.id, "files"), files);
  }

  return (
    <HydrationBoundary state={dehydrate(queryClient)}>
      <Editor
        projectId={project.id}
        title={project.title}
        initialChat={snapshot}
      />
    </HydrationBoundary>
  );
}
