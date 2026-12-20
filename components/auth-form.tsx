"use client";

import Image from "next/image";
import Link from "next/link";
import { useState, ViewTransition, type SubmitEvent } from "react";
import { useRouter } from "next/navigation";
import { ArrowUpRight, Eye, EyeOff, LoaderCircle } from "lucide-react";
import { HomeLink } from "@/components/brand";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import {
  Field,
  FieldError,
  FieldLabel,
  FieldSeparator,
} from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import {
  InputGroup,
  InputGroupAddon,
  InputGroupButton,
  InputGroupInput,
} from "@/components/ui/input-group";
import { Label } from "@/components/ui/label";
import { authClient } from "@/lib/auth-client";

const callbackURL = "/home";

type AuthProps = { mode: "login" | "signup"; googleEnabled: boolean };

export function AuthScreen({ mode, googleEnabled }: AuthProps) {
  const login = mode === "login";
  return (
    <main className="flex min-h-svh flex-col md:grid md:grid-cols-2 md:gap-4 md:p-4">
      <div className="flex flex-1 flex-col px-6 md:gap-9 md:px-4 md:pt-3 lg:px-12 lg:pt-7">
        <div className="absolute top-5 left-6 z-10 md:static">
          <HomeLink ink />
        </div>
        <section className="m-auto w-full max-w-98.5 pt-7.5 pb-21 md:pt-0 md:pb-17">
          <ViewTransition name="title" share="morph">
            <div>
              <h1 className="text-display">
                {login ? "welcome back" : "join bloom"}
                <span className="text-primary">.</span>
              </h1>
              <p className="mt-3 text-sm text-balance text-muted-foreground md:text-base">
                {login ? "New to Bloom?" : "Already have an account?"}{" "}
                <Link
                  replace
                  href={login ? "/signup" : "/login"}
                  className="font-semibold text-primary underline-offset-4 hover:underline"
                >
                  {login ? "Sign up" : "Log in"}
                </Link>
              </p>
            </div>
          </ViewTransition>
          <AccountForm mode={mode} googleEnabled={googleEnabled} />
        </section>
      </div>
      <aside
        aria-hidden
        className="relative order-first h-40 shrink-0 overflow-hidden md:order-none md:h-auto md:rounded-4xl"
      >
        <Image
          src="/art/valley-wide.webp"
          alt=""
          fill
          priority
          unoptimized
          className="object-fill md:hidden"
        />
        <Image
          src="/art/valley.webp"
          alt=""
          fill
          priority
          unoptimized
          className="hidden object-cover md:block"
        />
        <div className="absolute top-1/3 left-3/4 w-1/5 -translate-1/2 md:left-1/2 md:w-2/5 md:max-w-72">
          <Image
            src="/art/balloon.webp"
            alt=""
            width={640}
            height={640}
            unoptimized
            className="w-full animate-drift"
          />
        </div>
      </aside>
    </main>
  );
}

function AccountForm({ mode, googleEnabled }: AuthProps) {
  const login = mode === "login";
  const router = useRouter();
  const [visible, setVisible] = useState(false);
  const [busy, setBusy] = useState<"google" | "email" | null>(null);
  const [error, setError] = useState("");

  async function google() {
    if (busy) return;
    setError("");
    setBusy("google");
    try {
      const result = await authClient.signIn.social({
        provider: "google",
        callbackURL,
        requestSignUp: !login,
      });
      if (result.error)
        throw new Error(result.error.message || "Google sign-in failed.");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Google sign-in failed.");
      setBusy(null);
    }
  }

  async function submit(e: SubmitEvent<HTMLFormElement>) {
    e.preventDefault();
    if (busy) return;
    const data = new FormData(e.currentTarget);
    const email = String(data.get("email")).trim();
    const password = String(data.get("password"));
    const name = String(data.get("name") ?? "").trim();
    if (!login && !name) return setError("Enter your name.");
    setBusy("email");
    setError("");
    try {
      const result = login
        ? await authClient.signIn.email({
            email,
            password,
            rememberMe: data.has("remember"),
          })
        : await authClient.signUp.email({ email, password, name });
      if (result.error)
        throw new Error(result.error.message || "Authentication failed.");
      router.replace(callbackURL);
      router.refresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Authentication failed.");
      setBusy(null);
    }
  }

  return (
    <form
      method="post"
      aria-busy={!!busy}
      onSubmit={submit}
      onChange={() => setError("")}
      className="mt-6 flex flex-col gap-3.5 md:mt-8 md:gap-4"
    >
      {googleEnabled && (
        <>
          <ViewTransition name="social-button-google" share="morph">
            <Button
              type="button"
              variant="outline"
              size="xl"
              className="shadow-xs"
              disabled={!!busy}
              onClick={google}
            >
              {busy === "google" ? (
                <LoaderCircle className="size-4.5 motion-safe:animate-spin" />
              ) : (
                <Image
                  src="/art/google.svg"
                  alt=""
                  width={18}
                  height={18}
                  unoptimized
                />
              )}
              {busy === "google" ? "Connecting to Google…" : "Continue with Google"}
            </Button>
          </ViewTransition>
          <FieldSeparator className="my-0 text-sm">or</FieldSeparator>
        </>
      )}
      {!login && (
        <ViewTransition name="field-name" share="morph">
          <Field className="gap-2">
            <FieldLabel htmlFor="name">Name</FieldLabel>
            <Input
              id="name"
              name="name"
              autoComplete="name"
              required
              placeholder="Your name"
              className="h-12"
            />
          </Field>
        </ViewTransition>
      )}
      <ViewTransition name="field-email" share="morph">
        <Field className="gap-2">
          <FieldLabel htmlFor="email">Email</FieldLabel>
          <Input
            id="email"
            name="email"
            type="email"
            autoComplete="email"
            required
            placeholder="you@example.com"
            className="h-12"
          />
        </Field>
      </ViewTransition>
      <ViewTransition name="field-password" share="morph">
        <Field className="gap-2">
          <FieldLabel htmlFor="password">Password</FieldLabel>
          <InputGroup className="h-12 rounded-xl">
            <InputGroupInput
              id="password"
              name="password"
              required
              type={visible ? "text" : "password"}
              autoComplete={login ? "current-password" : "new-password"}
              minLength={login ? undefined : 8}
              placeholder={
                login ? "Enter your password" : "At least 8 characters"
              }
              className="text-base"
            />
            <InputGroupAddon align="inline-end">
              <InputGroupButton
                size="icon-sm"
                aria-label={visible ? "Hide password" : "Show password"}
                onClick={() => setVisible((value) => !value)}
              >
                {visible ? <EyeOff /> : <Eye />}
              </InputGroupButton>
            </InputGroupAddon>
          </InputGroup>
        </Field>
      </ViewTransition>
      {login && (
        <ViewTransition name="field-checkbox" share="morph">
          <Label className="cursor-pointer gap-2.5 font-normal">
            <Checkbox name="remember" defaultChecked />
            Remember me
          </Label>
        </ViewTransition>
      )}
      {error && <FieldError>{error}</FieldError>}
      <ViewTransition name="field-submit" share="morph">
        <Button
          type="submit"
          variant="contrast"
          size="xl"
          className="mt-2"
          disabled={!!busy}
        >
          {busy === "email" ? (
            <>
              <LoaderCircle className="motion-safe:animate-spin" />
              {login ? "Logging in…" : "Creating account…"}
            </>
          ) : (
            <>
              {login ? "Log in" : "Create account"} <ArrowUpRight />
            </>
          )}
        </Button>
      </ViewTransition>
    </form>
  );
}
