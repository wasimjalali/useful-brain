"use client";

import { useRouter } from "next/navigation";
import { useState, type FormEvent } from "react";

import { OFFLINE_MESSAGE, refusalMessage } from "@/components/auth/sign-in-error";
import { ProofStage } from "@/components/auth/proof-stage";
import { TURNSTILE_FAILED_MESSAGE, useTurnstile } from "@/components/auth/use-turnstile";
import { Button } from "@/ui/button";
import { MIN_PASSWORD_LENGTH } from "@/lib/auth/password-rules";
import { Field, PasswordField } from "@/ui/field";
import { UsefulBrainLogo } from "@/components/useful-brain-logo";
import type { WorkspaceBranding } from "@/lib/workspace-branding";

const TOO_SHORT = `Use at least ${MIN_PASSWORD_LENGTH} characters.`;

export function InviteAcceptForm({
  branding,
  token,
  turnstileSiteKey,
}: {
  branding: WorkspaceBranding;
  token: string;
  turnstileSiteKey: string | null;
}) {
  const router = useRouter();
  const [name, setName] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState(false);
  const turnstile = useTurnstile(turnstileSiteKey, "invite");
  const shownError = error ?? (turnstile.failed ? TURNSTILE_FAILED_MESSAGE : null);

  async function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget;
    const fail = (message: string) => {
      setError(message);
      setPending(false);
      // The button was disabled while the request ran, which drops focus: the next try starts at the password.
      form.querySelector<HTMLInputElement>("input[name=password]")?.focus();
    };
    // Brain checks this too; saying it here saves the round trip and the single-use bot check.
    if (password.length < MIN_PASSWORD_LENGTH) {
      fail(TOO_SHORT);
      return;
    }
    setError(null);
    setPending(true);
    try {
      const response = await fetch("/api/auth/invite", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(
          turnstileSiteKey
            ? { token, name, password, turnstileToken: turnstile.token }
            : { token, name, password },
        ),
      });
      if (!response.ok) {
        fail(await refusalMessage(response));
        turnstile.reset();
        return;
      }
      router.push("/chat");
      router.refresh();
    } catch {
      fail(OFFLINE_MESSAGE);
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
              Create your account
            </h1>
            <p className="text-[15px] leading-6 text-foreground-3">
              Set a name and password to ask about {branding.companyName}&apos;s documents.
            </p>
          </div>
          <form className="flex flex-col gap-3" noValidate onSubmit={onSubmit}>
            <Field
              autoComplete="name"
              autoFocus
              label="Name"
              name="name"
              onChange={(event) => setName(event.target.value)}
              raised
              required
              size={44}
              value={name}
            />
            <PasswordField
              autoComplete="new-password"
              error={shownError ?? undefined}
              hint={`At least ${MIN_PASSWORD_LENGTH} characters`}
              label="Password"
              minLength={MIN_PASSWORD_LENGTH}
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
              {pending ? "Creating account" : "Create account"}
            </Button>
          </form>
        </div>
        <p className="text-xs leading-4 text-muted-foreground">{branding.companyName}</p>
      </div>
      <ProofStage />
    </main>
  );
}
