"use client";

import Image from "next/image";
import { useState } from "react";
import type { FileUIPart } from "ai";
import { ChevronLeft, ChevronRight, Download, ImageOff, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog";
import { cn } from "@/lib/utils";

function Picture({
  file,
  className,
}: {
  file: ViewerImage;
  className?: string;
}) {
  const [failed, setFailed] = useState(false);
  if (failed)
    return (
      <span className="flex size-full flex-col items-center justify-center gap-1.25 px-1.5 py-3 text-xs text-muted-foreground">
        <ImageOff className="size-4.5" />
        Image unavailable
      </span>
    );
  return (
    <Image
      unoptimized
      width={320}
      height={200}
      src={file.url}
      alt={file.filename || "Attached image"}
      onError={() => setFailed(true)}
      className={className}
    />
  );
}

type ViewerImage = Pick<FileUIPart, "url" | "filename">;

/** Images attached to a chat message, or produced by a run, opened full size in a viewer. */
export function MessageImages({
  images,
  editing = false,
  align = "end",
}: {
  images: ViewerImage[];
  editing?: boolean;
  align?: "start" | "end";
}) {
  const [selected, select] = useState(0);
  const total = images.length;
  const count = Math.min(4, total);
  const file = images[selected] ?? images[0]!;
  const name = file.filename || "Attached image";
  const move = (offset: number) => select((selected + offset + total) % total);
  return (
    <Dialog>
      <div
        className={cn(
          "my-0.5 grid gap-1.25 rounded-2xl",
          align === "end" ? "self-end" : "self-start",
          count === 1
            ? "flex w-60 max-w-11/12 justify-end"
            : count === 3
              ? "w-67 max-w-11/12 grid-cols-3"
              : "w-67 max-w-11/12 grid-cols-2",
          editing && "outline-2 outline-offset-2 outline-primary",
        )}
      >
        {images.slice(0, 4).map((image, index) => (
          <DialogTrigger
            key={index}
            onClick={() => select(index)}
            title={image.filename}
            aria-label={`Preview ${image.filename || "image"} (${index + 1} of ${total})`}
            className={cn(
              "relative grid w-full min-w-0 cursor-zoom-in place-items-center overflow-hidden rounded-xl bg-muted ring-1 ring-foreground/10 ring-inset hover:brightness-95",
              count === 1
                ? "aspect-4/3 rounded-2xl"
                : count === 3
                  ? "aspect-square"
                  : "aspect-4/3",
            )}
          >
            <Picture
              key={image.url}
              file={image}
              className="absolute inset-0 size-full object-cover"
            />
            {index === 3 && total > 4 && (
              <span className="absolute inset-0 grid place-items-center bg-foreground/50 text-lg font-semibold text-background">
                +{total - 4}
              </span>
            )}
          </DialogTrigger>
        ))}
      </div>
      <DialogContent
        showCloseButton={false}
        className="flex h-11/12 w-11/12 max-w-6xl flex-col gap-0 overflow-hidden p-0 sm:max-w-6xl"
        onKeyDown={(e) => {
          if (total < 2) return;
          if (e.key === "ArrowRight") move(1);
          if (e.key === "ArrowLeft") move(-1);
        }}
      >
        <div className="flex items-center gap-1 border-b py-2 pr-2 pl-4">
          <DialogTitle title={name} className="mr-auto truncate text-sm">
            {name}
          </DialogTitle>
          {total > 1 && (
            <>
              <Button
                variant="ghost"
                size="icon-sm"
                aria-label="Previous image"
                onClick={() => move(-1)}
              >
                <ChevronLeft />
              </Button>
              <span
                aria-live="polite"
                className="text-xs text-muted-foreground tabular-nums"
              >
                {selected + 1} / {total}
              </span>
              <Button
                variant="ghost"
                size="icon-sm"
                aria-label="Next image"
                onClick={() => move(1)}
              >
                <ChevronRight />
              </Button>
            </>
          )}
          <Button
            variant="ghost"
            size="icon-sm"
            aria-label="Download image"
            title="Download image"
            nativeButton={false}
            render={
              <a
                href={file.url}
                download={name}
                target="_blank"
                rel="noopener noreferrer"
              />
            }
          >
            <Download />
          </Button>
          <DialogClose
            render={
              <Button
                variant="ghost"
                size="icon-sm"
                aria-label="Close preview"
              />
            }
          >
            <X />
          </DialogClose>
        </div>
        <div className="relative min-h-0 flex-1 bg-muted">
          <Picture
            key={file.url}
            file={file}
            className="absolute inset-0 size-full object-contain p-4"
          />
        </div>
      </DialogContent>
    </Dialog>
  );
}
