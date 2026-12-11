"use client";

import Image from "next/image";
import Link from "next/link";
import { useState, type ReactNode } from "react";
import {
  ArrowUpRight,
  ChartNoAxesColumnIncreasing,
  ChevronLeft,
  ChevronRight,
  ChevronsLeftRight,
  MousePointer2,
  ScanLine,
} from "lucide-react";
import { Button, buttonVariants } from "@/components/ui/button";
import { Separator } from "@/components/ui/separator";
import { cn } from "@/lib/utils";
import { TallyDashboard } from "./tally";

type Demo = {
  name: string;
  slug: string;
  change: string;
  thumbnail: ReactNode;
  live?: boolean;
};

const demos: Demo[] = [
  {
    name: "Tally",
    slug: "tally",
    change:
      "Chart my income and expenses. Let me switch between them and tap a month for the total.",
    thumbnail: (
      <span className="grid size-full place-items-center bg-chart-1 text-chart-2">
        <ChartNoAxesColumnIncreasing className="size-3/5" />
      </span>
    ),
    live: true,
  },
  {
    name: "Tempo",
    slug: "tempo",
    change:
      "Make it feel like a race poster. Use a full-page photo of a runner and a bold, slanted headline.",
    thumbnail: (
      <Image
        src="/art/runner.webp"
        alt=""
        fill
        sizes="64px"
        className="object-cover"
      />
    ),
  },
  {
    name: "Estudio Sol",
    slug: "estudio-sol",
    change:
      "Let the architecture fill the screen. Use a delicate serif title and feature Casa del Sol.",
    thumbnail: (
      <Image
        src="/art/courtyard.webp"
        alt=""
        fill
        sizes="64px"
        className="object-cover"
      />
    ),
  },
];

const center = 50;

/** Before-and-after views of three sample projects, with a draggable divider. */
export function Compare({ initialLive = false }: { initialLive?: boolean }) {
  const [live, setLive] = useState(initialLive);
  const [position, slide] = useState(center);
  const [index, select] = useState(0);
  const demo = demos[index];

  function show(next: number) {
    setLive(false);
    select((next + demos.length) % demos.length);
    slide(center);
  }

  return (
    <section
      id="changes"
      className="mx-auto w-full max-w-7xl scroll-mt-5 px-6 pt-12 pb-16 lg:px-8 lg:pt-9 lg:pb-25"
    >
      <div className="mb-6 grid items-end gap-4 lg:mb-9 lg:grid-cols-3 lg:gap-16">
        <h2 className="text-display lowercase lg:col-span-2">
          One prompt.
          <br />
          {demo.live ? "A working app." : "A new direction."}
        </h2>
        <p className="max-w-sm text-base text-pretty text-muted-foreground lg:text-lg">
          {demo.live
            ? live
              ? "Switch between income and expenses, then pick a month."
              : "Drag to compare versions or try the dashboard with sample data."
            : "Drag the slider to compare each site before and after a single request to Bloom."}
        </p>
      </div>
      <div className="grid items-center gap-6 lg:grid-cols-3 lg:gap-16">
        <div className="lg:col-span-2">
          <div
            key={demo.slug}
            className="relative isolate aspect-3/2 overflow-hidden rounded-2xl ring-offset-4 has-focus-visible:ring-3 has-focus-visible:ring-primary"
          >
            {live ? (
              <TallyDashboard />
            ) : (
              <>
                <Image
                  src={`/art/demo-${demo.slug}-after.webp`}
                  alt=""
                  fill
                  priority
                  sizes="(min-width: 1024px) 66vw, 100vw"
                />
                <Image
                  src={`/art/demo-${demo.slug}-before.webp`}
                  alt=""
                  fill
                  sizes="(min-width: 1024px) 66vw, 100vw"
                  style={{ clipPath: `inset(0 0 0 ${position}%)` }}
                />
                <div
                  aria-hidden
                  className={cn(
                    "absolute inset-y-0 flex w-0.5 items-center justify-center bg-background",
                    (position === 0 || position === 100) && "invisible",
                  )}
                  style={{ left: position + "%" }}
                >
                  <ChevronsLeftRight className="size-10 shrink-0 rounded-full bg-background p-2.5 shadow-lg" />
                </div>
                <input
                  aria-label="Show more of the redesign"
                  aria-valuetext={position + "% redesign"}
                  type="range"
                  min={0}
                  max={100}
                  value={position}
                  onChange={(e) => slide(Number(e.target.value))}
                  className="absolute inset-0 size-full cursor-ew-resize touch-pan-y opacity-0"
                />
              </>
            )}
          </div>
          <div className="relative mt-2.5 flex min-h-11 items-center justify-between text-sm font-medium text-muted-foreground">
            {live ? (
              <span>Sample data</span>
            ) : (
              <>
                <Button
                  variant="link"
                  className="px-0 text-muted-foreground hover:no-underline aria-pressed:text-primary hover:text-primary"
                  onClick={() => slide(100)}
                  aria-pressed={position === 100}
                >
                  Redesign
                </Button>
                <Button
                  variant="link"
                  size="icon"
                  className={cn(
                    "text-muted-foreground hover:text-primary",
                    demo.live && "mr-auto",
                  )}
                  onClick={() => slide(center)}
                  aria-label="Center comparison"
                  title="Center comparison"
                >
                  <ScanLine />
                </Button>
                <Button
                  variant="link"
                  className="px-0 text-muted-foreground hover:no-underline aria-pressed:text-primary hover:text-primary"
                  onClick={() => slide(0)}
                  aria-pressed={position === 0}
                >
                  Original
                </Button>
              </>
            )}
            {demo.live && (
              <Button
                variant="link"
                className="absolute left-1/2 -translate-x-1/2 font-medium"
                onClick={() => setLive(!live)}
                aria-pressed={live}
              >
                {live ? (
                  <>
                    <ChevronsLeftRight /> Compare versions
                  </>
                ) : (
                  <>
                    <MousePointer2 /> Try dashboard
                  </>
                )}
              </Button>
            )}
          </div>
        </div>
        <div>
          <span
            aria-live="polite"
            className="flex items-center gap-4 text-sm font-medium text-muted-foreground tabular-nums"
          >
            {demo.name} <Separator className="flex-1" /> 0{index + 1} / 0
            {demos.length}
          </span>
          <blockquote
            key={demo.slug}
            aria-live="polite"
            className="my-6 animate-in text-2xl leading-tight tracking-tight text-pretty duration-200 fade-in slide-in-from-bottom-1 lg:text-3xl"
          >
            “{demo.change}”
          </blockquote>
          <Link
            href="/signup"
            className={buttonVariants({ variant: "contrast", size: "lg" })}
          >
            Start building <ArrowUpRight />
          </Link>
          <div className="mt-6 flex items-center gap-3 lg:mt-9">
            <Button
              variant="outline"
              size="icon-lg"
              aria-label="Previous design"
              onClick={() => show(index - 1)}
            >
              <ChevronLeft />
            </Button>
            {demos.map((item, i) => (
              <button
                key={item.slug}
                onClick={() => show(i)}
                aria-label={"Compare " + item.name}
                aria-pressed={index === i}
                className="relative h-10 w-14 overflow-hidden rounded-lg opacity-60 ring-offset-2 transition-opacity outline-none hover:opacity-100 focus-visible:ring-2 focus-visible:ring-ring aria-pressed:opacity-100 aria-pressed:ring-2 aria-pressed:ring-primary"
              >
                {item.thumbnail}
              </button>
            ))}
            <Button
              variant="outline"
              size="icon-lg"
              aria-label="Next design"
              onClick={() => show(index + 1)}
            >
              <ChevronRight />
            </Button>
          </div>
        </div>
      </div>
    </section>
  );
}
