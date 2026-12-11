"use client";

import { useState } from "react";
import { ChartNoAxesColumnIncreasing } from "lucide-react";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { cn } from "@/lib/utils";

const months = ["Jan", "Feb", "Mar", "Apr", "May", "Jun"];
const amounts = {
  Income: [3250, 5600, 4150, 6400, 5100, 8620],
  Expenses: [2510, 3450, 1950, 2870, 4200, 2470],
};
type Metric = keyof typeof amounts;
const money = (value: number) => "$" + value.toLocaleString("en-US");

/** The sample finance app from the landing comparison, with sample data. */
export function TallyDashboard() {
  const [metric, setMetric] = useState<Metric>("Income");
  const [month, setMonth] = useState(1);
  const data = amounts[metric];
  const peak = Math.max(...data);
  return (
    <section
      aria-label="Tally demo"
      className="@container flex size-full flex-col bg-chart-1 px-5 pt-4 pb-3 leading-none tracking-tight text-chart-4 @xl:px-10 @xl:pt-8 @xl:pb-6"
    >
      <header className="flex items-center justify-between">
        <strong className="flex items-center gap-1 text-sm tracking-tighter @xl:text-2xl">
          <ChartNoAxesColumnIncreasing
            strokeWidth={3}
            className="size-4 text-chart-2 @xl:size-7"
          />
          Tally
        </strong>
        <ToggleGroup
          value={[metric]}
          onValueChange={([value]) => value && setMetric(value as Metric)}
          spacing={0}
          className="rounded-full bg-chart-4/10 p-0.5 @xl:p-1"
        >
          {(["Income", "Expenses"] as const).map((label) => (
            <ToggleGroupItem
              key={label}
              value={label}
              className="h-auto rounded-full px-2 py-1 text-xs font-medium text-chart-4 hover:bg-chart-4/10 hover:text-chart-4 aria-pressed:bg-chart-4 aria-pressed:text-chart-1 @xl:px-4 @xl:py-2.5 @xl:text-sm"
            >
              {label}
            </ToggleGroupItem>
          ))}
        </ToggleGroup>
      </header>
      <div aria-live="polite" className="mt-4 mb-3 @xl:mt-9 @xl:mb-5">
        <p className="text-xs text-chart-4/70 @xl:text-base">
          {months[month]} · {metric}
        </p>
        <strong className="mt-1.5 block text-4xl font-normal tracking-tighter @xl:mt-2.5 @xl:text-7xl">
          {money(data[month])}
        </strong>
      </div>
      <div className="flex min-h-0 flex-1 gap-2 @xl:gap-4">
        {data.map((value, i) => (
          <button
            key={i}
            onClick={() => setMonth(i)}
            aria-label={months[i] + " " + metric + " " + money(value)}
            aria-pressed={month === i}
            className="group flex flex-1 flex-col gap-1.5 text-center text-xs font-medium text-chart-4/70 outline-none focus-visible:ring-2 focus-visible:ring-chart-2 aria-pressed:text-chart-2 @xl:gap-3 @xl:text-sm"
          >
            <span className="flex min-h-0 flex-1 items-end">
              <span
                className={cn(
                  "block w-full rounded-sm bg-chart-3 transition-colors group-hover:bg-chart-3/80 @xl:rounded-md",
                  month === i && "bg-chart-2 group-hover:bg-chart-2",
                )}
                style={{ height: (value / peak) * 100 + "%" }}
              />
            </span>
            {months[i]}
          </button>
        ))}
      </div>
    </section>
  );
}
