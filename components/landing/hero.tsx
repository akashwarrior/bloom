import Link from "next/link";
import {
  ArrowDown,
  ArrowUpRight,
  BarChart3,
  GalleryHorizontal,
  ShoppingBag,
} from "lucide-react";
import { Bud, Meadow } from "@/components/brand";
import { buttonVariants } from "@/components/ui/button";
import { PLANS } from "@/lib/billing";

const ideas = [
  { label: "store", Icon: ShoppingBag, tint: "text-orange-700" },
  { label: "travel site", Icon: GalleryHorizontal, tint: "text-violet-600" },
  { label: "dashboard", Icon: BarChart3, tint: "text-emerald-600" },
];

export function Hero({ onDemo }: { onDemo: () => void }) {
  return (
    <section className="pt-28 text-center sm:pt-32 lg:pt-34">
      <h1 className="text-hero whitespace-nowrap">
        build with{" "}
        <Bud className="size-8 transition-transform hover:scale-110 hover:-rotate-12 sm:size-12 md:size-14 lg:size-22" />{" "}
        bloom
      </h1>
      <p className="mx-auto mt-5 max-w-3xl px-4 text-base leading-normal lg:mt-6 text-balance text-muted-foreground sm:text-lg">
        Describe a website or app. Bloom’s AI builds it. Edit right on the page.
        <br />
        Try a{" "}
        {ideas.map(({ label, Icon, tint }, i) => (
          <span key={label}>
            {i === 2 ? " or " : i === 1 ? ", " : ""}
            <Link
              href="/signup"
              className="mt-2.5 inline-flex items-center gap-1.5 rounded-md bg-secondary px-2 py-1.5 align-baseline text-sm leading-none font-medium text-foreground transition-colors hover:bg-accent hover:text-accent-foreground"
            >
              <Icon className={"size-4 " + tint} />
              {label}
            </Link>
          </span>
        ))}
        .
      </p>
      <div className="mt-6 mb-3.5 flex justify-center gap-3 lg:mt-7.5">
        <Link
          href="/signup"
          className={buttonVariants({ variant: "contrast", size: "xl" })}
        >
          Start building <ArrowUpRight />
        </Link>
        <a
          href="#changes"
          onClick={onDemo}
          className={buttonVariants({ variant: "secondary", size: "xl" })}
        >
          Try the demo <ArrowDown />
        </a>
      </div>
      <small className="text-sm text-muted-foreground">
        {PLANS.FREE.monthlyCredits} free credits a month. No coding required.
      </small>
      <Meadow className="mt-3.5" />
    </section>
  );
}
