"use client";

import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";

import { ProblemAlert } from "@/components/auth/problem-alert";
import { problemText, SESSION_ENDED } from "@/components/auth/sign-in-again";
import { checkDocumentsAction } from "@/app/admin-to-fix-actions";
import { ConfirmDialog } from "@/components/admin/sources/confirm-dialog";
import type { CheckView } from "@/lib/contracts/to-fix-view";
import { rejectedAction } from "@/lib/rag/app-errors";
import { Button } from "@/ui/button";

const POLL_MS = 5000;

/** Compares the documents this admin can read, after a confirm that says what it takes. What it finds joins the list. */
export function CheckDocumentsButton({ check }: { check: CheckView }) {
  const router = useRouter();
  const [confirming, setConfirming] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const { running } = check;

  useEffect(() => {
    if (!running) return;
    const timer = setInterval(() => router.refresh(), POLL_MS);
    return () => clearInterval(timer);
  }, [running, router]);

  async function start() {
    setBusy(true);
    const result = await checkDocumentsAction(null).catch((cause: unknown) => rejectedAction("to_fix_check", cause));
    setBusy(false);
    setConfirming(false);
    setError(result.ok ? null : problemText(result.error));
    if (result.ok) router.refresh();
  }

  return (
    <div className="flex items-center gap-3">
      {error === SESSION_ENDED ? (
        <ProblemAlert>{error}</ProblemAlert>
      ) : error ? (
        <p className="m-0 max-w-72 text-right text-xs max-md:text-left leading-4 text-destructive" role="alert">
          {error}
        </p>
      ) : check.label ? (
        <p className="m-0 max-w-72 text-right text-xs max-md:text-left leading-4 text-muted-foreground" role="status">
          {check.label}
        </p>
      ) : null}
      <Button disabled={running} onClick={() => setConfirming(true)} variant="secondary">
        {running ? "Checking documents" : "Check documents"}
      </Button>
      {confirming ? (
        <ConfirmDialog
          body="Compares the documents you can read and lists passages that disagree. It spends model usage and takes a few minutes. You can leave this page."
          busy={busy}
          confirmLabel="Check documents"
          onCancel={() => setConfirming(false)}
          onConfirm={() => void start()}
          title="Check for disagreements"
        />
      ) : null}
    </div>
  );
}
