"use client";

import Image from "next/image";
import { useLayoutEffect, useRef } from "react";
import { Meadow, Sprouts } from "@/components/brand";
import type { HomeTheme } from "@/lib/preferences";
import { cn } from "@/lib/utils";
import { coast } from "./scenes/coast";
import { height, paint, type Scene } from "./scenes/paint";
import { rail } from "./scenes/rail";
import { sky } from "./scenes/sky";

const scenes: Partial<Record<HomeTheme, Scene>> = {
  Coast: coast,
  Rail: rail,
  Sky: sky,
};
const drift = {
  coast: "animate-sailing",
  sky: "animate-cruise",
  rail: "animate-rail",
} as Record<string, string>;

/** A pixel landscape painted on canvases, with one sprite that moves across it. */
function Panorama({
  scene,
  motion,
  className,
}: {
  scene: Scene;
  motion: boolean;
  className?: string;
}) {
  const base = useRef<HTMLCanvasElement>(null);
  const sprite = useRef<HTMLCanvasElement>(null);
  const front = useRef<HTMLCanvasElement>(null);
  useLayoutEffect(() => {
    const back = base.current!;
    const moving = sprite.current!;
    const near = front.current!;
    const art = scene.sprite;
    art.draw(paint(moving, art.width, art.height));
    let previous = 0;
    function draw() {
      if (!back.clientHeight) return;
      const width = Math.max(
        190,
        Math.round((back.clientWidth * height) / back.clientHeight),
      );
      if (previous === width) return;
      previous = width;
      moving.style.width = (art.width / width) * 100 + "%";
      scene.draw(paint(back, width), paint(near, width, height, 247));
    }
    draw();
    const resize = new ResizeObserver(draw);
    resize.observe(back);
    return () => resize.disconnect();
  }, [scene]);
  const travels = scene.name === "rail";
  return (
    <div
      aria-hidden
      className={cn("@container relative overflow-hidden", className)}
    >
      <canvas ref={base} className="absolute inset-0 size-full" />
      <canvas
        ref={sprite}
        className={cn(
          "absolute",
          motion && drift[scene.name],
          !(travels && motion) && "-translate-x-1/2",
        )}
        style={{
          top: (scene.sprite.top / height) * 100 + "%",
          left: (travels && !motion ? 50 : scene.sprite.left) + "%",
          height: (scene.sprite.height / height) * 100 + "%",
        }}
      />
      <canvas ref={front} className="absolute inset-0 size-full" />
    </div>
  );
}

/** The landscape along the bottom of the home screen. Dock has none. */
export function HomeScene({
  theme,
  motion,
}: {
  theme: HomeTheme;
  motion: boolean;
}) {
  const scene = scenes[theme];
  if (theme === "Dock") return null;
  if (scene)
    return (
      <Panorama
        scene={scene}
        motion={motion}
        className="h-46 shrink-0 sm:h-56 lg:h-66"
      />
    );
  return (
    <div
      aria-hidden
      className="relative h-46 shrink-0 overflow-hidden sm:h-56 lg:h-66"
    >
      <Meadow
        windmill
        still={!motion}
        className="absolute bottom-0 left-1/2 w-full min-w-100 -translate-x-1/2 translate-y-1/7 lg:min-w-4xl"
      />
    </div>
  );
}

export function ThemeSwatch({ theme }: { theme: HomeTheme }) {
  const scene = scenes[theme];
  return (
    <span
      aria-hidden
      className="relative grid h-10.5 w-25 shrink-0 place-items-center overflow-hidden rounded-lg bg-linear-to-b from-background to-accent/60 ring-1 ring-foreground/5 ring-inset"
    >
      {scene ? (
        <Panorama scene={scene} motion={false} className="size-full" />
      ) : theme === "Dock" ? (
        <Sprouts className="w-2/3" />
      ) : (
        <Image
          src="/art/meadow-still.webp"
          alt=""
          width={1536}
          height={432}
          unoptimized
          className="absolute top-0 left-1/2 h-full w-auto max-w-none -translate-x-2/3 scale-125"
        />
      )}
    </span>
  );
}
