"use client";

import Link from "next/link";
import { ArrowLeft, RotateCw } from "lucide-react";
import { Bud, HomeLink, Meadow } from "@/components/brand";
import { Button, buttonVariants } from "@/components/ui/button";

export function StatusPage({ retry }: { retry?: () => void }) {
  return (
    <main className="flex min-h-svh flex-col items-center bg-background text-center">
      <div className="mt-7 self-start px-6 lg:px-22">
        <HomeLink className="text-primary" />
      </div>
      <section className="m-auto grid justify-items-center px-5 pt-10 pb-6 lg:pt-16">
        <div
          aria-hidden
          className="flex items-center text-9xl leading-none font-semibold tracking-tighter text-primary"
        >
          {retry ? (
            <Bud className="size-28 -rotate-9" />
          ) : (
            <>
              4<Bud className="size-28 -rotate-9 lg:size-32" />4
            </>
          )}
        </div>
        <h1 className="mt-4 mb-3 text-3xl font-medium tracking-tighter text-balance lg:text-5xl">
          {retry ? "We couldn’t load this page" : "Page not found"}
        </h1>
        <p className="max-w-sm text-balance text-muted-foreground">
          {retry
            ? "Check your connection and try again."
            : "The link may be outdated, or you may need a different account to open it."}
        </p>
        <div className="mt-6 flex flex-wrap items-center justify-center gap-1.5">
          {retry && (
            <Button variant="contrast" size="lg" onClick={retry}>
              <RotateCw /> Try again
            </Button>
          )}
          <Link
            href="/"
            className={buttonVariants({
              variant: retry ? "ghost" : "contrast",
              size: "lg",
            })}
          >
            <ArrowLeft /> Back to home
          </Link>
        </div>
      </section>
      <Meadow windmill={false} />
    </main>
  );
}

export function PageLoading() {
  return (
    <main
      role="status"
      className="flex min-h-svh flex-col items-center justify-center gap-4 text-sm text-muted-foreground"
    >
      <Bud className="size-11 motion-safe:animate-float" />
      Opening Bloom…
    </main>
  );
}
