"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";

import { runEvalsAction } from "@/app/eval-actions";
import { ConfirmDialog } from "@/components/admin/sources/confirm-dialog";
import { rejectedAction } from "@/lib/rag/app-errors";
import { Button } from "@/ui/button";

/**
 * Starts an eval run after a confirm that says what it spends. Disabled while a
 * run is running (Brain refuses a second run anyway) and when the runs list
 * couldn't load, since then nobody knows whether one is running.
 */
export function RunEvalsButton({
  running,
  unavailable = false,
  questions,
}: {
  running: boolean;
  /** The runs list failed to load: the page says so, and the button stays "Run evals", disabled. */
  unavailable?: boolean;
  questions: number;
}) {
  const router = useRouter();
  const [confirming, setConfirming] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function start() {
    setBusy(true);
    const result = await runEvalsAction().catch((error: unknown) => rejectedAction("run_evals", error));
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
        <p className="m-0 max-w-72 text-right text-xs leading-4 text-destructive" role="alert">
          {error}
        </p>
      ) : null}
      <Button disabled={running || unavailable} onClick={() => setConfirming(true)} variant="primary">
        {running ? "Run in progress" : "Run evals"}
      </Button>
      {confirming ? (
        <ConfirmDialog
          body={`Runs ${questions} questions on the live answer model and the active generation. It spends model usage and takes a few minutes.`}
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
