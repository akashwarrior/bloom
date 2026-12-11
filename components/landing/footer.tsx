import Link from "next/link";
import { ArrowUp, ArrowUpRight } from "lucide-react";
import { Flower, HomeLink } from "@/components/brand";
import { buttonVariants } from "@/components/ui/button";
import { Separator } from "@/components/ui/separator";
import { PLANS } from "@/lib/billing";

const directory = [
  {
    title: "Product",
    links: [
      ["Examples", "#changes"],
      ["Features", "#features"],
      ["Pricing", "#pricing"],
    ],
  },
  {
    title: "Resources",
    links: [
      ["FAQ", "#faq"],
      ["Contact us", "https://x.com/skyGuptaCS"],
    ],
  },
  {
    title: "Account",
    links: [
      ["Get started", "/signup"],
      ["Log in", "/login"],
    ],
  },
];

const linkClass =
  "flex items-center gap-1.5 text-muted-foreground underline-offset-4 hover:text-primary hover:underline";

export function LandingFooter() {
  return (
    <footer className="pb-9 text-sm sm:text-base">
      <div className="bg-accent/50 px-6 py-14 text-center lg:py-20">
        <Flower className="mx-auto mb-5 w-24 lg:w-28" />
        <h2 className="text-banner text-balance lowercase">
          What will you build?
        </h2>
        <p className="mt-4 text-base text-balance text-muted-foreground lg:text-xl">
          Get {PLANS.FREE.monthlyCredits} free credits every month.
        </p>
        <Link
          href="/signup"
          className={buttonVariants({
            variant: "contrast",
            size: "xl",
            className: "mt-7",
          })}
        >
          Build with Bloom <ArrowUpRight />
        </Link>
      </div>
      <div className="mx-auto grid w-full max-w-7xl grid-cols-3 gap-x-3 gap-y-8 px-6 py-12 lg:grid-cols-5 lg:gap-x-8 lg:px-8 lg:py-20">
        <div className="col-span-3 lg:col-span-2">
          <HomeLink href="#top" ink />
          <p className="mt-2 leading-relaxed text-muted-foreground lg:mt-4 lg:max-w-48">
            Build websites and apps in your own words.
          </p>
        </div>
        {directory.map(({ title, links }) => (
          <nav
            key={title}
            aria-label={title}
            className="flex flex-col items-start gap-3.5 lg:gap-3"
          >
            <h3 className="mb-1.5 font-semibold">{title}</h3>
            {links.map(([label, href]) =>
              href.startsWith("http") ? (
                <a
                  key={label}
                  href={href}
                  target="_blank"
                  rel="noopener noreferrer"
                  className={linkClass}
                >
                  {label} <ArrowUpRight className="size-3.5" />
                </a>
              ) : href.startsWith("#") ? (
                <a key={label} href={href} className={linkClass}>
                  {label}
                </a>
              ) : (
                <Link key={label} href={href} className={linkClass}>
                  {label}
                </Link>
              ),
            )}
          </nav>
        ))}
      </div>
      <div className="mx-auto w-full max-w-7xl px-6 lg:px-8">
        <Separator />
        <div className="flex items-center justify-between pt-6 text-sm text-muted-foreground">
          <span>© {new Date().getFullYear()} Bloom</span>
          <a
            href="#top"
            className="flex items-center gap-2 text-foreground underline-offset-4 hover:text-primary hover:underline"
          >
            Back to top <ArrowUp className="size-4" />
          </a>
        </div>
      </div>
    </footer>
  );
}
