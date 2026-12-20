"use client";

import Link from "next/link";
import { useState, type ReactNode } from "react";
import {
  ArrowLeft,
  Check,
  ChevronDown,
  CodeXml,
  Globe,
  History,
  Maximize2,
  MessageSquare,
  Minimize2,
  Monitor,
  MousePointer2,
  PanelsTopLeft,
  RotateCw,
  Smartphone,
} from "lucide-react";
import { toast } from "sonner";
import { BloomLogo, Bud } from "@/components/brand";
import { Avatar, AvatarFallback } from "@/components/ui/avatar";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  Popover,
  PopoverContent,
  PopoverTitle,
  PopoverTrigger,
} from "@/components/ui/popover";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Separator } from "@/components/ui/separator";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@/components/ui/tooltip";
import { initial, useWorkspaceUser } from "@/components/workspace/workspace-user";
import { useBilling } from "@/hooks/use-billing";
import { useRenameProject } from "@/hooks/use-projects";
import { cn } from "@/lib/utils";
import { useEditor, type Panel } from "./session";

export function Tool({
  label,
  children,
  onClick,
  on,
  className,
  wide = false,
}: {
  label: string;
  children: ReactNode;
  onClick: () => void;
  on?: boolean;
  className?: string;
  wide?: boolean;
}) {
  return (
    <Tooltip>
      <TooltipTrigger
        delay={450}
        render={
          <Button
            variant="ghost"
            size={wide ? "sm" : "icon-sm"}
            aria-label={label}
            aria-pressed={on}
            onClick={onClick}
            className={cn("min-w-8 rounded-lg", className)}
          />
        }
      >
        {children}
      </TooltipTrigger>
      <TooltipContent sideOffset={8}>{label}</TooltipContent>
    </Tooltip>
  );
}

export function TopBar() {
  const user = useWorkspaceUser();
  const s = useEditor();
  return (
    <header className="flex shrink-0 flex-wrap items-center gap-x-4 px-3 pt-2 md:h-14 md:flex-nowrap md:gap-x-6 md:px-4.5 md:pt-0 lg:gap-x-9">
      <div className="flex w-full min-w-0 items-center gap-3 md:contents">
        <ProjectMenu />
        {s.panel !== "files" && !s.full && (
          <PreviewControls
            className={cn(
              "md:order-3",
              s.panel !== "preview" && "max-md:hidden",
            )}
          />
        )}
        <div
          className={cn(
            "ml-auto flex shrink-0 items-center gap-3.5 md:order-4",
            (s.panel === "preview" || s.panel === "history") && "max-md:hidden",
          )}
        >
          <Credits />
          <Link href="/settings" aria-label="Settings" className="rounded-full">
            <Avatar className="size-8.5 after:hidden">
              <AvatarFallback className="bg-accent text-sm font-semibold text-accent-foreground hover:bg-primary/15">
                {initial(user.name)}
              </AvatarFallback>
            </Avatar>
          </Link>
        </div>
      </div>
      <Modes />
    </header>
  );
}

function ProjectMenu() {
  const s = useEditor();
  const rename = useRenameProject();
  const [open, setOpen] = useState(false);
  const [name, setName] = useState(s.title);
  return (
    <div className="flex min-w-0 max-w-90 items-center gap-2.5 md:order-1">
      <Link
        href="/projects"
        aria-label="Back to projects"
        title="Back to projects"
        className="group/back relative grid size-7.5 shrink-0 place-items-center rounded-lg text-primary"
      >
        <BloomLogo className="size-7.5 transition-opacity group-hover/back:opacity-0" />
        <ArrowLeft className="absolute size-5 opacity-0 transition-opacity group-hover/back:opacity-100" />
      </Link>
      <Separator orientation="vertical" className="mr-px ml-1.5 h-5" />
      <Popover open={open} onOpenChange={setOpen}>
        <PopoverTrigger
          render={
            <Button
              variant="ghost"
              className="h-auto min-w-0 rounded-lg px-1.5 py-1.5 text-base font-semibold tracking-tight text-foreground"
            />
          }
        >
          <strong className="truncate font-semibold">{name}</strong>
          <ChevronDown className="size-4 text-muted-foreground" />
        </PopoverTrigger>
        <PopoverContent
          align="start"
          sideOffset={12}
          className="w-64 gap-1 p-3"
        >
          <PopoverTitle className="px-1 pt-0.5 pb-1.5 text-sm">
            Project name
          </PopoverTitle>
          <form
            className="mb-1.5 flex items-center gap-1.5"
            onSubmit={async (e) => {
              e.preventDefault();
              const next = String(
                new FormData(e.currentTarget).get("name"),
              ).trim();
              if (!next || next === name) return setOpen(false);
              try {
                const project = await rename.mutateAsync({
                  id: s.projectId,
                  title: next,
                });
                setName(project.title);
                setOpen(false);
                toast.success("Project renamed");
              } catch (error) {
                toast.error(
                  error instanceof Error
                    ? error.message
                    : "Failed to rename project",
                );
              }
            }}
          >
            <Input
              name="name"
              aria-label="Project name"
              maxLength={80}
              required
              defaultValue={name}
              className="h-9 text-sm"
            />
            <Button
              size="icon"
              aria-label="Save name"
              disabled={rename.isPending}
              className="rounded-lg"
            >
              <Check />
            </Button>
          </form>
          <Button
            variant="ghost"
            className="justify-start rounded-lg text-foreground"
            render={<Link href="/projects" />}
            nativeButton={false}
          >
            <PanelsTopLeft /> All projects
          </Button>
          <Button
            variant="ghost"
            className="justify-start rounded-lg text-foreground"
            render={<Link href="/home" />}
            nativeButton={false}
          >
            <ArrowLeft /> Back home
          </Button>
        </PopoverContent>
      </Popover>
    </div>
  );
}

// Desktop shows chat beside the preview, so its first tab is Preview. Phones show one panel at a time.
const modes: {
  id: Panel;
  Icon: typeof MessageSquare;
  label: string;
  desktop: boolean;
  mobile: boolean;
}[] = [
  {
    id: "chat",
    Icon: PanelsTopLeft,
    label: "Preview",
    desktop: true,
    mobile: false,
  },
  {
    id: "chat",
    Icon: MessageSquare,
    label: "Chat",
    desktop: false,
    mobile: true,
  },
  {
    id: "preview",
    Icon: PanelsTopLeft,
    label: "Preview",
    desktop: false,
    mobile: true,
  },
  { id: "files", Icon: CodeXml, label: "Files", desktop: true, mobile: true },
  {
    id: "history",
    Icon: History,
    label: "History",
    desktop: true,
    mobile: true,
  },
];

function Modes() {
  const s = useEditor();
  return (
    <nav
      aria-label="Editor tools"
      className="flex basis-full gap-1 py-2 md:order-2 md:basis-auto md:py-0"
    >
      {modes.map(({ id, Icon, label, desktop, mobile }) => (
        <Button
          key={label + id}
          variant="ghost"
          aria-label={label}
          aria-pressed={s.panel === id}
          onClick={() => s.show(id)}
          className={cn(
            "h-9 flex-1 rounded-xl px-2.75 text-sm md:h-8.5 md:flex-none md:text-xs",
            !desktop && "md:hidden",
            !mobile && "max-md:hidden",
          )}
        >
          <Icon className="hidden md:block" />
          {label}
        </Button>
      ))}
    </nav>
  );
}

export function PreviewControls({ className }: { className?: string }) {
  const s = useEditor();
  return (
    <div
      className={cn(
        "flex min-w-0 items-center justify-between gap-3 max-md:ml-auto md:flex-1",
        className,
      )}
    >
      <ToggleGroup
        spacing={0.5}
        value={[s.phone ? "phone" : "desktop"]}
        onValueChange={([value]) => value && s.setPhone(value === "phone")}
        className="hidden md:flex"
      >
        <ToggleGroupItem
          value="desktop"
          aria-label="Desktop preview"
          className="size-8 rounded-lg text-muted-foreground aria-pressed:bg-accent aria-pressed:text-accent-foreground"
        >
          <Monitor />
        </ToggleGroupItem>
        <ToggleGroupItem
          value="phone"
          aria-label="Phone preview"
          className="size-8 rounded-lg text-muted-foreground aria-pressed:bg-accent aria-pressed:text-accent-foreground"
        >
          <Smartphone />
        </ToggleGroupItem>
      </ToggleGroup>
      <Select
        value={s.path}
        onValueChange={(value) => value && s.navigate(value)}
      >
        <SelectTrigger
          aria-label="Preview page"
          className="h-8 w-20 min-w-0 gap-2 rounded-xl border-0 bg-muted px-3 text-xs text-muted-foreground shadow-none md:w-80 md:max-w-2/5 md:flex-1"
        >
          <Globe className="size-3.75 shrink-0" />
          <SelectValue className="truncate" />
        </SelectTrigger>
        <SelectContent>
          {s.routes.map((route) => (
            <SelectItem key={route} value={route}>
              {route}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
      <div className="flex items-center gap-0.5">
        {s.panel !== "history" && (
          <Tool
            wide
            label="Select element"
            on={s.selecting}
            onClick={() => {
              if (!s.selecting && s.panel === "chat") s.show("chat");
              s.setSelecting(!s.selecting);
            }}
            className="gap-1.5 px-2 text-foreground max-lg:w-8 aria-pressed:bg-accent aria-pressed:text-accent-foreground lg:px-2.5"
          >
            <MousePointer2 />
            <span className="hidden text-xs font-medium lg:inline">
              {s.selecting ? "Selecting" : "Select"}
            </span>
          </Tool>
        )}
        <Tool label="Reload preview" onClick={s.refresh}>
          <RotateCw />
        </Tool>
        <Tool
          label={s.full ? "Exit full screen" : "Full screen"}
          onClick={() => s.setFull(!s.full)}
        >
          {s.full ? <Minimize2 /> : <Maximize2 />}
        </Tool>
      </div>
    </div>
  );
}

function Credits() {
  const { data } = useBilling();
  return (
    <Link
      href="/plans"
      aria-label={data ? data.credits + " credits" : "Plans and credits"}
      className="hidden items-center gap-2 rounded-full bg-accent px-3.25 py-2 text-xs font-medium whitespace-nowrap text-accent-foreground transition-colors hover:bg-primary/15 md:flex"
    >
      <Bud className="size-4" />
      {data
        ? data.credits + (data.credits === 1 ? " credit" : " credits")
        : "Credits"}
    </Link>
  );
}
