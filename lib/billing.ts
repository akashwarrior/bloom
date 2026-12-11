export const PAID_PLANS = ["STARTER", "PRO", "MAX"] as const;
export type PaidPlan = (typeof PAID_PLANS)[number];
export type Plan = "FREE" | PaidPlan;

type PlanDetails = {
  name: string;
  priceCents: number;
  monthlyCredits: number;
  benefits: string[];
};

export const PLANS: Record<Plan, PlanDetails> = {
  FREE: {
    name: "Free",
    priceCents: 0,
    monthlyCredits: 5,
    benefits: ["Build in chat", "Live preview", "Version history"],
  },
  STARTER: {
    name: "Starter",
    priceCents: 900,
    monthlyCredits: 75,
    benefits: [
      "Chat-based edits",
      "Website and graphic design",
      "Commercial use",
    ],
  },
  PRO: {
    name: "Pro",
    priceCents: 2500,
    monthlyCredits: 200,
    benefits: [
      "Everything in Starter",
      "Advanced reasoning",
      "Priority generation",
    ],
  },
  MAX: {
    name: "Max",
    priceCents: 3000,
    monthlyCredits: 400,
    benefits: [
      "Everything in Pro",
      "Longer project memory",
      "Priority support",
    ],
  },
};

export const PLAN_IDS = ["FREE", ...PAID_PLANS] as const;

export const PLAN_COMPARISON: [string, string, string, string][] = [
  ["Credits / month", "75", "200", "400"],
  ["Generation speed", "Standard", "Priority", "Priority"],
  ["Website, Marketing & graphics", "Included", "Included", "Included"],
  ["Chat-based refinements", "Included", "Included", "Included"],
  ["Commercial usage", "Included", "Included", "Included"],
  ["Advanced reasoning", "—", "Included", "Included"],
  ["Rendering queue", "Standard", "Priority", "Priority"],
  ["Context memory", "Standard", "Standard", "Extended"],
  ["Experimental features", "—", "Early access", "Full access"],
];

export const CREDIT_PRICE_CENTS = 7;
export const CREDIT_TOP_UP_PRESETS = [100, 200, 500] as const;
export const MIN_CREDIT_TOP_UP = 50;
export const MAX_CREDIT_TOP_UP = 10_000;
export const GENERATION_COST = 1;

export type BillingSummary = {
  plan: Plan;
  credits: number;
  monthlyCredits: number;
  usedThisPeriod: number;
  periodStartedAt: string;
  periodEndsAt: string;
  cancelAtPeriodEnd: boolean;
};

export const OUT_OF_CREDITS = "OUT_OF_CREDITS";
export const BILLING_QUERY_KEY = ["billing"] as const;

export function formatPrice(cents: number) {
  return `$${(cents / 100).toFixed(cents % 100 ? 2 : 0)}`;
}
