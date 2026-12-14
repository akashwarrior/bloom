"use client";

import Link from "next/link";
import { useDeferredValue, useEffect, useRef, useState } from "react";
import {
  ArrowUpRight,
  Check,
  ChevronDown,
  Ellipsis,
  FolderOpen,
  LayoutGrid,
  List,
  ListFilter,
  LoaderCircle,
  Pencil,
  Plus,
  Search,
  Star,
  Trash2,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import {
  Empty,
  EmptyContent,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
} from "@/components/ui/empty";
import {
  InputGroup,
  InputGroupAddon,
  InputGroupInput,
} from "@/components/ui/input-group";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@/components/ui/tooltip";
import {
  useProjects,
  useToggleProjectStar,
  type ProjectListItem,
  type ProjectSort,
} from "@/hooks/use-projects";
import { WorkspaceHeader } from "./header";
import { ProjectDialog, type ProjectAction } from "./project-dialog";
import { edited, ProjectCover } from "./project-art";
import { Problem, ProjectSkeleton } from "./states";

const sorts = [
  ["updatedAt", "Last edited"],
  ["title", "Name A–Z"],
  ["createdAt", "Date created"],
] as const;

const href = (project: ProjectListItem) =>
  "/projects/" + encodeURIComponent(project.id);

export function ProjectsScreen() {
  const [query, setQuery] = useState("");
  const [sort, setSort] = useState<ProjectSort>("updatedAt");
  const [starredOnly, setStarredOnly] = useState(false);
  const [grid, setGrid] = useState(true);
  const [action, setAction] = useState<ProjectAction | null>(null);
  const search = useDeferredValue(query.trim());
  const result = useProjects({ query: search, sort, starred: starredOnly });
  const toggleStar = useToggleProjectStar();
  const projects = result.projects;

  function section(onlyStarred: boolean) {
    setStarredOnly(onlyStarred);
    setQuery("");
    setSort("updatedAt");
  }

  const tools = (project: ProjectListItem) => {
    const marked = project.starred;
    return (
      <div className="flex shrink-0 items-center">
        <Tooltip>
          <TooltipTrigger
            delay={450}
            render={
              <Button
                variant="ghost"
                size="icon-sm"
                aria-pressed={marked}
                aria-label={(marked ? "Unstar " : "Star ") + project.title}
                onClick={() =>
                  toggleStar.mutate({ id: project.id, starred: !marked })
                }
                className="hover:text-amber-500 aria-pressed:bg-transparent aria-pressed:text-amber-500"
              />
            }
          >
            <Star
              className="size-4.5"
              fill={marked ? "currentColor" : "none"}
            />
          </TooltipTrigger>
          <TooltipContent sideOffset={8}>
            {marked ? "Remove star" : "Star project"}
          </TooltipContent>
        </Tooltip>
        <DropdownMenu>
          <DropdownMenuTrigger
            render={
              <Button
                variant="ghost"
                size="icon-sm"
                aria-label={"More actions for " + project.title}
              />
            }
          >
            <Ellipsis className="size-5" />
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end" className="w-44">
            <DropdownMenuItem render={<Link href={href(project)} />}>
              <ArrowUpRight /> Open project
            </DropdownMenuItem>
            <DropdownMenuItem
              onClick={() => setAction({ type: "rename", project })}
            >
              <Pencil /> Rename
            </DropdownMenuItem>
            <DropdownMenuItem
              onClick={() =>
                toggleStar.mutate({ id: project.id, starred: !marked })
              }
            >
              <Star /> {marked ? "Remove star" : "Star project"}
            </DropdownMenuItem>
            <DropdownMenuItem
              variant="destructive"
              onClick={() => setAction({ type: "delete", project })}
            >
              <Trash2 /> Delete
            </DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      </div>
    );
  };

  return (
    <div className="min-h-svh">
      <WorkspaceHeader back />
      <main className="mx-auto mt-6 w-11/12 max-w-290 pb-30 lg:mt-12">
        <div className="mb-8 flex items-center justify-between gap-3">
          <h1 className="text-4xl font-medium tracking-tighter lg:text-5xl">
            Projects
          </h1>
          <Button
            size="lg"
            className="h-10.5 px-5"
            onClick={() => setAction({ type: "new" })}
          >
            <Plus className="size-4.5" /> New project
          </Button>
        </div>
        <div className="mb-6 flex flex-wrap items-center justify-between gap-3 max-sm:gap-y-2">
          <nav aria-label="Projects" className="flex items-center gap-1">
            <Button
              variant="ghost"
              className="h-9.5 px-3 text-xs text-foreground aria-pressed:text-accent-foreground sm:px-3.5 sm:text-sm"
              aria-pressed={!starredOnly}
              onClick={() => section(false)}
            >
              <LayoutGrid /> All projects
            </Button>
            <Button
              variant="ghost"
              className="h-9.5 px-3 text-xs text-foreground aria-pressed:text-accent-foreground sm:px-3.5 sm:text-sm"
              aria-pressed={starredOnly}
              onClick={() => section(true)}
            >
              <Star /> Starred
            </Button>
          </nav>
          <div className="flex w-full items-center gap-2 sm:w-auto">
            <InputGroup className="h-10 w-auto flex-1 rounded-xl bg-background sm:flex-none">
              <InputGroupAddon>
                <Search />
              </InputGroupAddon>
              <InputGroupInput
                type="search"
                placeholder="Search projects"
                aria-label="Search projects"
                value={query}
                maxLength={120}
                onChange={(e) => setQuery(e.target.value)}
                className="h-full w-full text-sm sm:w-34 lg:w-50"
              />
            </InputGroup>
            <DropdownMenu>
              <DropdownMenuTrigger
                aria-label={"Sort by " + sorts.find(([id]) => id === sort)?.[1]}
                render={
                  <Button
                    variant="ghost"
                    className="rounded-xl px-2.5 text-foreground sm:px-3"
                  />
                }
              >
                <ListFilter className="size-4.5 sm:hidden" />
                <span className="hidden sm:inline">
                  {sorts.find(([id]) => id === sort)?.[1]}
                </span>
                <ChevronDown className="hidden size-3.5 sm:block" />
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end" className="w-40">
                {sorts.map(([id, label]) => (
                  <DropdownMenuItem key={id} onClick={() => setSort(id)}>
                    {label}
                    {sort === id && <Check className="ml-auto" />}
                  </DropdownMenuItem>
                ))}
              </DropdownMenuContent>
            </DropdownMenu>
            <ToggleGroup
              spacing={0}
              value={[grid ? "grid" : "list"]}
              onValueChange={([view]) => view && setGrid(view === "grid")}
              className="rounded-xl bg-muted p-0.5"
            >
              <ToggleGroupItem
                value="grid"
                aria-label="Grid view"
                className="size-8.5 rounded-lg text-muted-foreground aria-pressed:bg-background aria-pressed:text-foreground aria-pressed:shadow-xs"
              >
                <LayoutGrid />
              </ToggleGroupItem>
              <ToggleGroupItem
                value="list"
                aria-label="List view"
                className="size-8.5 rounded-lg text-muted-foreground aria-pressed:bg-background aria-pressed:text-foreground aria-pressed:shadow-xs"
              >
                <List className="size-4.5" />
              </ToggleGroupItem>
            </ToggleGroup>
          </div>
        </div>
        <section aria-label="Projects">
          {projects.length > 0 &&
            (grid ? (
              <div className="grid gap-x-6 gap-y-8.5 sm:grid-cols-2 lg:grid-cols-3">
                {projects.map((project) => (
                  <article key={project.id} className="group relative">
                    <Link
                      href={href(project)}
                      className="block rounded-xl outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-3"
                    >
                      <ProjectCover
                        project={project}
                        className="rounded-2xl shadow-sm transition-shadow group-hover:shadow-lg"
                      />
                      <div className="mt-3 mr-17 ml-1 min-w-0">
                        <strong className="block truncate font-medium tracking-tight transition-colors group-hover:text-primary">
                          {project.title}
                        </strong>
                        <small
                          suppressHydrationWarning
                          className="block text-xs text-muted-foreground"
                        >
                          {edited(project)}
                        </small>
                      </div>
                    </Link>
                    <div className="absolute right-0 bottom-1">
                      {tools(project)}
                    </div>
                  </article>
                ))}
              </div>
            ) : (
              <div>
                {projects.map((project) => (
                  <article
                    key={project.id}
                    className="group flex items-center border-t py-3"
                  >
                    <Link
                      href={href(project)}
                      className="flex min-w-0 flex-1 items-center gap-4.5 rounded-xl outline-none focus-visible:ring-2 focus-visible:ring-ring"
                    >
                      <ProjectCover
                        project={project}
                        className="w-28.5 shrink-0 rounded-lg"
                      />
                      <strong className="min-w-0 flex-1 truncate font-medium tracking-tight transition-colors group-hover:text-primary">
                        {project.title}
                      </strong>
                      <small
                        suppressHydrationWarning
                        className="w-1/4 text-xs text-muted-foreground"
                      >
                        {edited(project)}
                      </small>
                    </Link>
                    {tools(project)}
                  </article>
                ))}
              </div>
            ))}
          {result.isLoading ? (
            <ProjectSkeleton />
          ) : result.isError ? (
            <Problem
              title="Couldn’t load projects"
              retry={() => result.refetch()}
              className="py-22"
            />
          ) : (
            !projects.length && (
              <Empty className="rounded-3xl bg-muted py-22">
                <EmptyHeader>
                  <EmptyMedia className="mb-1 text-primary">
                    {search ? (
                      <Search className="size-6" />
                    ) : starredOnly ? (
                      <Star className="size-6" />
                    ) : (
                      <FolderOpen className="size-6" />
                    )}
                  </EmptyMedia>
                  <EmptyTitle className="text-lg font-semibold tracking-tight wrap-anywhere">
                    {search
                      ? `No matches for “${search}”`
                      : starredOnly
                        ? "No starred projects yet"
                        : "No projects yet"}
                  </EmptyTitle>
                  <EmptyDescription>
                    {search
                      ? "Check the spelling or try a shorter name."
                      : starredOnly
                        ? "Click the star on a project to keep it here."
                        : "Projects you create will appear here."}
                  </EmptyDescription>
                </EmptyHeader>
                {(search || starredOnly) && (
                  <EmptyContent>
                    <Button
                      variant="link"
                      onClick={() => (search ? setQuery("") : section(false))}
                    >
                      {search ? "Clear search" : "Browse projects"}
                    </Button>
                  </EmptyContent>
                )}
              </Empty>
            )
          )}
          {result.hasNextPage && (
            <LoadMore
              loading={result.isFetchingNextPage}
              onVisible={() => void result.fetchNextPage()}
            />
          )}
        </section>
      </main>
      {action && (
        <ProjectDialog action={action} onClose={() => setAction(null)} />
      )}
    </div>
  );
}

/** Loads the next page once the end of the list comes within a screen of the viewport. */
function LoadMore({
  loading,
  onVisible,
}: {
  loading: boolean;
  onVisible: () => void;
}) {
  const sentinel = useRef<HTMLDivElement>(null);
  const latest = useRef(onVisible);
  useEffect(() => {
    latest.current = onVisible;
  });
  useEffect(() => {
    const node = sentinel.current;
    if (!node || loading) return;
    const observer = new IntersectionObserver(
      ([entry]) => entry?.isIntersecting && latest.current(),
      { rootMargin: "0px 0px 100% 0px" },
    );
    observer.observe(node);
    return () => observer.disconnect();
  }, [loading]);
  return (
    <div
      ref={sentinel}
      role="status"
      className="flex h-20 items-center justify-center text-muted-foreground"
    >
      {loading && (
        <>
          <LoaderCircle className="size-5 animate-spin" />
          <span className="sr-only">Loading more projects…</span>
        </>
      )}
    </div>
  );
}
