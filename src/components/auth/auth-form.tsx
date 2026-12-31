"use client";

import { useState, type FormEvent } from "react";

import { OFFLINE_MESSAGE, refusalMessage } from "@/components/auth/sign-in-error";
import { ProofStage } from "@/components/auth/proof-stage";
import { TURNSTILE_FAILED_MESSAGE, useTurnstile } from "@/components/auth/use-turnstile";
import { Button } from "@/ui/button";
import { Field, PasswordField } from "@/ui/field";
import { UsefulBrainLogo } from "@/components/useful-brain-logo";
import { fullLoad } from "@/lib/full-load";
import type { WorkspaceBranding } from "@/lib/workspace-branding";

export function AuthForm({
  branding,
  returnTo = "/",
  turnstileSiteKey,
}: {
  branding: WorkspaceBranding;
  /** The page that sent them to sign in (signInReturnPath). */
  returnTo?: string;
  turnstileSiteKey: string | null;
}) {
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState(false);
  const turnstile = useTurnstile(turnstileSiteKey, "login");
  const shownError = error ?? (turnstile.failed ? TURNSTILE_FAILED_MESSAGE : null);

  async function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget;
    // Said here, so an empty try never reads as a wrong password or spends the single-use bot check.
    if (!email.trim() || !password) {
      setError("Enter your email and password.");
      form.querySelector<HTMLInputElement>(`input[name=${email.trim() ? "password" : "email"}]`)?.focus();
      return;
    }
    setError(null);
    setPending(true);
    const fail = (message: string) => {
      setError(message);
      setPending(false);
      turnstile.reset();
      // The button was disabled while the request ran, which drops focus: the next try starts at the password.
      form.querySelector<HTMLInputElement>("input[name=password]")?.focus();
    };
    try {
      const response = await fetch("/api/auth/login", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(
          turnstileSiteKey ? { email, password, turnstileToken: turnstile.token } : { email, password },
        ),
      });
      if (!response.ok) {
        fail(await refusalMessage(response));
        return;
      }
      fullLoad(returnTo);
    } catch {
      fail(OFFLINE_MESSAGE);
    }
  }

  return (
    <main className="flex min-h-full flex-1 bg-background">
      <div className="flex w-full shrink-0 flex-col px-6 pb-8 pt-9 sm:px-[72px] lg:w-[560px]">
        <UsefulBrainLogo name={branding.productName} />
        <div className="flex max-w-[376px] flex-1 flex-col justify-center gap-7 py-10">
          <div className="flex flex-col gap-1.5">
            <h1 className="text-2xl font-semibold leading-8 tracking-[-0.02em] text-foreground">
              Sign in to {branding.companyName ?? branding.productName}
            </h1>
            <p className="text-[15px] leading-6 text-foreground-3">
              Ask about company documents. Every answer shows the passage behind it.
            </p>
          </div>
          <form className="flex flex-col gap-3" noValidate onSubmit={onSubmit}>
            <Field
              autoComplete="email"
              autoFocus
              label="Email"
              name="email"
              onChange={(event) => setEmail(event.target.value)}
              raised
              required
              size={44}
              type="email"
              value={email}
            />
            <PasswordField
              autoComplete="current-password"
              error={shownError ?? undefined}
              label="Password"
              name="password"
              onChange={(event) => setPassword(event.target.value)}
              raised
              required
              size={44}
              value={password}
            />
            <p className="sr-only" role="alert">
              {shownError}
            </p>
            {turnstile.widget}
            <Button disabled={pending || !turnstile.ready} size={36} style={{ height: 44, marginTop: 4 }} type="submit" variant="primary">
              {pending ? "Signing in" : "Sign in"}
            </Button>
          </form>
          <p className="text-xs leading-[18px] text-muted-foreground">
            You&apos;ll only see documents your department and role can read.
          </p>
          <div className="flex flex-col gap-1.5 text-base leading-5 text-foreground-3">
            <p>Forgot your password? Ask your admin for a reset link.</p>
            <p>No account yet? Ask your admin for an invite.</p>
          </div>
        </div>
        <p className="text-xs leading-4 text-muted-foreground">{branding.companyName}</p>
      </div>
      <ProofStage sample={branding.sample} />
    </main>
  );
}
