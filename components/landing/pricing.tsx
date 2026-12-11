import Link from "next/link";
import { ArrowUpRight, Check, ChevronDown } from "lucide-react";
import { Plant } from "@/components/brand";
import { buttonVariants } from "@/components/ui/button";
import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from "@/components/ui/collapsible";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import {
  GENERATION_COST,
  PAID_PLANS,
  PLAN_COMPARISON,
  PLAN_IDS,
  PLANS,
  formatPrice,
} from "@/lib/billing";

export function Pricing() {
  return (
    <section
      id="pricing"
      className="mx-auto w-full max-w-7xl scroll-mt-5 px-6 py-16 lg:px-8 lg:py-25"
    >
      <div className="flex flex-col items-start justify-between gap-5 sm:flex-row sm:items-end">
        <div>
          <h2 className="text-display lowercase">Plans &amp; pricing</h2>
          <p className="mt-4 text-base text-muted-foreground lg:text-lg">
            Each completed AI generation costs {GENERATION_COST} credit. Visual
            edits are free.
          </p>
        </div>
        <Link
          href="/signup"
          className={buttonVariants({ variant: "contrast", size: "xl" })}
        >
          Start for free <ArrowUpRight />
        </Link>
      </div>
      <div className="mt-8 grid grid-cols-2 gap-y-8 border-y py-8 lg:mt-12 lg:grid-cols-4 lg:py-12">
        {PLAN_IDS.map((id, i) => (
          <article
            key={id}
            className={
              i % 2
                ? "border-l pl-6 lg:pl-10"
                : i
                  ? "lg:border-l lg:pl-10"
                  : undefined
            }
          >
            <h3 className="flex items-center gap-1.5 text-xl font-medium tracking-tight lg:text-2xl">
              <Plant plan={id} className="-ml-1 size-9 lg:size-12" />
              {PLANS[id].name}
            </h3>
            <p className="mt-4 mb-2.5 flex flex-wrap items-baseline gap-1.5 text-sm text-muted-foreground lg:mt-6">
              <strong className="text-3xl leading-none font-normal tracking-tighter text-foreground lg:text-5xl">
                {formatPrice(PLANS[id].priceCents)}
              </strong>
              / month
            </p>
            <p className="text-sm font-medium lg:text-base">
              {PLANS[id].monthlyCredits} credits per month
            </p>
            <ul className="mt-4 grid gap-2.5 pr-3 text-sm text-muted-foreground lg:mt-6">
              {PLANS[id].benefits.map((item) => (
                <li key={item} className="flex items-center gap-2.5">
                  <Check className="size-4 shrink-0 text-primary" />
                  {item}
                </li>
              ))}
            </ul>
          </article>
        ))}
      </div>
      <PlanComparison />
    </section>
  );
}

function PlanComparison() {
  return (
    <Collapsible className="relative mt-8 text-sm font-medium lg:text-base">
      <div className="flex flex-col items-start gap-4 sm:flex-row sm:justify-between">
        <CollapsibleTrigger className="group flex min-h-11 items-center gap-2.5 underline-offset-4 hover:underline">
          Compare paid plans
          <ChevronDown className="size-4 transition-transform group-data-panel-open:rotate-180" />
        </CollapsibleTrigger>
        <Link
          href="/signup"
          className="flex min-h-11 items-center gap-2.5 text-primary underline-offset-4 hover:underline"
        >
          Sign up to choose a plan <ArrowUpRight className="size-4" />
        </Link>
      </div>
      <CollapsibleContent>
        <Table className="mt-8 text-center text-sm tracking-tight lg:text-base">
          <TableHeader>
            <TableRow className="hover:bg-transparent">
              <TableHead className="py-4 text-left font-semibold">
                Features
              </TableHead>
              {PAID_PLANS.map((key, i) => (
                <TableHead
                  key={key}
                  className={
                    "text-center font-semibold" +
                    (i === 1 ? " bg-accent/50" : "")
                  }
                >
                  {PLANS[key].name}
                </TableHead>
              ))}
            </TableRow>
          </TableHeader>
          <TableBody>
            {PLAN_COMPARISON.map(([feature, ...values]) => (
              <TableRow key={feature} className="hover:bg-transparent">
                <TableHead
                  scope="row"
                  className="h-auto py-4 text-left font-normal text-foreground"
                >
                  {feature}
                </TableHead>
                {values.map((value, i) => (
                  <TableCell
                    key={PAID_PLANS[i]}
                    className={
                      "w-1/5 py-4 text-muted-foreground" +
                      (i === 1 ? " bg-accent/50 text-foreground" : "")
                    }
                  >
                    {value}
                  </TableCell>
                ))}
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </CollapsibleContent>
    </Collapsible>
  );
}
