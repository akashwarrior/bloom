"use client";

import * as React from "react";
import { Plus } from "lucide-react";
import { cn } from "@/lib/utils";

import { Button } from "@/components/ui/button";
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@/components/ui/tooltip";

import { usePromptInput } from "./prompt-input";

function PromptInputAddButton({
  label = "Add photos and files",
}: {
  label?: string;
}) {
  const context = usePromptInput("PromptInputAddButton");

  return (
    <Tooltip>
      <TooltipTrigger
        render={
          <Button
            type="button"
            size="icon"
            variant="ghost"
            aria-label={label}
            disabled={context.disabled}
            onClick={context.openFileDialog}
          />
        }
      >
        <Plus />
      </TooltipTrigger>
      <TooltipContent>{label}</TooltipContent>
    </Tooltip>
  );
}

function PromptInputMeter({ showAt = 0.8 }: { showAt?: number }) {
  const context = usePromptInput("PromptInputMeter");
  const limit = context.maxLength;
  const used = context.text.length;
  const ratio = limit ? used / limit : 0;
  const level = ratio > 1 ? 2 : ratio >= showAt ? 1 : 0;
  const previous = React.useRef(level);
  const { announce } = context;

  React.useEffect(() => {
    if (!limit) return;
    if (level > previous.current) {
      announce(
        level === 2
          ? `Over the ${limit.toLocaleString()} character limit`
          : `${(limit - used).toLocaleString()} characters left`,
      );
    }
    previous.current = level;
  }, [announce, level, limit, used]);

  if (!limit || level === 0) return null;
  const left = limit - used;

  return (
    <span
      role="img"
      aria-label={
        left >= 0
          ? `${left.toLocaleString()} characters left`
          : `${(-left).toLocaleString()} characters over the limit`
      }
      className={cn(
        "px-1 text-xs tabular-nums motion-safe:animate-in motion-safe:animation-duration-150 motion-safe:fade-in-0",
        ratio > 1 ? "text-destructive" : "text-muted-foreground",
      )}
    >
      {left.toLocaleString()}
    </span>
  );
}

export { PromptInputAddButton, PromptInputMeter };
