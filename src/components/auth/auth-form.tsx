"use client";

import { useRouter } from "next/navigation";
import { useState, type FormEvent } from "react";

import { ProofStage } from "@/components/auth/proof-stage";
import { TURNSTILE_FAILED_MESSAGE, useTurnstile } from "@/components/auth/use-turnstile";
import { Button } from "@/ui/button";
import { Field, PasswordField } from "@/ui/field";
import { UsefulBrainLogo } from "@/components/useful-brain-logo";
import type { WorkspaceBranding } from "@/lib/workspace-branding";

export function AuthForm({
  branding,
  turnstileSiteKey,
}: {
  branding: WorkspaceBranding;
  turnstileSiteKey: string | null;
}) {
  const router = useRouter();
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState(false);
  const turnstile = useTurnstile(turnstileSiteKey, "login");
  const shownError = error ?? (turnstile.failed ? TURNSTILE_FAILED_MESSAGE : null);

  async function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError(null);
    setPending(true);
    try {
      const response = await fetch("/api/auth/login", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(
          turnstileSiteKey ? { email, password, turnstileToken: turnstile.token } : { email, password },
        ),
      });
      const payload = (await response.json().catch(() => null)) as { message?: string } | null;
      if (!response.ok) {
        setError(typeof payload?.message === "string" ? payload.message : "The request could not be completed.");
        setPending(false);
        turnstile.reset();
        return;
      }
      router.push("/");
      router.refresh();
    } catch {
      setError("The request could not be completed.");
      setPending(false);
      turnstile.reset();
    }
  }

  return (
    <main className="flex min-h-full flex-1 bg-background">
      <div className="flex w-full shrink-0 flex-col px-6 pb-8 pt-9 sm:px-[72px] lg:w-[560px]">
        <UsefulBrainLogo name={branding.productName} />
        <div className="flex max-w-[376px] flex-1 flex-col justify-center gap-7 py-10">
          <div className="flex flex-col gap-1.5">
            <h1 className="text-2xl font-semibold leading-8 tracking-[-0.02em] text-foreground">
              Sign in to {branding.companyName}
            </h1>
            <p className="text-[15px] leading-6 text-foreground-3">
              Ask about company documents. Every answer shows the passage behind it.
            </p>
          </div>
          <form className="flex flex-col gap-3" noValidate onSubmit={onSubmit}>
            <Field
              autoComplete="email"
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
              Sign in
            </Button>
          </form>
          <p className="text-xs leading-[18px] text-muted-foreground">
            You&apos;ll only see documents your department and role can read.
          </p>
          <p className="text-base leading-5 text-foreground-3">
            No account yet? Ask your admin for an invite.
          </p>
        </div>
        <p className="text-xs leading-4 text-muted-foreground">{branding.companyName}</p>
      </div>
      <ProofStage />
    </main>
  );
}
