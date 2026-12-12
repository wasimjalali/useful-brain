"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState, type FormEvent } from "react";

import { ProofStage } from "@/components/auth/proof-stage";
import { Button } from "@/ui/button";
import { Field, PasswordField } from "@/ui/field";
import { UsefulBrainLogo } from "@/components/useful-brain-logo";
import type { WorkspaceBranding } from "@/lib/workspace-branding";

export function AuthForm({
  branding,
  mode,
}: {
  branding: WorkspaceBranding;
  mode: "login" | "signup";
}) {
  const router = useRouter();
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [signupCode, setSignupCode] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState(false);
  const isSignup = mode === "signup";

  async function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError(null);
    setPending(true);
    try {
      const response = await fetch(isSignup ? "/api/auth/signup" : "/api/auth/login", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(
          isSignup ? { email, password, signupCode } : { email, password },
        ),
      });
      const payload = (await response.json().catch(() => null)) as { message?: string } | null;
      if (!response.ok) {
        setError(typeof payload?.message === "string" ? payload.message : "The request could not be completed.");
        setPending(false);
        return;
      }
      router.push("/");
      router.refresh();
    } catch {
      setError("The request could not be completed.");
      setPending(false);
    }
  }

  const errorField: "password" | "signupCode" =
    isSignup && error && /code/i.test(error) ? "signupCode" : "password";
  const fieldError = (target: "email" | "password" | "signupCode") =>
    error && errorField === target ? error : undefined;

  return (
    <main className="flex min-h-full flex-1 bg-background">
      <div className="flex w-full shrink-0 flex-col px-6 pb-8 pt-9 sm:px-[72px] lg:w-[560px]">
        <UsefulBrainLogo name={branding.productName} />
        <div className="flex max-w-[376px] flex-1 flex-col justify-center gap-7 py-10">
          <div className="flex flex-col gap-1.5">
            <h1 className="text-2xl font-semibold leading-8 tracking-[-0.02em] text-foreground">
              {isSignup ? "Create your account" : `Sign in to ${branding.companyName}`}
            </h1>
            <p className="text-[15px] leading-6 text-foreground-3">
              Ask about company documents. Every answer shows the passage behind it.
            </p>
          </div>
          <form className="flex flex-col gap-3" noValidate onSubmit={onSubmit}>
            <Field
              autoComplete="email"
              error={fieldError("email")}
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
              autoComplete={isSignup ? "new-password" : "current-password"}
              error={fieldError("password")}
              label="Password"
              minLength={isSignup ? 8 : undefined}
              name="password"
              onChange={(event) => setPassword(event.target.value)}
              raised
              required
              size={44}
              value={password}
            />
            {isSignup ? (
              <Field
                autoComplete="off"
                error={fieldError("signupCode")}
                label="Signup code"
                name="signupCode"
                onChange={(event) => setSignupCode(event.target.value)}
                raised
                size={44}
                type="password"
                value={signupCode}
              />
            ) : null}
            <p className="sr-only" role="alert">
              {error}
            </p>
            <Button disabled={pending} size={36} style={{ height: 44, marginTop: 4 }} type="submit" variant="primary">
              {isSignup ? "Create account" : "Sign in"}
            </Button>
          </form>
          <p className="text-xs leading-[18px] text-muted-foreground">
            You&apos;ll only see documents your department and role can read.
          </p>
          <p className="text-base leading-5 text-foreground-3">
            {isSignup ? (
              <Link className="text-foreground underline" href="/login">
                Sign in
              </Link>
            ) : (
              <Link className="text-foreground underline" href="/signup">
                Create account
              </Link>
            )}
          </p>
        </div>
        <p className="text-xs leading-4 text-muted-foreground">{branding.companyName}</p>
      </div>
      <ProofStage />
    </main>
  );
}
