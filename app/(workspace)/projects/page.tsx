import { ProjectsScreen } from "@/components/workspace/projects";
import { ProjectListProvider } from "@/components/workspace/project-list-provider";

export const metadata = { title: "Projects · Bloom" };

export default function Page() {
  return (
    <ProjectListProvider limit={14}>
      <ProjectsScreen />
    </ProjectListProvider>
  );
}
