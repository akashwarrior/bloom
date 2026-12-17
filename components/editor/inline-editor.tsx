"use client";

import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type RefObject,
} from "react";
import { useQueryClient } from "@tanstack/react-query";
import {
  ArrowUp,
  Check,
  GripVertical,
  MousePointer2,
  Pencil,
  SlidersHorizontal,
  Trash2,
  Undo2,
  X,
} from "lucide-react";
import { toast } from "sonner";
import type { ElementSelection } from "@/ai/message/metadata";
import { Button } from "@/components/ui/button";
import { Field, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import {
  InputGroup,
  InputGroupAddon,
  InputGroupInput,
} from "@/components/ui/input-group";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Separator } from "@/components/ui/separator";
import { Slider } from "@/components/ui/slider";
import { Textarea } from "@/components/ui/textarea";
import {
  SEND_TO_CHAT_EVENT,
  selectionLabel,
  type SendToChatDetail,
} from "@/lib/design-mode/selection";
import {
  DESIGN_PROPS,
  displayValue,
  editCss,
  rgbToHex,
  type DesignEdits,
  type DesignElement,
  type DesignProp,
} from "@/lib/design-mode/styles";
import { refreshProject } from "@/lib/projects/query";
import { Tool } from "./top-bar";
import { useEditor } from "./session";

const EDIT_LABELS: Partial<Record<DesignProp, string>> = {
  fontFamily: "font",
  fontSize: "font size",
  color: "text color",
  backgroundColor: "background",
  opacity: "opacity",
};

/** The element's current value for each editable property, using a design token when one matches. */
function baseValues(design: DesignElement, classes: string) {
  const values = {} as Record<DesignProp, string>;
  const classList = classes.split(/\s+/);
  for (const prop of DESIGN_PROPS) {
    const computed = design.styles[prop] ?? "";
    if (prop === "color" || prop === "backgroundColor") {
      const prefix = prop === "color" ? "text-" : "bg-";
      const matches = design.tokens.colors
        .filter((entry) => entry.value === computed)
        .sort((a, b) => a.name.length - b.name.length);
      const token =
        matches.find((entry) => classList.includes(`${prefix}${entry.name}`)) ??
        matches[0];
      values[prop] = token
        ? `token:${token.name}`
        : (rgbToHex(computed) ?? computed);
    } else if (prop === "fontFamily") {
      const first = (value: string) =>
        value.split(",")[0]!.replace(/["']/g, "").trim().toLowerCase();
      const token = design.tokens.fonts.find(
        (entry) => first(entry.value) === first(computed),
      );
      values[prop] = token ? `token:${token.name}` : computed;
    } else {
      values[prop] = displayValue(prop, computed);
    }
  }
  return values;
}

/** "font size 24px, text "Hello"": the edits in words, for when Bloom applies them through chat. */
function describeEdits(edits: DesignEdits, text: string | null) {
  const parts = DESIGN_PROPS.flatMap((prop) => {
    const value = edits[prop];
    if (value === undefined) return [];
    const shown = value.startsWith("token:")
      ? `the ${value.slice(6)} token`
      : prop === "fontSize" && /^\d/.test(value)
        ? `${value}px`
        : prop === "opacity"
          ? `${value}%`
          : value;
    return [`${EDIT_LABELS[prop] ?? prop} ${shown}`];
  });
  if (text !== null) parts.push(`text "${text}"`);
  return parts.join(", ");
}

/** The hex colour a value shows, resolving a token through the element's design tokens. */
function colorOf(value: string, design: DesignElement) {
  const token = value.startsWith("token:")
    ? design.tokens.colors.find((entry) => entry.name === value.slice(6))
    : null;
  const hex = token ? (rgbToHex(token.value) ?? "#000000") : value;
  return hex.startsWith("#") ? hex.slice(0, 7) : "#ffffff";
}

type Rect = { left: number; top: number; width: number; height: number };
type PreviewMessage =
  | { source: "bloom-preview"; type: "ready" | "deselect" }
  | { source: "bloom-preview"; type: "state"; active: boolean }
  | {
      source: "bloom-preview";
      type: "select";
      selection: ElementSelection;
      design?: DesignElement;
      additive?: boolean;
    }
  | { source: "bloom-preview"; type: "text"; value: string }
  | { source: "bloom-preview"; type: "rect"; rect: Rect };
type Pick = {
  selection: ElementSelection;
  design: DesignElement;
  revisionId: string | null;
};
type Point = { x: number; y: number };

/** Puts the inspector beside the element, or above or below it when the sides are too narrow. */
function place(
  area: DOMRect,
  rect: Rect,
  panel: HTMLElement,
  manual: Point | null,
) {
  const { width, height } = area;
  const w = panel.offsetWidth;
  const h = panel.offsetHeight;
  const right = rect.left + rect.width;
  const bottom = rect.top + rect.height;
  const limit = height - 66;
  const fitsRight = right + w + 22 <= width;
  const fitsLeft = rect.left - w >= 22;
  let x = fitsRight ? right + 12 : fitsLeft ? rect.left - w - 12 : rect.left;
  let y = rect.top;
  if (!fitsRight && !fitsLeft) {
    if (width < 460) x = (width - w) / 2;
    y =
      limit - bottom >= h + 22 || limit - bottom >= rect.top
        ? bottom + 14
        : rect.top - h - 14;
  }
  const clamp = (n: number, max: number) => Math.max(10, Math.min(n, max - 10));
  return {
    left: clamp(manual?.x ?? x, width - w),
    top: clamp(manual?.y ?? y, limit - h),
  };
}

export function InlineEditor({
  frame,
}: {
  frame: RefObject<HTMLIFrameElement | null>;
}) {
  const s = useEditor();
  const client = useQueryClient();
  const [pick, setPick] = useState<Pick | null>(null);
  const [rect, setRect] = useState<Rect | null>(null);
  const [inlineText, setInlineText] = useState<string | null>(null);
  const origin = s.previewUrl ? new URL(s.previewUrl).origin : null;
  const revisionId = s.runtime.state.revisionId;
  const savedRevision = useRef<string | null>(null);

  const post = useCallback(
    (message: Record<string, unknown>) => {
      if (origin)
        frame.current?.contentWindow?.postMessage(
          { source: "bloom", ...message },
          origin,
        );
    },
    [frame, origin],
  );

  useEffect(() => {
    if (!origin) return;
    const target = frame.current?.contentWindow;
    function onMessage(event: MessageEvent<PreviewMessage | null>) {
      if (
        event.origin !== origin ||
        event.source !== frame.current?.contentWindow
      )
        return;
      const data = event.data;
      if (data?.source !== "bloom-preview") return;
      if (data.type === "ready" || (data.type === "state" && !data.active)) {
        post({ type: "inspect", active: true, persist: true });
      } else if (
        data.type === "select" &&
        data.selection &&
        data.design &&
        !data.additive
      ) {
        const { selection, design } = data;
        setPick((current) => ({
          selection,
          design,
          revisionId:
            (current?.selection.selector === selection.selector
              ? savedRevision.current
              : null) ?? revisionId,
        }));
        savedRevision.current = null;
        setInlineText(null);
      } else if (data.type === "deselect") {
        setPick(null);
        setRect(null);
      } else if (data.type === "text" && typeof data.value === "string") {
        setInlineText(data.value);
      } else if (data.type === "rect") {
        setRect(data.rect);
      }
    }
    window.addEventListener("message", onMessage);
    target?.postMessage(
      { source: "bloom", type: "inspect", active: true, persist: true },
      origin,
    );
    return () => {
      window.removeEventListener("message", onMessage);
      target?.postMessage(
        { source: "bloom", type: "inspect", active: false },
        origin,
      );
    };
  }, [frame, origin, post, revisionId]);

  const { setSelecting } = s;
  useEffect(() => {
    function escape(e: KeyboardEvent) {
      if (e.key !== "Escape") return;
      if (pick) post({ type: "deselect" });
      else setSelecting(false);
    }
    document.addEventListener("keydown", escape);
    return () => document.removeEventListener("keydown", escape);
  }, [pick, post, setSelecting]);

  const [typing, setTyping] = useState(false);
  const deselect = () => {
    setTyping(false);
    post({ type: "deselect" });
  };

  return (
    <div className="pointer-events-none absolute inset-0 overflow-clip">
      {pick && (
        <Inspector
          key={pick.selection.selector + pick.revisionId}
          pick={pick}
          rect={rect}
          inlineText={inlineText}
          typing={typing}
          post={post}
          onClose={deselect}
          onSaved={(revision) => {
            savedRevision.current = revision;
            post({ type: "commit" });
            void refreshProject(client, s.projectId);
          }}
          onChat={(text) => {
            window.dispatchEvent(
              new CustomEvent<SendToChatDetail>(SEND_TO_CHAT_EVENT, {
                detail: { text, selections: [pick.selection] },
              }),
            );
            s.show("chat");
          }}
        />
      )}
      <div
        role="toolbar"
        aria-label="Visual editing"
        className="pointer-events-auto absolute bottom-4 left-1/2 flex -translate-x-1/2 items-center gap-0.5 rounded-2xl border bg-background/95 p-1.25 text-xs font-medium whitespace-nowrap shadow-lg backdrop-blur-lg"
      >
        <Tool
          label={pick ? "Select another element" : "Select element"}
          on={!typing}
          onClick={() => (typing ? setTyping(false) : deselect())}
          className="aria-pressed:bg-accent aria-pressed:text-accent-foreground"
        >
          <MousePointer2 />
        </Tool>
        {!pick ? (
          <span className="px-1.5">Select an element</span>
        ) : (
          <>
            {pick.design.textEditable && (
              <Tool
                label="Edit text"
                on={typing}
                onClick={() => setTyping(!typing)}
                className="aria-pressed:bg-accent aria-pressed:text-accent-foreground"
              >
                <Pencil />
              </Tool>
            )}
            <Tool
              label="Remove element"
              onClick={() => {
                window.dispatchEvent(
                  new CustomEvent<SendToChatDetail>(SEND_TO_CHAT_EVENT, {
                    detail: {
                      text: "Delete this element.",
                      selections: [pick.selection],
                    },
                  }),
                );
                s.show("chat");
              }}
              className="hover:bg-destructive/10 hover:text-destructive"
            >
              <Trash2 />
            </Tool>
          </>
        )}
        <Separator orientation="vertical" className="mx-1 h-4.5" />
        {pick ? (
          <Tool label="Cancel selection" onClick={deselect}>
            <X />
          </Tool>
        ) : (
          <Button
            variant="ghost"
            size="sm"
            className="h-8 gap-1 rounded-lg px-2.5 pl-1.5 text-primary hover:text-primary"
            onClick={() => s.setSelecting(false)}
          >
            <Check className="size-3.75" />
            Done
          </Button>
        )}
      </div>
    </div>
  );
}

const fontSizeUnit = (value: string) =>
  /^\d+(\.\d+)?$/.test(value) ? value : "";

function Inspector({
  pick,
  rect,
  inlineText,
  typing,
  post,
  onClose,
  onSaved,
  onChat,
}: {
  pick: Pick;
  rect: Rect | null;
  inlineText: string | null;
  typing: boolean;
  post: (message: Record<string, unknown>) => void;
  onClose: () => void;
  onSaved: (revisionId: string) => void;
  onChat: (text: string) => void;
}) {
  const s = useEditor();
  const { selection, design } = pick;
  const base = useMemo(
    () => baseValues(design, selection.classes),
    [design, selection.classes],
  );
  const [edits, setEdits] = useState<DesignEdits>({});
  const [text, setText] = useState(selection.text);
  const [prompt, setPrompt] = useState("");
  const [expanded, setExpanded] = useState(false);
  const [applying, setApplying] = useState(false);
  const [sizeDraft, setSizeDraft] = useState<string | null>(null);
  const panel = useRef<HTMLFormElement>(null);
  const manual = useRef<Point | null>(null);
  const drag = useRef<Point | null>(null);
  const [position, setPosition] = useState<{
    left: number;
    top: number;
  } | null>(null);
  const textChanged =
    design.textEditable && text.trim() !== selection.text.trim();
  const dirty = Object.keys(edits).length > 0 || textChanged;

  useEffect(() => {
    const css: Record<string, string> = {};
    for (const [prop, value] of Object.entries(edits))
      css[prop] = editCss(prop as DesignProp, value);
    post({ type: "style", css });
  }, [edits, post]);

  useEffect(() => {
    if (design.textEditable) post({ type: "text", value: text });
  }, [design.textEditable, text, post]);

  const [seenInline, setSeenInline] = useState(inlineText);
  if (inlineText !== seenInline) {
    setSeenInline(inlineText);
    if (inlineText !== null) setText(inlineText);
  }

  useLayoutEffect(() => {
    const area = panel.current?.parentElement;
    if (!area || !panel.current || !rect) return;
    setPosition(
      place(area.getBoundingClientRect(), rect, panel.current, manual.current),
    );
  }, [rect, expanded, typing, dirty]);

  const value = (prop: DesignProp) => edits[prop] ?? base[prop];
  const set = (prop: DesignProp) => (next: string) =>
    setEdits((current) => {
      const updated = { ...current };
      if (next === base[prop]) delete updated[prop];
      else updated[prop] = next;
      return updated;
    });

  function reset() {
    setSizeDraft(null);
    setEdits({});
    setText(selection.text);
    setPrompt("");
    post({ type: "reset" });
  }

  async function apply() {
    const request = prompt.trim();
    if (request) {
      const pending = dirty
        ? ` Also apply these design changes: ${describeEdits(edits, textChanged ? text : null)}.`
        : "";
      onChat(request + pending);
      return;
    }
    if (!dirty || applying || !pick.revisionId) return;
    setApplying(true);
    try {
      const response = await fetch(`/api/projects/${s.projectId}/design-edit`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          selection,
          revisionId: pick.revisionId,
          edits,
          ...(textChanged ? { text: { from: selection.text, to: text } } : {}),
        }),
      });
      const result = (await response.json().catch(() => ({}))) as {
        error?: string;
        fallback?: boolean;
        revisionId?: string;
      };
      if (!response.ok) {
        if (result.fallback) {
          onChat(
            `Apply these design changes to the selected element: ${describeEdits(edits, textChanged ? text : null)}.`,
          );
          toast.info(`${result.error} Sent the change to Bloom instead.`);
          return;
        }
        throw new Error(result.error || "Failed to apply the edit");
      }
      if (!result.revisionId)
        throw new Error("The saved revision is missing from the response.");
      onSaved(result.revisionId);
      toast.success("Change saved");
    } catch (error) {
      toast.error(
        error instanceof Error ? error.message : "Failed to apply the edit",
      );
    } finally {
      setApplying(false);
    }
  }

  const fonts = design.tokens.fonts;
  const name = selectionLabel(selection);
  const showActions = expanded || typing || dirty;
  return (
    <form
      ref={panel}
      aria-label={name + " editor"}
      onSubmit={(e) => {
        e.preventDefault();
        void apply();
      }}
      className="pointer-events-auto absolute flex max-h-9/10 w-84 max-w-11/12 flex-col overflow-auto overscroll-contain rounded-2xl border bg-background/95 text-xs shadow-lg backdrop-blur-lg"
      style={position ?? { visibility: "hidden" }}
    >
      <div className="flex shrink-0 items-center gap-1 py-1.5 pr-2 pl-1.25">
        <div
          title="Drag to move"
          className="grid h-8 w-4.5 cursor-grab touch-none place-items-center text-muted-foreground/70 active:cursor-grabbing"
          onPointerDown={(e) => {
            e.currentTarget.setPointerCapture(e.pointerId);
            drag.current = {
              x: e.clientX - panel.current!.offsetLeft,
              y: e.clientY - panel.current!.offsetTop,
            };
          }}
          onPointerMove={(e) => {
            if (!drag.current || !rect || !panel.current?.parentElement) return;
            manual.current = {
              x: e.clientX - drag.current.x,
              y: e.clientY - drag.current.y,
            };
            setPosition(
              place(
                panel.current.parentElement.getBoundingClientRect(),
                rect,
                panel.current,
                manual.current,
              ),
            );
          }}
          onLostPointerCapture={() => (drag.current = null)}
        >
          <GripVertical className="size-3.75" />
        </div>
        <Tool
          label="Properties"
          on={expanded}
          onClick={() => setExpanded(!expanded)}
          className="aria-pressed:bg-accent aria-pressed:text-accent-foreground"
        >
          <SlidersHorizontal />
        </Tool>
        <input
          aria-label="Describe a change"
          placeholder="Describe a change…"
          value={prompt}
          onChange={(e) => setPrompt(e.target.value)}
          className="min-w-0 flex-1 bg-transparent px-1 py-1.25 text-sm outline-none placeholder:text-muted-foreground"
        />
        <Button
          type="submit"
          size="icon-sm"
          aria-label="Apply change"
          title="Apply change"
          disabled={(!dirty && !prompt.trim()) || applying}
          className="size-7.5 rounded-full disabled:bg-muted disabled:text-muted-foreground disabled:opacity-100"
        >
          <ArrowUp className="size-4.25" />
        </Button>
      </div>
      {(expanded || typing) && (
        <div className="grid gap-1.75 overflow-auto border-t px-3.5 py-2.75">
          {typing && (
            <Field orientation="horizontal" className="gap-0">
              <FieldLabel className="w-2/5 font-normal text-muted-foreground">
                Text
              </FieldLabel>
              <Textarea
                autoFocus
                rows={2}
                maxLength={400}
                value={text}
                onChange={(e) => setText(e.target.value)}
                className="min-h-8 flex-1 resize-y rounded-lg bg-muted px-2.25 py-1 text-xs"
              />
            </Field>
          )}
          {expanded && (
            <>
              {design.textEditable && fonts.length > 0 && (
                <Field orientation="horizontal" className="gap-0">
                  <FieldLabel className="w-2/5 font-normal text-muted-foreground">
                    Font family
                  </FieldLabel>
                  <Select
                    value={value("fontFamily")}
                    items={[
                      ...(value("fontFamily").startsWith("token:")
                        ? []
                        : [
                            {
                              value: value("fontFamily"),
                              label: value("fontFamily")
                                .split(",")[0]!
                                .replace(/["']/g, ""),
                            },
                          ]),
                      ...fonts.map((font) => ({
                        value: `token:${font.name}`,
                        label: font.value.split(",")[0]!.replace(/["']/g, ""),
                      })),
                    ]}
                    onValueChange={(next) => next && set("fontFamily")(next)}
                  >
                    <SelectTrigger
                      size="sm"
                      className="h-8 flex-1 rounded-lg bg-muted text-xs"
                    >
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      {!value("fontFamily").startsWith("token:") && (
                        <SelectItem value={value("fontFamily")}>
                          {value("fontFamily").split(",")[0]}
                        </SelectItem>
                      )}
                      {fonts.map((font) => (
                        <SelectItem
                          key={font.name}
                          value={`token:${font.name}`}
                        >
                          {font.value.split(",")[0]!.replace(/["']/g, "")}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </Field>
              )}
              {design.textEditable && (
                <Field orientation="horizontal" className="gap-0">
                  <FieldLabel className="w-2/5 font-normal text-muted-foreground">
                    Font size
                  </FieldLabel>
                  <InputGroup className="h-8 flex-1 rounded-lg bg-muted">
                    <InputGroupInput
                      type="number"
                      min={8}
                      max={200}
                      value={sizeDraft ?? fontSizeUnit(value("fontSize"))}
                      onChange={(e) => {
                        setSizeDraft(e.target.value);
                        if (e.target.validity.valid && e.target.value)
                          set("fontSize")(e.target.value);
                      }}
                      onBlur={() => setSizeDraft(null)}
                      className="text-xs tabular-nums"
                    />
                    <InputGroupAddon align="inline-end">px</InputGroupAddon>
                  </InputGroup>
                </Field>
              )}
              {design.textEditable && (
                <ColorField
                  label="Text color"
                  value={value("color")}
                  design={design}
                  onChange={set("color")}
                />
              )}
              <ColorField
                label="Background"
                value={value("backgroundColor")}
                design={design}
                onChange={set("backgroundColor")}
              />
              <Field orientation="horizontal" className="gap-0">
                <FieldLabel className="w-2/5 font-normal text-muted-foreground">
                  Opacity
                </FieldLabel>
                <div className="flex h-8 flex-1 items-center gap-2 rounded-lg border bg-muted px-2.25 tabular-nums">
                  <Slider
                    value={[Number(value("opacity")) || 100]}
                    min={0}
                    max={100}
                    onValueChange={(next) =>
                      set("opacity")(
                        String(Array.isArray(next) ? next[0] : next),
                      )
                    }
                    className="flex-1"
                  />
                  {value("opacity")}%
                </div>
              </Field>
            </>
          )}
        </div>
      )}
      {showActions && (
        <div className="flex shrink-0 items-center gap-2.5 border-t px-2.5 py-1.5 font-medium">
          <Tool label="Reset changes" onClick={reset}>
            <Undo2 />
          </Tool>
          <span className="mr-auto truncate text-xs font-normal text-muted-foreground">
            {name}
          </span>
          <Button
            type="button"
            variant="ghost"
            size="sm"
            className="text-foreground"
            onClick={onClose}
          >
            Cancel
          </Button>
          <Button
            type="submit"
            size="sm"
            disabled={
              (!dirty && !prompt.trim()) || applying || !pick.revisionId
            }
          >
            Apply
          </Button>
        </div>
      )}
    </form>
  );
}

function ColorField({
  label,
  value,
  design,
  onChange,
}: {
  label: string;
  value: string;
  design: DesignElement;
  onChange: (value: string) => void;
}) {
  const hex = colorOf(value, design);
  return (
    <Field orientation="horizontal" className="gap-0">
      <FieldLabel className="w-2/5 font-normal text-muted-foreground">
        {label}
      </FieldLabel>
      <label className="flex h-8 flex-1 items-center gap-2 rounded-lg border bg-muted px-2.25 focus-within:border-primary">
        <Input
          type="color"
          value={hex}
          onChange={(e) => onChange(e.target.value)}
          className="size-5.5 shrink-0 cursor-pointer rounded-md border-0 p-0"
        />
        {value.startsWith("token:")
          ? value.slice(6)
          : value === "transparent"
            ? "None"
            : hex.toUpperCase()}
      </label>
    </Field>
  );
}
