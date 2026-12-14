"use client";

import { useState } from "react";
import { X } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Field, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import {
  useDeleteProject,
  useRenameProject,
  useStartProject,
  type ProjectListItem,
} from "@/hooks/use-projects";
import { BRIEF_LIMIT } from "@/lib/examples";

export type ProjectAction =
  { type: "new" } | { type: "rename" | "delete"; project: ProjectListItem };

export function ProjectDialog({
  action,
  onClose,
}: {
  action: ProjectAction;
  onClose: () => void;
}) {
  const { start, pending: starting } = useStartProject();
  const rename = useRenameProject();
  const remove = useDeleteProject();
  const project = action.type === "new" ? null : action.project;
  const [title, setTitle] = useState(project?.title ?? "");
  const [brief, setBrief] = useState("");
  const pending = starting || rename.isPending || remove.isPending;
  const deleting = action.type === "delete";
  const fresh = action.type === "new";

  async function commit() {
    if (pending) return;
    if (action.type === "new") {
      await start({ title: title.trim(), brief }).catch(() => {});
      return;
    }
    try {
      if (action.type === "rename") {
        await rename.mutateAsync({
          id: action.project.id,
          title: title.trim(),
        });
        toast.success("Project renamed");
      } else {
        await remove.mutateAsync({ id: action.project.id });
        toast.success("Project deleted");
      }
      onClose();
    } catch (err) {
      toast.error(
        err instanceof Error ? err.message : "Could not update project",
      );
    }
  }

  return (
    <Dialog open onOpenChange={(open) => !open && !pending && onClose()}>
      <DialogContent showCloseButton={false}>
        <DialogHeader className="gap-3">
          <div className="flex items-start justify-between gap-3">
            <DialogTitle className="text-2xl font-medium tracking-tight wrap-anywhere">
              {fresh
                ? "New project"
                : deleting
                  ? "Delete project?"
                  : "Rename project"}
            </DialogTitle>
            <DialogClose
              render={
                <Button variant="ghost" size="icon-sm" aria-label="Close" />
              }
            >
              <X className="size-4.5" />
            </DialogClose>
          </div>
          <DialogDescription className="wrap-anywhere">
            {deleting
              ? "This will remove “" + project?.title + "” permanently."
              : fresh
                ? "Add a prompt to start building right away, or leave it blank."
                : "Choose a name you’ll recognize."}
          </DialogDescription>
        </DialogHeader>
        <form
          className="grid gap-4"
          onSubmit={(e) => {
            e.preventDefault();
            if (deleting || title.trim()) void commit();
          }}
        >
          {!deleting && (
            <Field className="mt-2 gap-2">
              <FieldLabel htmlFor="project-name">Project name</FieldLabel>
              <Input
                id="project-name"
                autoFocus
                required
                maxLength={120}
                placeholder="Untitled project"
                value={title}
                onChange={(e) => setTitle(e.target.value)}
              />
            </Field>
          )}
          {fresh && (
            <Field className="gap-2">
              <FieldLabel htmlFor="project-brief">Prompt (optional)</FieldLabel>
              <Textarea
                id="project-brief"
                rows={4}
                maxLength={BRIEF_LIMIT}
                placeholder="Describe what you want to build…"
                value={brief}
                onChange={(e) => setBrief(e.target.value)}
                className="field-sizing-fixed min-h-28 resize-y"
              />
            </Field>
          )}
          <DialogFooter className="mt-3 items-center gap-4.5">
            <Button
              type="button"
              variant="link"
              className="text-foreground"
              onClick={onClose}
              disabled={pending}
            >
              Cancel
            </Button>
            <Button
              type="submit"
              size="lg"
              variant={deleting ? "destructive" : "default"}
              disabled={pending || (!deleting && !title.trim())}
            >
              {pending
                ? "Saving…"
                : fresh
                  ? "Create project"
                  : deleting
                    ? "Delete project"
                    : "Save changes"}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
