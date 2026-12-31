"use client";

import { useEffect, useRef, useState } from "react";

import { problemText } from "@/components/auth/sign-in-again";
import { ConflictDialog } from "@/components/admin/to-fix/conflict-dialog";
import { FixWindow, type FixActions, type KeptFix } from "@/components/admin/to-fix/fix-window";
import { CircleAlertIcon, CircleCheckIcon } from "@/components/icons";
import { Spinner } from "@/components/ui/spinner";
import type {
  DraftCheckResponse,
  NotAConflictResponse,
  StartCheckResponse,
  ToFixConflict,
  ToFixDocument,
} from "@/lib/contracts/to-fix";
import { rejectedAction, type ActionResult } from "@/lib/rag/app-errors";
import { Button } from "@/ui/button";

export const DRAFT_CHECK_POLL_MS = 4000;
/** 20 minutes. A check still running after that shows when the page is opened again. */
const MAX_POLLS = 300;

export type DraftCheckActions = FixActions & {
  loadDraftCheck: (draftId: string) => Promise<ActionResult<DraftCheckResponse>>;
  startCheck: (draftId: string) => Promise<ActionResult<StartCheckResponse>>;
  notAConflict: (id: string) => Promise<ActionResult<NotAConflictResponse>>;
};

/**
 * Compares a draft's new documents with the rest before anyone promotes it: it starts by itself, warns about what
 * disagrees and never holds the draft back.
 */
export function DraftCheck({
  draftId,
  actions,
  onDraftChanged,
}: {
  draftId: string;
  actions: DraftCheckActions;
  /** A fix joined the draft, so it's being built and checked again. */
  onDraftChanged: () => void;
}) {
  const [result, setResult] = useState<DraftCheckResponse | null>(null);
  const [failed, setFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const [open, setOpen] = useState<ToFixConflict | null>(null);
  const [fixing, setFixing] = useState<{ conflict: ToFixConflict; document: ToFixDocument } | null>(null);
  const [kept, setKept] = useState<Record<string, KeptFix>>({});
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const actionsRef = useRef(actions);
  useEffect(() => {
    actionsRef.current = actions;
  });

  useEffect(() => {
    let cancelled = false;
    let timer: ReturnType<typeof setTimeout> | null = null;
    const load = async (polls: number) => {
      const { loadDraftCheck, startCheck } = actionsRef.current;
      let loaded = await loadDraftCheck(draftId).catch((cause: unknown) => rejectedAction("draft_check", cause));
      if (cancelled) return;
      // Never checked, or an admin asked for another go after one that failed.
      if (loaded.ok && (!loaded.data.check || (polls === 0 && attempt > 0 && loaded.data.check.status === "failed"))) {
        const started = await startCheck(draftId).catch((cause: unknown) => rejectedAction("draft_check", cause));
        if (cancelled) return;
        loaded = started.ok ? { ok: true, data: { ...loaded.data, check: started.data.check } } : started;
      }
      setFailed(!loaded.ok);
      if (!loaded.ok) return;
      setResult(loaded.data);
      if (loaded.data.check?.status === "running" && polls < MAX_POLLS) {
        timer = setTimeout(() => void load(polls + 1), DRAFT_CHECK_POLL_MS);
      }
    };
    void load(0);
    return () => {
      cancelled = true;
      if (timer) clearTimeout(timer);
    };
  }, [draftId, attempt]);

  async function dismiss(conflict: ToFixConflict) {
    setBusy(true);
    setError(null);
    const done = await actions.notAConflict(conflict.id).catch((cause: unknown) => rejectedAction("draft_check", cause));
    setBusy(false);
    if (!done.ok) {
      setError(problemText(done.error));
      return;
    }
    setOpen(null);
    setResult((current) => current && { ...current, conflicts: current.conflicts.filter((other) => passagesOf(other) !== passagesOf(conflict)) });
  }

  return (
    <>
      <DraftCheckNotice
        onOpen={(conflict) => {
          setError(null);
          setOpen(conflict);
        }}
        onRetry={() => {
          setResult(null);
          setAttempt((current) => current + 1);
        }}
        result={failed ? "failed" : result}
      />
      {open ? (
        <ConflictDialog
          busy={busy}
          conflict={open}
          error={error}
          onClose={() => setOpen(null)}
          onFix={(document) => {
            setOpen(null);
            setFixing({ conflict: open, document });
          }}
          onNotAConflict={() => void dismiss(open)}
        />
      ) : null}
      {fixing ? (
        <FixWindow
          actions={actions}
          kept={kept[keyOf(fixing)]}
          onClose={() => setFixing(null)}
          onDone={() => {
            setFixing(null);
            onDraftChanged();
          }}
          onKeep={(fix) => setKept((current) => ({ ...current, [keyOf(fixing)]: fix }))}
          // The first one stands: one that arrives late must not replace edited words.
          onSuggested={(fix) => setKept((current) => ({ [keyOf(fixing)]: fix, ...current }))}
          problem={fixing.conflict.difference}
          target={{ documentId: fixing.document.id, question: null, conflictId: fixing.conflict.id }}
          title={fixing.document.title}
        />
      ) : null}
    </>
  );
}

/** Not a conflict puts aside two passages, with every disagreement between them. */
const passagesOf = ({ a, b }: ToFixConflict) => [a, b].map(({ document, text }) => JSON.stringify([document.id, text])).sort().join();

/** Either side of a disagreement can be the wrong one, and each has its own wording. */
const keyOf = ({ conflict, document }: { conflict: ToFixConflict; document: { id: string } }) => `${conflict.id}/${document.id}`;

const PARTIAL = "Some passages couldn't be compared.";

/** What the check says, on its own so /design-check can show each state still. */
export function DraftCheckNotice({
  result,
  onOpen,
  onRetry,
}: {
  /** Null while it's being read. */
  result: DraftCheckResponse | "failed" | null;
  onOpen: (conflict: ToFixConflict) => void;
  onRetry: () => void;
}) {
  const conflicts = result === "failed" || result === null ? [] : result.conflicts;
  const check = result === "failed" || result === null ? null : result.check;
  const running = result === null || check?.status === "running";
  const failed = result === "failed" || check?.status === "failed";
  return (
    <section aria-label="Disagreements" className="flex flex-col gap-2 border-t border-border pt-4">
      <div className="flex min-h-8 items-center gap-2 text-sm leading-5 text-foreground-3">
        <span className="flex shrink-0 items-center">
          {running ? (
            <Spinner label="Comparing documents" />
          ) : failed || conflicts.length > 0 ? (
            <CircleAlertIcon className="size-4 text-warning-text" />
          ) : (
            <CircleCheckIcon className="size-4 text-success" />
          )}
        </span>
        <span className="min-w-0 flex-1" role="status">
          {conflicts.length > 0
            ? `${conflicts.length === 1 ? "1 passage in this draft may disagree" : `${conflicts.length} passages in this draft may disagree`} with other documents. You can still promote it.`
            : running
              ? "Comparing the new documents with the rest. You can promote without waiting."
              : failed
                ? "Couldn't compare the new documents with the rest. You can still promote the draft."
                : `The new documents don't disagree with the rest.${check?.partial ? ` ${PARTIAL}` : ""}`}
        </span>
        {failed ? (
          <Button onClick={onRetry} size={32} variant="secondary">
            Try again
          </Button>
        ) : null}
      </div>
      {conflicts.length > 0 ? (
        <ul aria-label="Passages that may disagree" className="m-0 flex list-none flex-col p-0">
          {conflicts.map((conflict) => (
            <li className="flex items-center gap-4 border-t border-border py-2.5" key={conflict.id}>
              <div className="flex min-w-0 flex-1 flex-col gap-0.5">
                <span className="text-sm leading-5 wrap-anywhere text-foreground">{conflict.difference}</span>
                <span className="truncate text-xs leading-4 text-muted-foreground">
                  {conflict.a.document.title} and {conflict.b.document.title}
                </span>
              </div>
              <Button aria-label={`Compare: ${conflict.difference}`} onClick={() => onOpen(conflict)} size={32}>
                Compare
              </Button>
            </li>
          ))}
        </ul>
      ) : null}
    </section>
  );
}
