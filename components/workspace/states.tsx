import { CloudOff, RotateCw } from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  Empty,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
} from "@/components/ui/empty";
import { Skeleton } from "@/components/ui/skeleton";
import { cn } from "@/lib/utils";

export function Problem({
  title,
  retry,
  className,
}: {
  title: string;
  retry?: () => void;
  className?: string;
}) {
  return (
    <Empty role="alert" className={cn("rounded-3xl bg-muted", className)}>
      <EmptyHeader>
        <EmptyMedia className="text-primary">
          <CloudOff className="size-6.5" />
        </EmptyMedia>
        <EmptyTitle>{title}</EmptyTitle>
        <EmptyDescription>
          Check your connection and try again.
        </EmptyDescription>
      </EmptyHeader>
      {retry && (
        <Button variant="link" onClick={retry}>
          <RotateCw /> Try again
        </Button>
      )}
    </Empty>
  );
}

export function ProjectSkeleton({
  count = 6,
  compact = false,
}: {
  count?: number;
  compact?: boolean;
}) {
  return (
    <div
      role="status"
      className={
        compact
          ? "grid grid-cols-3 gap-3"
          : "grid gap-x-6 gap-y-8 sm:grid-cols-2 lg:grid-cols-3"
      }
    >
      <span className="sr-only">Loading projects…</span>
      {Array.from({ length: count }, (_, i) =>
        compact ? (
          <div
            key={i}
            aria-hidden
            className="flex items-center gap-3 rounded-2xl border p-3"
          >
            <Skeleton className="size-9.5 rounded-xl" />
            <div className="grid flex-1 gap-1.5">
              <Skeleton className="h-3.5 w-3/4" />
              <Skeleton className="h-3 w-1/2" />
            </div>
          </div>
        ) : (
          <div key={i} aria-hidden className="grid gap-3">
            <Skeleton className="aspect-16/9 rounded-2xl" />
            <div className="grid gap-1.5 px-1">
              <Skeleton className="h-3.5 w-1/2" />
              <Skeleton className="h-3 w-1/3" />
            </div>
          </div>
        ),
      )}
    </div>
  );
}
