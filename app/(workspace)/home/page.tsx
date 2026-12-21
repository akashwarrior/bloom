import { HomeScreen } from "@/components/workspace/home";
import { ProjectListProvider } from "@/components/workspace/project-list-provider";

export const metadata = { title: "Home · Bloom" };

export default function Page() {
  return (
    <ProjectListProvider limit={3}>
      <HomeScreen />
    </ProjectListProvider>
  );
}
