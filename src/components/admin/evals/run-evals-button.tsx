"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";

import { leftOutText, runCost, runMinutes } from "@/app/(app)/admin/evals/mappers";
import { runEvalsAction } from "@/app/eval-actions";
import { ConfirmDialog } from "@/components/admin/sources/confirm-dialog";
import { EVAL_RUNS_PER_DAY, NOTHING_TO_ASK } from "@/lib/contracts/admin-metrics";
import { FULL_CHECK } from "@/lib/eval/full-check";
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
  /** How many questions this admin's run would ask; 0 when there's nothing to ask. */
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
          body={
            questions === 0
              ? NOTHING_TO_ASK
              : `Asks ${questions} of the ${FULL_CHECK.questions} test questions on the live model, with your access. It takes about ${runMinutes(questions)} minutes and costs about ${runCost(questions)}. You can leave the page. There are ${EVAL_RUNS_PER_DAY} runs a day for all admins. ${leftOutText(questions, "you")}`
          }
          busy={busy}
          confirmLabel={questions === 0 ? undefined : "Run evals"}
          onCancel={() => setConfirming(false)}
          onConfirm={() => void start()}
          title="Run evals"
        />
      ) : null}
    </div>
  );
}
