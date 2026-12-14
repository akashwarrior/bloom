"use client";

import { useState } from "react";
import { format } from "date-fns";
import { Check, Plus, X } from "lucide-react";
import { Bud, Plant } from "@/components/brand";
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
import { Separator } from "@/components/ui/separator";
import { Skeleton } from "@/components/ui/skeleton";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import {
  useBilling,
  useBuyCredits,
  useCancelSubscription,
  useSubscribe,
} from "@/hooks/use-billing";
import {
  CREDIT_PRICE_CENTS,
  CREDIT_TOP_UP_PRESETS,
  GENERATION_COST,
  MAX_CREDIT_TOP_UP,
  MIN_CREDIT_TOP_UP,
  PLAN_IDS,
  PLANS,
  formatPrice,
  type BillingSummary,
  type PaidPlan,
  type Plan,
} from "@/lib/billing";
import { cn } from "@/lib/utils";
import { WorkspaceHeader } from "./header";
import { Problem } from "./states";

type Action = "cancel" | "buy" | PaidPlan;

export function periodText(summary: BillingSummary) {
  const action =
    summary.plan === "FREE"
      ? "Refills"
      : summary.cancelAtPeriodEnd
        ? "Ends"
        : "Renews";
  return action + " " + format(new Date(summary.periodEndsAt), "MMM d, yyyy");
}

export function PlansScreen() {
  const billing = useBilling();
  const [action, request] = useState<Action | null>(null);
  const summary = billing.data;
  return (
    <div className="min-h-svh">
      <WorkspaceHeader back />
      <main className="mx-auto mt-5 w-11/12 max-w-277.5 pb-30 text-sm lg:mt-14">
        <h1 className="mb-7.5 text-4xl font-medium tracking-tighter lg:text-5xl">
          Plans &amp; credits
        </h1>
        {!summary ? (
          billing.isError ? (
            <Problem
              title="Couldn’t load your plan"
              retry={() => billing.refetch()}
              className="py-22"
            />
          ) : (
            <div role="status" className="grid gap-4">
              <span className="sr-only">Loading your balance…</span>
              <Skeleton className="h-25 rounded-3xl" />
              <div className="grid gap-4 md:grid-cols-4">
                {PLAN_IDS.map((id) => (
                  <Skeleton key={id} className="h-70 rounded-3xl" />
                ))}
              </div>
            </div>
          )
        ) : (
          <>
            <section className="flex flex-wrap items-center gap-x-4 gap-y-5 md:gap-x-19 rounded-3xl bg-linear-to-br from-accent via-accent/70 to-accent p-4 sm:px-8 sm:py-6.5">
              <div className="max-md:flex-1">
                <div className="flex items-center gap-2.5 text-3xl leading-tight font-semibold tracking-tighter sm:text-4xl">
                  <Bud className="size-8" />
                  {summary.credits.toLocaleString("en-US")}
                  <span className="mt-2 text-lg font-medium tracking-tight">
                    credits left
                  </span>
                </div>
                <p className="mt-1.5 text-muted-foreground">
                  {summary.usedThisPeriod} used this month
                </p>
              </div>
              <Separator
                orientation="vertical"
                className="hidden h-12 bg-primary/15 md:order-2 md:block"
              />
              <div className="order-3 basis-full md:basis-auto">
                <strong className="text-lg font-semibold tracking-tight">
                  {PLANS[summary.plan].name} plan
                </strong>
                <p
                  suppressHydrationWarning
                  className="mt-1.5 text-muted-foreground"
                >
                  {summary.monthlyCredits} credits a month ·{" "}
                  {periodText(summary)}
                </p>
              </div>
              <Button
                size="lg"
                className="order-2 ml-auto h-9 px-4 md:order-4 md:h-10.5 md:px-5"
                onClick={() => request("buy")}
              >
                <Plus className="size-4.5" /> Add credits
              </Button>
            </section>
            <h2 className="mt-9.5 mb-4.5 text-2xl font-medium tracking-tight">
              Compare plans
            </h2>
            <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
              {PLAN_IDS.map((id) => (
                <Tier key={id} id={id} summary={summary} request={request} />
              ))}
            </div>
            <div className="mt-5 flex flex-wrap items-center justify-between gap-x-5 gap-y-3">
              <p className="text-muted-foreground">
                Each completed generation uses {GENERATION_COST} credit. Visual
                edits are free.
              </p>
              {summary.plan !== "FREE" && (
                <div className="flex items-center gap-5">
                  <Button
                    variant="link"
                    className="px-0"
                    onClick={() => request(summary.plan as PaidPlan)}
                  >
                    {summary.cancelAtPeriodEnd ? "Resume plan" : "Renew early"}
                  </Button>
                  {!summary.cancelAtPeriodEnd && (
                    <Button
                      variant="link"
                      className="px-0"
                      onClick={() => request("cancel")}
                    >
                      Cancel plan
                    </Button>
                  )}
                </div>
              )}
            </div>
            {action && (
              <Checkout
                action={action}
                summary={summary}
                close={() => request(null)}
              />
            )}
          </>
        )}
      </main>
    </div>
  );
}

function Tier({
  id,
  summary,
  request,
}: {
  id: Plan;
  summary: BillingSummary;
  request: (action: Action) => void;
}) {
  const plan = PLANS[id];
  const current = summary.plan === id;
  return (
    <article
      className={cn(
        "flex flex-col rounded-3xl border p-4 shadow-xs sm:p-5.5",
        current &&
          "border-primary/40 bg-linear-to-b from-accent/50 to-background to-70%",
      )}
    >
      <div className="flex items-center justify-between gap-3 sm:block">
        <h3 className="flex items-center gap-2 text-lg font-semibold tracking-tight">
          <Plant plan={id} className="size-7" />
          {plan.name}
        </h3>
        <div className="text-xs text-muted-foreground sm:mt-4 sm:mb-0.5 sm:text-sm">
          <strong className="text-2xl leading-tight font-semibold tracking-tighter text-foreground sm:text-4xl">
            {formatPrice(plan.priceCents)}
          </strong>{" "}
          / month
        </div>
      </div>
      <p className="text-muted-foreground">
        {plan.monthlyCredits} credits a month
      </p>
      <ul className="mt-4 mb-5 grid gap-2.5 sm:mt-5.5 sm:mb-6.5">
        {plan.benefits.map((item) => (
          <li key={item} className="flex items-center gap-2">
            <Check className="size-3.75 shrink-0 text-primary" />
            {item}
          </li>
        ))}
      </ul>
      <div className="mt-auto">
        {current ? (
          <Button
            variant="soft"
            size="lg"
            className="pointer-events-none h-10.5 w-full"
          >
            <Check /> Current plan
          </Button>
        ) : id === "FREE" ? (
          summary.cancelAtPeriodEnd ? (
            <Button
              variant="soft"
              size="lg"
              className="pointer-events-none h-10.5 w-full"
            >
              Scheduled
            </Button>
          ) : (
            <Button
              variant="secondary"
              size="lg"
              className="h-10.5 w-full"
              onClick={() => request("cancel")}
            >
              Switch to Free
            </Button>
          )
        ) : (
          <Button
            variant="secondary"
            size="lg"
            className="h-10.5 w-full"
            onClick={() => request(id as PaidPlan)}
          >
            Choose {plan.name}
          </Button>
        )}
      </div>
    </article>
  );
}

function Checkout({
  action,
  summary,
  close,
}: {
  action: Action;
  summary: BillingSummary;
  close: () => void;
}) {
  const [custom, setCustom] = useState(false);
  const [amount, setAmount] = useState(String(CREDIT_TOP_UP_PRESETS[0]));
  const buy = useBuyCredits();
  const subscribe = useSubscribe();
  const cancel = useCancelSubscription();
  const busy = buy.isPending || subscribe.isPending || cancel.isPending;
  const topUp = action === "buy";
  const ending = action === "cancel";
  const same = action === summary.plan;
  const resume = same && summary.cancelAtPeriodEnd;
  const count = Number(amount);
  const valid =
    !topUp ||
    (Number.isInteger(count) &&
      count >= MIN_CREDIT_TOP_UP &&
      count <= MAX_CREDIT_TOP_UP);
  const plan = topUp || ending ? null : PLANS[action];
  const cost = formatPrice(
    topUp ? count * CREDIT_PRICE_CENTS : (plan?.priceCents ?? 0),
  );
  const title = topUp
    ? "Add credits"
    : ending
      ? "Cancel plan?"
      : resume
        ? "Resume plan"
        : same
          ? "Renew early"
          : "Switch to " + plan?.name;
  const description = topUp
    ? "One-time top-up at " +
      formatPrice(CREDIT_PRICE_CENTS) +
      " per credit. Extra credits never expire."
    : ending
      ? "Your plan stays active through " +
        format(new Date(summary.periodEndsAt), "MMM d, yyyy") +
        ", then switches to Free. You keep your remaining credits."
      : resume
        ? "Your " +
          plan?.name +
          " subscription will renew at " +
          cost +
          " per month. No credits are added today."
        : (same
            ? "Extend your plan by a month"
            : "Start a new monthly period today") +
          " for " +
          cost +
          " and add " +
          plan?.monthlyCredits +
          " credits to your balance.";

  function confirm() {
    if (!valid || busy) return;
    if (topUp) buy.mutate(count, { onSuccess: close });
    else if (ending) cancel.mutate(undefined, { onSuccess: close });
    else
      subscribe.mutate(
        {
          plan: action as PaidPlan,
          label: resume
            ? "Plan resumed"
            : same
              ? "Plan renewed"
              : "Plan updated",
        },
        { onSuccess: close },
      );
  }

  return (
    <Dialog open onOpenChange={(open) => !open && !busy && close()}>
      <DialogContent showCloseButton={false}>
        <DialogHeader className="gap-3">
          <div className="flex items-start justify-between gap-3">
            <DialogTitle className="text-2xl font-medium tracking-tight">
              {title}
            </DialogTitle>
            <DialogClose
              render={
                <Button
                  variant="ghost"
                  size="icon-sm"
                  aria-label="Close"
                  disabled={busy}
                />
              }
            >
              <X className="size-4.5" />
            </DialogClose>
          </div>
          <DialogDescription>{description}</DialogDescription>
        </DialogHeader>
        <form
          onSubmit={(e) => {
            e.preventDefault();
            confirm();
          }}
        >
          {topUp && (
            <>
              <ToggleGroup
                spacing={0.75}
                value={[custom ? "custom" : amount]}
                onValueChange={([value]) => {
                  if (!value) return;
                  setCustom(value === "custom");
                  setAmount(value === "custom" ? "" : value);
                }}
                className="mt-1.5 mb-4 w-full rounded-2xl bg-secondary p-1"
              >
                {[...CREDIT_TOP_UP_PRESETS.map(String), "custom"].map(
                  (value) => (
                    <ToggleGroupItem
                      key={value}
                      value={value}
                      className="h-9.5 flex-1 rounded-xl text-muted-foreground hover:bg-transparent hover:text-primary aria-pressed:bg-background aria-pressed:text-foreground aria-pressed:shadow-sm"
                    >
                      {value === "custom" ? "Custom" : value}
                    </ToggleGroupItem>
                  ),
                )}
              </ToggleGroup>
              {custom && (
                <Field className="mb-4 gap-2">
                  <FieldLabel htmlFor="credit-amount">
                    Credits ({MIN_CREDIT_TOP_UP}–
                    {MAX_CREDIT_TOP_UP.toLocaleString("en-US")})
                  </FieldLabel>
                  <Input
                    id="credit-amount"
                    autoFocus
                    type="number"
                    inputMode="numeric"
                    required
                    min={MIN_CREDIT_TOP_UP}
                    max={MAX_CREDIT_TOP_UP}
                    value={amount}
                    onChange={(e) => setAmount(e.target.value)}
                  />
                </Field>
              )}
              <div className="my-4 flex items-center justify-between gap-5">
                <span>New balance</span>
                <strong className="font-semibold">
                  {valid
                    ? (summary.credits + count).toLocaleString("en-US") +
                      " credits"
                    : "—"}
                </strong>
              </div>
            </>
          )}
          <p className="text-xs leading-normal text-muted-foreground">
            Simulated billing. No money will be charged.
          </p>
          <DialogFooter className="mt-5 items-center gap-4.5">
            <Button
              type="button"
              variant="link"
              className="text-foreground"
              onClick={close}
              disabled={busy}
            >
              {ending ? "Keep plan" : "Cancel"}
            </Button>
            <Button
              type="submit"
              size="lg"
              variant={ending ? "destructive" : "default"}
              disabled={busy || !valid}
            >
              {busy
                ? "Saving…"
                : ending
                  ? "Cancel plan"
                  : resume
                    ? "Resume plan"
                    : valid
                      ? "Confirm " + cost
                      : "Confirm"}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
