"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useRef, useState, type ReactNode } from "react";
import {
  ArrowLeft,
  ArrowUpRight,
  ChevronDown,
  ChevronRight,
  Coins,
  FolderOpen,
  LogOut,
  Menu,
  Palette,
  Settings2,
} from "lucide-react";
import { toast } from "sonner";
import { Bud, HomeLink } from "@/components/brand";
import { Avatar, AvatarFallback } from "@/components/ui/avatar";
import { Badge } from "@/components/ui/badge";
import { Button, buttonVariants } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import {
  Popover,
  PopoverContent,
  PopoverTitle,
  PopoverTrigger,
} from "@/components/ui/popover";
import { useBilling } from "@/hooks/use-billing";
import { authClient } from "@/lib/auth-client";
import { GENERATION_COST, PLANS } from "@/lib/billing";
import { initial, useWorkspaceUser } from "./workspace-user";

type CustomizeMenu = {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  content: ReactNode;
};

/** The workspace bar: home link, a link to projects (or back home), credits and the account menu. */
export function WorkspaceHeader({
  back = false,
  customize,
}: {
  back?: boolean;
  customize?: CustomizeMenu;
}) {
  return (
    <header className="flex h-16 items-center gap-7 px-6 md:h-20 lg:px-18">
      <HomeLink href="/home" ink className="mr-3" />
      <Link
        href={back ? "/home" : "/projects"}
        className="ml-auto hidden items-center gap-2 text-sm font-medium transition-colors hover:text-primary md:flex"
      >
        {back ? (
          <ArrowLeft className="size-4" />
        ) : (
          <FolderOpen className="size-4" />
        )}
        {back ? "Back home" : "Projects"}
      </Link>

      <div className="ml-auto flex items-center gap-1.5 md:ml-0 md:gap-5">
        <Credits />
        <Profile customize={customize} />
      </div>
    </header>
  );
}

function Credits() {
  const { data, isError } = useBilling();
  const credits = data?.credits;
  return (
    <Popover>
      <PopoverTrigger
        title="Plans and credits"
        render={
          <Button
            variant="soft"
            size="sm"
            className="h-9 gap-2 px-3 text-xs md:h-8.5 md:text-sm"
          />
        }
      >
        <Bud className="size-4" />
        {credits === undefined
          ? isError
            ? "Credits"
            : "… credits"
          : credits + (credits === 1 ? " credit" : " credits")}
      </PopoverTrigger>
      <PopoverContent align="end" sideOffset={12} className="w-80 gap-0">
        <div className="mb-3 flex items-center justify-between pl-1">
          <PopoverTitle className="text-lg font-semibold tracking-tight">
            Credits
          </PopoverTitle>
          {data && <Badge variant="soft">{PLANS[data.plan].name} plan</Badge>}
        </div>
        {data ? (
          <>
            <div className="flex items-center gap-1.5 pl-1 text-sm text-muted-foreground">
              <Bud className="size-7" />
              <strong className="text-4xl font-medium tracking-tighter text-foreground">
                {data.credits}
              </strong>
              available
            </div>
            <p className="mt-2.5 mb-4 pl-1 text-xs leading-relaxed text-muted-foreground">
              {PLANS[data.plan].monthlyCredits} credits per month. Each
              completed generation uses {GENERATION_COST} credit.
            </p>
          </>
        ) : (
          <p className="mb-4 pl-1 text-sm text-muted-foreground">
            {isError
              ? "Your balance is unavailable."
              : "Checking your balance…"}
          </p>
        )}
        <Link
          href="/plans"
          className={buttonVariants({
            variant: "contrast",
            size: "lg",
            className: "w-full",
          })}
        >
          Manage plan and credits <ArrowUpRight />
        </Link>
      </PopoverContent>
    </Popover>
  );
}

function Profile({ customize }: { customize?: CustomizeMenu }) {
  const user = useWorkspaceUser();
  const router = useRouter();
  const trigger = useRef<HTMLButtonElement>(null);
  const [menu, setMenu] = useState(false);

  async function logout() {
    try {
      const { error } = await authClient.signOut();
      if (error) throw new Error();
      router.replace("/login");
      router.refresh();
    } catch {
      toast.error("Couldn’t log out. Try again.");
    }
  }

  return (
    <>
      <DropdownMenu open={menu} onOpenChange={setMenu}>
        <DropdownMenuTrigger
          ref={trigger}
          render={
            <Button variant="ghost" className="size-11 p-0 md:size-auto" />
          }
        >
          <Avatar className="hidden size-8.5 after:hidden md:flex">
            <AvatarFallback className="bg-accent text-sm font-semibold text-accent-foreground">
              {initial(user.name)}
            </AvatarFallback>
          </Avatar>

          <ChevronDown className="hidden md:block -ml-1 mr-1" />
          <Menu className="size-6 text-foreground md:hidden" />
        </DropdownMenuTrigger>

        <DropdownMenuContent
          align="end"
          sideOffset={10}
          className="w-80 p-2 md:w-72"
        >
          <DropdownMenuGroup>
            <DropdownMenuLabel className="flex items-center gap-2.5 px-2.5 py-2 font-normal">
              <Avatar className="size-8.5 after:hidden">
                <AvatarFallback className="bg-accent text-sm font-semibold text-accent-foreground">
                  {initial(user.name)}
                </AvatarFallback>
              </Avatar>
              <span className="min-w-0">
                <span className="block truncate font-medium text-foreground">
                  {user.name}
                </span>
                <span className="block text-xs text-muted-foreground">
                  Personal workspace
                </span>
              </span>
            </DropdownMenuLabel>
          </DropdownMenuGroup>
          <DropdownMenuSeparator />
          <DropdownMenuItem
            className="md:hidden"
            render={<Link href="/projects" />}
          >
            <FolderOpen /> Projects
          </DropdownMenuItem>
          {customize && (
            <>
              <DropdownMenuItem
                onClick={() => {
                  setMenu(false);
                  customize.onOpenChange(true);
                }}
              >
                <Palette /> Customize home <ChevronRight className="ml-auto" />
              </DropdownMenuItem>
              <DropdownMenuSeparator />
            </>
          )}
          {!customize && <DropdownMenuSeparator className="md:hidden" />}
          <DropdownMenuItem render={<Link href="/plans" />}>
            <Coins /> Plans &amp; credits
          </DropdownMenuItem>
          <DropdownMenuItem render={<Link href="/settings" />}>
            <Settings2 /> Settings
          </DropdownMenuItem>
          <DropdownMenuItem onClick={logout}>
            <LogOut /> Log out
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>

      {customize && (
        <Popover open={customize.open} onOpenChange={customize.onOpenChange}>
          <PopoverContent
            anchor={trigger}
            align="end"
            sideOffset={10}
            className="w-80 gap-0"
          >
            {customize.content}
          </PopoverContent>
        </Popover>
      )}
    </>
  );
}
