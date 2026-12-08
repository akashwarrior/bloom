import Image, { getImageProps } from "next/image";
import Link from "next/link";
import type { Plan } from "@/lib/billing";
import { cn } from "@/lib/utils";

const PETAL =
  "M16 15.2C12.4 13.6 9.6 10.9 9.6 7.6a6.4 6.4 0 0 1 12.8 0c0 3.3-2.8 6-6.4 7.6Z";

export function BloomLogo({ className }: { className?: string }) {
  return (
    <svg
      viewBox="0 0 32 32"
      aria-hidden
      className={cn("size-6 text-primary", className)}
    >
      <g className="origin-center transition-transform duration-700 ease-out group-hover/logo:rotate-90">
        {[0, 90, 180, 270].map((angle) => (
          <path
            key={angle}
            d={PETAL}
            fill="currentColor"
            transform={`rotate(${angle} 16 16)`}
          />
        ))}
      </g>
      <circle cx="16" cy="16" r="2.6" className="fill-background" />
    </svg>
  );
}

function Wordmark({
  className,
  ink = false,
}: {
  className?: string;
  ink?: boolean;
}) {
  return (
    <span
      className={cn(
        "group/logo inline-flex items-center gap-1.5 text-3xl leading-none font-semibold tracking-tighter",
        className,
      )}
    >
      <BloomLogo className={cn("size-7", ink && "text-foreground")} />
      bloom
    </span>
  );
}

export function HomeLink({
  href = "/",
  ink,
  className,
}: {
  href?: string;
  ink?: boolean;
  className?: string;
}) {
  return (
    <Link href={href} aria-label="Bloom home" className="flex rounded-lg">
      <Wordmark ink={ink} className={className} />
    </Link>
  );
}

/** Bloom's pixel mascot. Sized by its caller; the eyes blink. */
export function Bud({ className }: { className?: string }) {
  return (
    <svg
      aria-hidden
      viewBox="0 0 24 24"
      shapeRendering="crispEdges"
      className={cn("inline-block size-5 shrink-0 text-primary", className)}
    >
      <path
        fill="currentColor"
        d="M9 1h6v1h2v2h1v2h3v1h2v2h1v6h-1v2h-2v1h-3v3h-1v1h-2v1H9v-1H7v-1H6v-3H3v-1H1v-2H0V9h1V7h2V6h3V4h1V2h2z"
      />
      <path
        className="origin-center animate-blink fill-background transform-fill"
        d="M7 9h3v5H7zm7 0h3v5h-3z"
      />
      <path className="fill-background" d="M10 15h4v1h-4z" />
    </svg>
  );
}

/** A potted bud with a few sparkles around it. */
export function Flower({ className }: { className?: string }) {
  return (
    <div aria-hidden className={cn("relative aspect-7/5 w-28", className)}>
      <Image src="/art/flower.svg" alt="" fill unoptimized />
      <Bud className="absolute top-0 left-2/7 size-auto w-3/7" />
    </div>
  );
}

export function Sprouts({ className }: { className?: string }) {
  return (
    <div aria-hidden className={cn("relative aspect-2/1 w-24", className)}>
      <Image src="/art/sprouts.svg" alt="" fill unoptimized />
      <Bud className="absolute top-0 left-1/3 size-auto w-1/3" />
    </div>
  );
}

export function Plant({ plan, className }: { plan: Plan; className?: string }) {
  return (
    <Image
      src={`/art/plant-${plan.toLowerCase()}.svg`}
      alt=""
      aria-hidden
      width={32}
      height={32}
      unoptimized
      className={cn("size-10", className)}
    />
  );
}

const meadowSizes = {
  wide: [2016, 432],
  mid: [1536, 432],
  phone: [840, 432],
} as const;

/**
 * The pixel meadow with its turning windmill. The art changes with the viewport, and a still
 * frame is used when the visitor prefers reduced motion.
 */
export function Meadow({
  windmill = true,
  still = false,
  className,
}: {
  windmill?: boolean;
  still?: boolean;
  className?: string;
}) {
  const art = (file: string, size: keyof typeof meadowSizes) => {
    const [width, height] = meadowSizes[size];
    return getImageProps({
      src: `/art/${file}.webp`,
      alt: "",
      width,
      height,
      unoptimized: true,
    }).props.src;
  };
  const frame = (name: string) =>
    windmill
      ? [still ? name + "-still" : name, name + "-still"]
      : [name + "-bare", name + "-bare"];
  const [wide, wideStill] = frame("meadow-wide");
  const [mid, midStill] = frame("meadow");
  const [phone, phoneStill] = frame("meadow-phone");
  const { props } = getImageProps({
    src: `/art/${phone}.webp`,
    alt: "",
    width: meadowSizes.phone[0],
    height: meadowSizes.phone[1],
    unoptimized: true,
    priority: true,
  });
  return (
    <picture className={cn("pointer-events-none block w-full", className)}>
      <source
        media="(prefers-reduced-motion: reduce) and (min-width: 1024px)"
        srcSet={art(wideStill, "wide")}
      />
      <source media="(min-width: 1024px)" srcSet={art(wide, "wide")} />
      <source
        media="(prefers-reduced-motion: reduce) and (min-width: 640px)"
        srcSet={art(midStill, "mid")}
      />
      <source media="(min-width: 640px)" srcSet={art(mid, "mid")} />
      <source
        media="(prefers-reduced-motion: reduce)"
        srcSet={art(phoneStill, "phone")}
      />
      <img {...props} alt="" className="block h-auto w-full" />
    </picture>
  );
}
