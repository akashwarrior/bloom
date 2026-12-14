"use client";

import Link from "next/link";
import { useState, useSyncExternalStore } from "react";
import { ArrowRight, Check, Shuffle, X } from "lucide-react";
import { toast } from "sonner";
import { Bud, Sprouts } from "@/components/brand";
import { usePreferences } from "@/components/providers/preferences-provider";
import { Button } from "@/components/ui/button";
import {
  Field,
  FieldContent,
  FieldDescription,
  FieldLabel,
} from "@/components/ui/field";
import { PromptInputAddButton } from "@/components/prompt-input/prompt-controls";
import { PromptInputDictation } from "@/components/prompt-input/prompt-dictation";
import {
  PromptInput,
  PromptInputActions,
  PromptInputAttachments,
  PromptInputBody,
  PromptInputSubmit,
  PromptInputTextarea,
  PromptInputTools,
} from "@/components/prompt-input/prompt-input";
import {
  Item,
  ItemContent,
  ItemDescription,
  ItemMedia,
  ItemTitle,
} from "@/components/ui/item";
import { PopoverTitle } from "@/components/ui/popover";
import { Separator } from "@/components/ui/separator";
import { Switch } from "@/components/ui/switch";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { useBilling } from "@/hooks/use-billing";
import { useProjects, useStartProject } from "@/hooks/use-projects";
import { BRIEF_LIMIT, examplePrompts } from "@/lib/examples";
import {
  DEFAULT_PREFERENCES,
  HOME_THEMES,
  type HomeTheme,
} from "@/lib/preferences";
import { cn } from "@/lib/utils";
import { WorkspaceHeader } from "./header";
import { HomeScene, ThemeSwatch } from "./home-scene";
import { edited, ProjectMark } from "./project-art";
import { Problem, ProjectSkeleton } from "./states";
import { useWorkspaceUser } from "./workspace-user";

type Appearance = {
  homeTheme: HomeTheme;
  homeMotion: boolean;
  homeRecents: boolean;
};

const defaultAppearance: Appearance = {
  homeTheme: DEFAULT_PREFERENCES.homeTheme,
  homeMotion: DEFAULT_PREFERENCES.homeMotion,
  homeRecents: DEFAULT_PREFERENCES.homeRecents,
};

function watchMotion(update: () => void) {
  const query = window.matchMedia("(prefers-reduced-motion: reduce)");
  query.addEventListener("change", update);
  return () => query.removeEventListener("change", update);
}

export function HomeScreen() {
  const user = useWorkspaceUser();
  const { preferences, updatePreferences } = usePreferences();
  const systemReduced = useSyncExternalStore(
    watchMotion,
    () => window.matchMedia("(prefers-reduced-motion: reduce)").matches,
    () => false,
  );
  const reduced = systemReduced || preferences.reduceMotion;
  const [draft, setDraft] = useState<Appearance | null>(null);
  const appearance: Appearance = draft ?? {
    homeTheme: preferences.homeTheme,
    homeMotion: preferences.homeMotion,
    homeRecents: preferences.homeRecents,
  };
  const motion = appearance.homeMotion && !reduced;
  const dock = appearance.homeTheme === "Dock";

  const recent = useProjects({ limit: 3 });
  const firstProject =
    !recent.projects.length && !recent.isLoading && !recent.isError;
  const [brief, setBrief] = useState("");
  const project = useStartProject();
  const first = user.name.trim().split(/ +/)[0];

  async function save() {
    if (!draft) return;
    const next = draft;
    setDraft(null);
    try {
      await updatePreferences(next);
      toast.success("Home updated");
    } catch {
      // Rollback + error toast handled in PreferencesProvider.
    }
  }

  const customize = (
    <>
      <div className="mb-3 ml-1 flex items-center justify-between">
        <PopoverTitle className="text-lg font-semibold tracking-tight">
          Customize home
        </PopoverTitle>
        <Button
          variant="ghost"
          size="icon-sm"
          className="rounded-full"
          aria-label="Close without saving"
          onClick={() => setDraft(null)}
        >
          <X className="size-4.5" />
        </Button>
      </div>
      <ToggleGroup
        aria-label="Theme"
        orientation="vertical"
        spacing={0.75}
        value={[appearance.homeTheme]}
        onValueChange={([theme]) =>
          theme && setDraft({ ...appearance, homeTheme: theme as HomeTheme })
        }
        className="w-full"
      >
        {HOME_THEMES.map((theme) => (
          <ToggleGroupItem
            key={theme}
            value={theme}
            className="h-auto justify-start gap-3.5 rounded-xl py-1.5 pr-3 pl-1.5 hover:bg-muted aria-pressed:bg-accent aria-pressed:text-accent-foreground"
          >
            <ThemeSwatch theme={theme} />
            {theme}
            {appearance.homeTheme === theme && (
              <Check className="ml-auto size-4.5" strokeWidth={2.5} />
            )}
          </ToggleGroupItem>
        ))}
      </ToggleGroup>
      <Separator className="mt-3" />
      <div className="grid gap-1 px-1.5 py-2">
        <Field orientation="horizontal" className="min-h-9.5 justify-between">
          <FieldLabel htmlFor="home-recents" className="font-normal">
            Show recent projects
          </FieldLabel>
          <Switch
            id="home-recents"
            size="sm"
            checked={appearance.homeRecents}
            onCheckedChange={(homeRecents) =>
              setDraft({ ...appearance, homeRecents })
            }
          />
        </Field>
        <Field orientation="horizontal" className="min-h-9.5 justify-between">
          <FieldContent>
            <FieldLabel htmlFor="home-motion" className="font-normal">
              Animations
            </FieldLabel>
            {reduced && (
              <FieldDescription className="text-xs">
                Disabled by reduced motion
              </FieldDescription>
            )}
          </FieldContent>
          <Switch
            id="home-motion"
            size="sm"
            checked={motion}
            disabled={reduced}
            onCheckedChange={(homeMotion) =>
              setDraft({ ...appearance, homeMotion })
            }
          />
        </Field>
      </div>
      <Separator className="mb-3.5" />
      <div className="flex items-center gap-1">
        <Button
          variant="ghost"
          size="sm"
          className="mr-auto"
          onClick={() => setDraft(defaultAppearance)}
        >
          Reset
        </Button>
        <Button
          variant="ghost"
          size="sm"
          className="text-foreground"
          onClick={() => setDraft(null)}
        >
          Cancel
        </Button>
        <Button variant="contrast" onClick={() => void save()}>
          Save
        </Button>
      </div>
    </>
  );

  return (
    <div
      className={cn(
        "flex min-h-svh flex-col overflow-hidden",
        dock &&
          "bg-linear-to-b from-background from-45% via-accent/40 via-80% to-accent",
      )}
    >
      <WorkspaceHeader
        customize={{
          open: !!draft,
          onOpenChange: (open) => setDraft(open ? appearance : null),
          content: customize,
        }}
      />
      <main
        className={cn(
          "relative z-10 mx-auto my-auto w-11/12 max-w-182 pt-7 pb-2 lg:pt-14 lg:pb-8",
          dock && "pb-26 lg:pb-34",
        )}
      >
        <div className="group/launch">
          {dock && <Sprouts className="mx-auto mb-3.5 w-28 lg:w-33" />}
          <h1 className="text-center text-3xl font-medium tracking-tighter text-balance sm:text-display sm:leading-tight">
            {!dock && (
              <>
                <Bud className="-mt-1 size-7 -rotate-9 sm:-mt-2 sm:size-9 transition-transform group-focus-within/launch:-translate-y-1 group-focus-within/launch:rotate-7 lg:size-13" />{" "}
              </>
            )}
            {firstProject
              ? "what will you build?"
              : first && first.length < 15
                ? "what’s next, " + first + "?"
                : "what’s next?"}
          </h1>
          <PromptInput
            value={brief}
            onValueChange={setBrief}
            maxLength={BRIEF_LIMIT}
            status={project.pending ? "submitted" : "ready"}
            disabled={project.pending}
            onSubmit={({ text, files }) =>
              project.start({
                brief: text,
                files: files.map((entry) => entry.file),
              })
            }
            className="mt-6 lg:mt-8"
          >
            <PromptInputBody className="p-3 lg:p-3.5">
              <PromptInputAttachments />
              <PromptInputTextarea
                id="home-prompt"
                aria-label="Project prompt"
                placeholder="Describe the app or website you want to build…"
                className="min-h-20 text-base lg:min-h-22 lg:text-lg"
              />
              <PromptInputTools>
                <PromptInputAddButton />
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  className="h-9 rounded-lg px-2.5 font-normal text-muted-foreground"
                  onClick={() => {
                    const choices = Object.values(examplePrompts).filter(
                      (prompt) => prompt !== brief,
                    );
                    setBrief(
                      choices[Math.floor(Math.random() * choices.length)],
                    );
                  }}
                >
                  <Shuffle /> Inspire me
                </Button>
              </PromptInputTools>
              <PromptInputActions>
                <PromptInputDictation />
                <PromptInputSubmit />
              </PromptInputActions>
            </PromptInputBody>
          </PromptInput>
        </div>
        <CreditsNotice />
        {appearance.homeRecents && <Recent result={recent} />}
      </main>
      <HomeScene theme={appearance.homeTheme} motion={motion} />
    </div>
  );
}

function CreditsNotice() {
  const { data } = useBilling();
  if (data?.credits !== 0) return null;
  return (
    <aside
      role="status"
      className="mt-5 flex items-center gap-2.5 rounded-2xl bg-accent/70 px-4 py-3.5 text-sm text-muted-foreground"
    >
      <Bud />
      <span>You’re out of credits. You can still draft a project.</span>
      <Link
        href="/plans"
        className="ml-auto flex items-center gap-1.5 font-medium whitespace-nowrap text-accent-foreground underline-offset-4 hover:underline"
      >
        Add credits <ArrowRight className="size-3.5" />
      </Link>
    </aside>
  );
}

function Recent({ result }: { result: ReturnType<typeof useProjects> }) {
  if (result.isLoading)
    return (
      <div className="mt-8.5">
        <ProjectSkeleton compact count={3} />
      </div>
    );
  if (result.isError)
    return (
      <Problem
        title="Couldn’t load recent projects"
        retry={() => result.refetch()}
        className="mt-6 flex-row p-4.5"
      />
    );
  if (!result.projects.length) return null;
  return (
    <div className="mt-8.5">
      <div className="mb-3 flex items-center justify-between px-0.5 text-sm font-medium">
        Recent projects
        <Link
          href="/projects"
          className="flex items-center gap-1.5 text-xs text-muted-foreground transition-colors hover:text-primary sm:text-sm"
        >
          View all <ArrowRight className="size-3.5" />
        </Link>
      </div>
      <section
        aria-label="Recent projects"
        className="grid gap-1 sm:grid-cols-3 sm:gap-3"
      >
        {result.projects.map((project) => (
          <Item
            key={project.id}
            variant="outline"
            render={
              <Link href={"/projects/" + encodeURIComponent(project.id)} />
            }
            className="flex-nowrap gap-3 rounded-2xl border-transparent bg-transparent p-0 py-1.5 transition-all sm:border-border sm:bg-background sm:p-3 sm:hover:-translate-y-0.5 sm:hover:border-primary/25 sm:hover:shadow-sm"
          >
            <ItemMedia>
              <ProjectMark project={project} />
            </ItemMedia>
            <ItemContent className="min-w-0 flex-row items-center justify-between gap-3 sm:flex-col sm:items-start sm:gap-0.5">
              <ItemTitle className="block w-full truncate">
                {project.title}
              </ItemTitle>
              <ItemDescription
                suppressHydrationWarning
                className="shrink-0 text-xs"
              >
                {edited(project)}
              </ItemDescription>
            </ItemContent>
          </Item>
        ))}
      </section>
    </div>
  );
}
