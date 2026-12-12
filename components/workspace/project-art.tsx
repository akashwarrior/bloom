import { formatDistanceToNowStrict } from "date-fns";
import { Bud } from "@/components/brand";
import type { ProjectListItem } from "@/hooks/use-projects";
import { cn } from "@/lib/utils";

const projectColors = [
  "bg-blue-100 text-primary",
  "bg-orange-100 text-orange-500",
  "bg-emerald-100 text-emerald-600",
  "bg-violet-100 text-violet-500",
  "bg-pink-100 text-pink-500",
];

function projectColor(id: string) {
  const hash = Array.from(id).reduce((sum, c) => sum + c.charCodeAt(0), 0);
  return projectColors[hash % projectColors.length];
}

export function ProjectMark({
  project,
  className,
}: {
  project: ProjectListItem;
  className?: string;
}) {
  return (
    <span
      aria-hidden
      className={cn(
        "grid size-9.5 shrink-0 place-items-center rounded-xl",
        projectColor(project.id),
        className,
      )}
    >
      <Bud className="size-5.5 -rotate-8 text-current" />
    </span>
  );
}

export function ProjectCover({
  project,
  className,
}: {
  project: ProjectListItem;
  className?: string;
}) {
  return (
    <div
      aria-hidden
      className={cn(
        "@container grid aspect-16/9 place-items-center overflow-hidden",
        projectColor(project.id),
        className,
      )}
    >
      <Bud className="size-auto w-1/4 -rotate-8 text-current" />
    </div>
  );
}

export function edited(project: ProjectListItem) {
  return formatDistanceToNowStrict(new Date(project.updatedAt), {
    addSuffix: true,
  });
}
