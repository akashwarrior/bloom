"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { ArrowUpRight, Check, LogOut } from "lucide-react";
import { toast } from "sonner";
import { Plant } from "@/components/brand";
import { usePreferences } from "@/components/providers/preferences-provider";
import { Avatar, AvatarFallback } from "@/components/ui/avatar";
import { Button } from "@/components/ui/button";
import {
  Field,
  FieldContent,
  FieldDescription,
  FieldLabel,
} from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Separator } from "@/components/ui/separator";
import { Switch } from "@/components/ui/switch";
import { useBilling } from "@/hooks/use-billing";
import { authClient } from "@/lib/auth-client";
import { PLANS } from "@/lib/billing";
import type { UserPreferences } from "@/lib/preferences";
import { WorkspaceHeader } from "./header";
import { periodText } from "./plans";
import { initial, useWorkspaceUser } from "./workspace-user";

type ToggleKey = Exclude<
  keyof UserPreferences,
  "homeTheme" | "homeRecents" | "homeMotion"
>;

const groups: [string, [ToggleKey, string, string][]][] = [
  [
    "Notifications",
    [
      [
        "completionSound",
        "Completion sound",
        "Play a chime when a build finishes.",
      ],
      [
        "completionNotification",
        "Browser notifications",
        "Get notified when a build finishes in another tab.",
      ],
      [
        "productEmails",
        "Product updates",
        "Receive occasional emails about new features.",
      ],
    ],
  ],
  [
    "Preferences",
    [
      [
        "reduceMotion",
        "Reduce motion",
        "Limit animations in Bloom and on your home screen.",
      ],
      [
        "earlyAccess",
        "Early access",
        "Try experimental features as they become available.",
      ],
    ],
  ],
];

export function SettingsScreen() {
  return (
    <div className="min-h-svh">
      <WorkspaceHeader back />
      <main className="mx-auto mt-5 w-11/12 max-w-250 pb-30 text-sm lg:mt-14">
        <h1 className="mb-7.5 text-4xl font-medium tracking-tighter lg:text-5xl">
          Settings
        </h1>
        <div className="grid gap-10 md:grid-cols-12 md:gap-x-18">
          <div className="md:col-span-5">
            <Identity />
            <PlanLink />
          </div>
          <div className="grid content-start gap-8 md:col-span-7">
            {groups.map(([title, items]) => (
              <Toggles key={title} title={title} items={items} />
            ))}
          </div>
        </div>
      </main>
    </div>
  );
}

function Identity() {
  const user = useWorkspaceUser();
  const router = useRouter();
  const [draft, setDraft] = useState(user.name);
  const [busy, setBusy] = useState(false);
  const name = draft.trim();

  async function save() {
    if (!name || busy || name === user.name) return;
    setBusy(true);
    try {
      const { error } = await authClient.updateUser({ name });
      if (error) throw new Error(error.message || "Could not update profile");
      router.refresh();
      toast.success("Name updated");
    } catch (error) {
      toast.error(
        error instanceof Error ? error.message : "Could not update profile",
      );
    } finally {
      setBusy(false);
    }
  }

  async function logout() {
    setBusy(true);
    try {
      const { error } = await authClient.signOut();
      if (error) throw new Error(error.message || "Could not log out");
      router.replace("/login");
      router.refresh();
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Could not log out");
      setBusy(false);
    }
  }

  return (
    <section className="md:rounded-3xl md:border md:p-6">
      <div className="flex items-center gap-3.5">
        <Avatar className="size-14.5 after:hidden">
          <AvatarFallback className="bg-accent text-2xl font-medium text-accent-foreground">
            {initial(user.name)}
          </AvatarFallback>
        </Avatar>
        <div className="min-w-0">
          <h2 className="text-2xl font-medium tracking-tight wrap-anywhere">
            {user.name}
          </h2>
          <p className="mt-0.5 text-muted-foreground wrap-anywhere">
            {user.email}
          </p>
        </div>
      </div>
      <form
        className="mt-5.5 mb-3.5 flex items-end gap-2.5 md:flex-col md:items-stretch md:gap-4"
        onSubmit={(e) => {
          e.preventDefault();
          void save();
        }}
      >
        <Field className="flex-1 gap-2">
          <FieldLabel htmlFor="display-name">Display name</FieldLabel>
          <Input
            id="display-name"
            autoComplete="name"
            maxLength={80}
            required
            disabled={busy}
            value={draft}
            onChange={(e) => setDraft(e.target.value)}
            className="h-11 text-sm"
          />
        </Field>
        <Button
          type="submit"
          size="lg"
          className="h-11 px-3.5 max-md:text-xs disabled:bg-secondary disabled:text-muted-foreground disabled:opacity-100 md:h-10.5"
          disabled={busy || !name || name === user.name}
        >
          Save name
        </Button>
      </form>
      <div className="flex flex-wrap items-center justify-between gap-x-5 gap-y-3 text-xs text-muted-foreground">
        <p className="flex items-center gap-1.5">
          {user.emailVerified ? (
            <>
              <Check className="size-3.75" /> Email verified
            </>
          ) : (
            "Email unverified"
          )}
        </p>
        <Button
          variant="link"
          size="sm"
          className="px-0 text-muted-foreground"
          onClick={logout}
          disabled={busy}
        >
          <LogOut /> Log out
        </Button>
      </div>
    </section>
  );
}

function PlanLink() {
  const { data } = useBilling();
  return (
    <Link
      href="/plans"
      className="mt-4.5 flex items-center gap-3 rounded-2xl bg-accent/70 p-4.5 transition-colors hover:bg-accent"
    >
      {data && <Plant plan={data.plan} className="size-8" />}
      <span className="min-w-0">
        <strong className="block text-base font-semibold tracking-tight">
          {data ? PLANS[data.plan].name + " plan" : "Plans & credits"}
        </strong>
        <small
          suppressHydrationWarning
          className="mt-0.5 block text-xs text-muted-foreground"
        >
          {data
            ? data.credits + " credits left · " + periodText(data)
            : "Manage billing"}
        </small>
      </span>
      <ArrowUpRight className="ml-auto size-4.5 shrink-0" />
    </Link>
  );
}

function Toggles({
  title,
  items,
}: {
  title: string;
  items: [ToggleKey, string, string][];
}) {
  const { preferences, updatePreferences } = usePreferences();

  async function toggle(key: ToggleKey, checked: boolean) {
    if (key === "completionNotification" && checked) {
      if (!("Notification" in window))
        return toast.error("This browser doesn't support notifications.");
      try {
        if ((await Notification.requestPermission()) !== "granted")
          return toast.error(
            "Allow notifications for Bloom in your browser settings first.",
          );
      } catch {
        return toast.error("Could not enable browser notifications.");
      }
    }
    void updatePreferences({ [key]: checked }).catch(() => {});
  }

  return (
    <section>
      <h2 className="mb-1.5 text-2xl font-medium tracking-tight">{title}</h2>
      {items.map(([key, name, hint], i) => (
        <div key={key}>
          {i > 0 && <Separator />}
          <Field
            orientation="horizontal"
            className="justify-between gap-6 py-4"
          >
            <FieldContent>
              <FieldLabel
                htmlFor={key}
                className="cursor-pointer text-base font-semibold tracking-tight"
              >
                {name}
              </FieldLabel>
              <FieldDescription>{hint}</FieldDescription>
            </FieldContent>
            <Switch
              id={key}
              checked={preferences[key]}
              onCheckedChange={(checked) => void toggle(key, checked)}
            />
          </Field>
        </div>
      ))}
    </section>
  );
}
