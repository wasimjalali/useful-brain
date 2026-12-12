"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";

import { runEvalsAction } from "@/app/eval-actions";
import { ConfirmDialog } from "@/components/admin/sources/confirm-dialog";
import { Button } from "@/ui/button";

/**
 * Starts an eval run after a confirm that says what it spends. Disabled while a
 * run is running; Brain refuses a second run anyway.
 */
export function RunEvalsButton({ running, questions }: { running: boolean; questions: number }) {
  const router = useRouter();
  const [confirming, setConfirming] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function start() {
    setBusy(true);
    const result = await runEvalsAction();
    setBusy(false);
    setConfirming(false);
    if (result.ok) {
      setError(null);
      router.refresh();
    } else {
      setError(result.error.message);
    }
  }

  return (
    <div className="flex items-center gap-3">
      {error ? (
        <p className="m-0 text-xs leading-4 text-destructive" role="alert">
          {error}
        </p>
      ) : null}
      <Button disabled={running} onClick={() => setConfirming(true)} variant="primary">
        {running ? "Run in progress" : "Run evals"}
      </Button>
      {confirming ? (
        <ConfirmDialog
          body={`Runs ${questions} questions on the live model and the active generation. It spends Workers AI and takes a few minutes.`}
          busy={busy}
          confirmLabel="Run evals"
          onCancel={() => setConfirming(false)}
          onConfirm={() => void start()}
          title="Run evals"
        />
      ) : null}
    </div>
  );
}
