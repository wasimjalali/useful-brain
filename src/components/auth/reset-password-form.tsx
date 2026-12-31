"use client";

import { useId, useState, type FormEvent } from "react";

import { AuthStage } from "@/components/auth/auth-stage";
import { OFFLINE_MESSAGE, refusalMessage } from "@/components/auth/sign-in-error";
import { TURNSTILE_FAILED_MESSAGE, useTurnstile } from "@/components/auth/use-turnstile";
import { MIN_PASSWORD_LENGTH, PASSWORD_HINT, PASSWORD_TOO_SHORT } from "@/lib/auth/password-rules";
import { fullLoad } from "@/lib/full-load";
import type { WorkspaceBranding } from "@/lib/workspace-branding";
import { Button } from "@/ui/button";
import { Field, PasswordField } from "@/ui/field";

/** An open reset link: pick a new password, then sign in with it. */
export function ResetPasswordForm({
  branding,
  email,
  token,
  turnstileSiteKey,
}: {
  branding: WorkspaceBranding;
  /** Whose password it is. */
  email: string;
  token: string;
  turnstileSiteKey: string | null;
}) {
  const [password, setPassword] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [state, setState] = useState<"form" | "saving" | "done">("form");
  const doneId = useId();
  const turnstile = useTurnstile(turnstileSiteKey, "reset");
  const shownError = error ?? (turnstile.failed ? TURNSTILE_FAILED_MESSAGE : null);

  async function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget;
    const fail = (message: string) => {
      setError(message);
      setState("form");
      // The button was disabled while the request ran, which drops focus: the next try starts at the password.
      form.querySelector<HTMLInputElement>("input[name=password]")?.focus();
    };
    // Brain checks this too; saying it here saves the round trip and the single-use bot check.
    if (password.length < MIN_PASSWORD_LENGTH) {
      fail(PASSWORD_TOO_SHORT);
      return;
    }
    setError(null);
    setState("saving");
    try {
      const response = await fetch("/api/auth/reset", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(turnstileSiteKey ? { token, password, turnstileToken: turnstile.token } : { token, password }),
      });
      if (!response.ok) {
        fail(await refusalMessage(response));
        turnstile.reset();
        return;
      }
      setState("done");
    } catch {
      fail(OFFLINE_MESSAGE);
      turnstile.reset();
    }
  }

  if (state === "done") {
    return (
      <AuthStage branding={branding}>
        <div className="flex flex-col gap-1.5" id={doneId}>
          <h1 className="text-2xl font-semibold leading-8 tracking-[-0.02em] text-foreground">Your password is changed</h1>
          <p className="text-[15px] leading-6 text-foreground-3">You&apos;re signed out everywhere, connected apps included. Sign in with the new one.</p>
        </div>
        {/* Focus lands here, so the button carries the news to a screen reader. */}
        <Button aria-describedby={doneId} autoFocus onClick={() => fullLoad("/login")} size={36} style={{ height: 44 }} variant="primary">
          Go to sign-in
        </Button>
      </AuthStage>
    );
  }

  return (
    <AuthStage branding={branding}>
      <div className="flex flex-col gap-1.5">
        <h1 className="text-2xl font-semibold leading-8 tracking-[-0.02em] text-foreground">Choose a new password</h1>
        <p className="text-[15px] leading-6 text-foreground-3">Saving it signs you out on every device and disconnects any apps you connected.</p>
      </div>
      <form className="flex flex-col gap-3" noValidate onSubmit={onSubmit}>
        {/* Says whose account it is, to the person and to their password manager. */}
        <Field autoComplete="username" label="Email" name="username" raised readOnly size={44} type="email" value={email} />
        <PasswordField
          autoComplete="new-password"
          autoFocus
          error={shownError ?? undefined}
          hint={PASSWORD_HINT}
          label="New password"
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
        <Button
          disabled={state === "saving" || !turnstile.ready}
          size={36}
          style={{ height: 44, marginTop: 4 }}
          type="submit"
          variant="primary"
        >
          {state === "saving" ? "Saving" : "Save password"}
        </Button>
      </form>
    </AuthStage>
  );
}
