"use client";

import Link from "next/link";
import { Menu } from "lucide-react";
import { HomeLink } from "@/components/brand";
import { Button, buttonVariants } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";

const links = [
  ["Examples", "#changes"],
  ["Features", "#features"],
  ["Pricing", "#pricing"],
] as const;

export function LandingHeader() {
  return (
    <header className="absolute inset-x-0 top-0 z-10">
      <div className="mx-auto flex h-20 w-full max-w-7xl items-center gap-8 px-6 text-sm font-medium lg:px-8">
        <HomeLink href="#top" ink />
        <nav
          aria-label="Main"
          className="ml-auto hidden items-center gap-10 md:flex"
        >
          {links.map(([label, href]) => (
            <a
              key={label}
              href={href}
              className="underline-offset-6 hover:underline"
            >
              {label}
            </a>
          ))}
        </nav>
        <div className="ml-auto flex items-center gap-6 md:ml-0">
          <Link
            href="/login"
            className="hidden underline-offset-6 hover:underline md:block"
          >
            Log in
          </Link>
          <Link
            href="/signup"
            className={buttonVariants({ variant: "contrast", size: "lg" })}
          >
            Get started
          </Link>
          <DropdownMenu>
            <DropdownMenuTrigger
              render={
                <Button variant="ghost" size="icon-lg" className="md:hidden" />
              }
              aria-label="Open navigation"
            >
              <Menu className="size-6" />
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end" sideOffset={12} className="w-56">
              {[...links, ["Log in", "/login"] as const].map(
                ([label, href]) => (
                  <DropdownMenuItem
                    key={label}
                    render={<a href={href} />}
                    className="py-3 text-base"
                  >
                    {label}
                  </DropdownMenuItem>
                ),
              )}
            </DropdownMenuContent>
          </DropdownMenu>
        </div>
      </div>
    </header>
  );
}
