"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";

import { uploadHref } from "@/app/(app)/admin/overview/mappers";
import { DocumentPanel } from "@/components/chat/evidence/document-panel";
import { CheckIcon, EllipsisIcon } from "@/components/icons";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import type { RequestOutcome } from "@/lib/contracts/document-requests";
import type { DocumentChangeResponse } from "@/lib/contracts/sources";
import type {
  AddAnswerBody,
  CloseQuestionBody,
  CloseQuestionResponse,
  DraftAnswerBody,
  DraftAnswerResponse,
  FixAddedResponse,
} from "@/lib/contracts/to-fix";
import type { OverdueRowView, QuestionRowView, ToFixRowView, ToFixView } from "@/lib/contracts/to-fix-view";
import { REQUEST_STATUS_LABEL } from "@/lib/labels";
import { effectiveLabel } from "@/lib/library/mappers";
import { rejectedAction, type ActionResult } from "@/lib/rag/app-errors";
import { Button, IconButton } from "@/ui/button";
import { EmptyState } from "@/ui/empty-state";
import { InlineAlert } from "@/ui/inline-alert";
import { SectionHeader, SectionLink } from "@/ui/section-header";

import { AnswerDialog, answerDraftFrom, type AnswerDraft } from "./answer-dialog";
import { ResolveRequestDialog } from "./resolve-request-dialog";
import { ToFixList } from "./to-fix-list";

export type ToFixActions = {
  closeQuestion: (input: CloseQuestionBody) => Promise<ActionResult<CloseQuestionResponse>>;
  stillCorrect: (documentId: string) => Promise<ActionResult<DocumentChangeResponse>>;
  draftAnswer: (input: DraftAnswerBody) => Promise<ActionResult<DraftAnswerResponse>>;
  addAnswer: (input: AddAnswerBody) => Promise<ActionResult<FixAddedResponse>>;
};

/** Everything wrong with the knowledge that this admin may know about, and the one next step for each. */
export function ToFixWorkspace({ view, actions }: { view: ToFixView; actions: ToFixActions }) {
  const router = useRouter();
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [resolving, setResolving] = useState<QuestionRowView | null>(null);
  const [answering, setAnswering] = useState<QuestionRowView | null>(null);
  // Kept by row while the page is open, so closing the window by accident loses no writing. Null: being drafted.
  const [answers, setAnswers] = useState<Record<string, AnswerDraft | null>>({});
  const [openDoc, setOpenDoc] = useState<{ id: string; title: string } | null>(null);
  // Dealt with here: the row goes at once, before the page is read again. New data starts afresh.
  const [handled, setHandled] = useState<ReadonlySet<string>>(new Set());
  const [seenView, setSeenView] = useState(view);
  if (view !== seenView) {
    setSeenView(view);
    setHandled(new Set());
  }

  // The row that was acted on is gone, so focus goes to what happened to it.
  const noticeRef = useRef<HTMLParagraphElement>(null);
  useEffect(() => {
    if (notice) noticeRef.current?.focus();
  }, [notice]);

  const rows = view.rows.filter((row) => !handled.has(row.id));

  async function act<T>(row: ToFixRowView, work: () => Promise<ActionResult<T>>, say: (data: T) => string) {
    setBusy(row.id);
    setError(null);
    setNotice(null);
    const result = await work().catch((cause: unknown) => rejectedAction("to_fix", cause));
    setBusy(null);
    if (!result.ok) {
      setError(result.error.message);
      return;
    }
    setResolving(null);
    setAnswering(null);
    setHandled((current) => new Set([...current, row.id]));
    setNotice(say(result.data));
    router.refresh();
  }

  const close = (row: QuestionRowView, outcome: CloseQuestionBody["outcome"], done: string) =>
    act(
      row,
      () => actions.closeQuestion({ question: row.title, requestIds: row.requestIds, outcome, through: row.through }),
      ({ closed }) => (closed ? done : "Another admin already closed this one."),
    );

  const stillCorrect = (row: OverdueRowView) =>
    act(
      row,
      () => actions.stillCorrect(row.documentId),
      ({ dates }) =>
        `${row.title} is due again ${dates?.reviewBy ? `on ${effectiveLabel(dates.reviewBy)}` : "in a year"}, once you promote the draft.`,
    );

  async function draftAnswer(row: QuestionRowView) {
    setAnswers((current) => ({ ...current, [row.id]: null }));
    const result = await actions
      .draftAnswer({ question: row.title, askedAfter: row.askedAfter[0] ?? null })
      .catch((cause: unknown) => rejectedAction("to_fix_draft", cause));
    setAnswers((current) => ({ ...current, [row.id]: answerDraftFrom(result.ok ? result.data : null, row.title) }));
  }

  function writeAnswer(row: QuestionRowView) {
    setError(null);
    setNotice(null);
    setAnswering(row);
    if (!(row.id in answers)) void draftAnswer(row);
  }

  function rowActions(row: ToFixRowView) {
    if (row.kind === "overdue") {
      return (
        <Button
          aria-label={`Still correct: ${row.title}`}
          disabled={busy !== null}
          onClick={() => void stillCorrect(row)}
          size={32}
        >
          Still correct
        </Button>
      );
    }
    return (
      <>
        <Button
          aria-label={`Write the answer: ${row.title}`}
          disabled={busy !== null}
          onClick={() => writeAnswer(row)}
          size={32}
        >
          Write the answer
        </Button>
        <DropdownMenu modal={false}>
          <DropdownMenuTrigger asChild disabled={busy !== null}>
            <IconButton aria-label={`More for: ${row.title}`}>
              <EllipsisIcon className="size-4" />
            </IconButton>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end">
            <DropdownMenuItem asChild>
              <Link href={uploadHref(row.title)}>Add document</Link>
            </DropdownMenuItem>
            {row.requestIds.length > 0 ? (
              <DropdownMenuItem
                onSelect={() => {
                  setError(null);
                  setResolving(row);
                }}
              >
                Resolve request
              </DropdownMenuItem>
            ) : (
              <DropdownMenuItem onSelect={() => void close(row, "dismissed", "Dismissed. It comes back if someone asks again.")}>
                Dismiss
              </DropdownMenuItem>
            )}
          </DropdownMenuContent>
        </DropdownMenu>
      </>
    );
  }

  const openDocument = (id: string, title: string) => setOpenDoc({ id, title });
  return (
    <>
      {openDoc ? (
        <DocumentPanel documentId={openDoc.id} key={openDoc.id} onClose={() => setOpenDoc(null)} title={openDoc.title} />
      ) : null}
      <div className="flex flex-col gap-4">
        {error && !resolving && !answering ? <InlineAlert>{error}</InlineAlert> : null}
        {notice ? (
          <p className="m-0 text-sm leading-5 text-foreground-3 outline-none" ref={noticeRef} role="status" tabIndex={-1}>
            {notice}
          </p>
        ) : null}
        {rows.length > 0 ? (
          <ToFixList
            actions={view.canAct ? rowActions : undefined}
            label="To fix"
            onOpenDocument={openDocument}
            rows={rows}
          />
        ) : (
          <EmptyState
            description="Questions with no answer, answers people marked wrong and documents past their Review by date show up here."
            icon={<CheckIcon className="size-5" />}
            title="Nothing to fix"
          />
        )}
        {view.waiting.length > 0 ? (
          <section aria-label="Waiting in the draft" className="flex flex-col pt-6">
            <SectionHeader
              right={<SectionLink href="/admin/sources">Open sources</SectionLink>}
              title="Waiting in the draft"
            />
            <ToFixList label="Waiting in the draft" onOpenDocument={openDocument} rows={view.waiting} />
          </section>
        ) : null}
      </div>
      {answering ? (
        <AnswerDialog
          busy={busy !== null}
          draft={answers[answering.id] ?? null}
          error={error}
          onChange={(draft) => setAnswers((current) => ({ ...current, [answering.id]: draft }))}
          onClose={() => {
            setError(null);
            setAnswering(null);
          }}
          onRetry={() => void draftAnswer(answering)}
          onSave={(answer) =>
            void act(
              answering,
              () => actions.addAnswer({ ...answer, question: answering.title }),
              () => `${answer.title} is in the draft. People can read it once you promote it.`,
            )
          }
          question={answering.title}
        />
      ) : null}
      {resolving ? (
        <ResolveRequestDialog
          busy={busy !== null}
          draftOpen={view.draftOpen}
          error={error}
          item={resolving}
          onClose={() => {
            setError(null);
            setResolving(null);
          }}
          onResolve={(outcome) => void close(resolving, outcome, resolvedNotice(outcome, resolving.requestIds.length))}
        />
      ) : null}
    </>
  );
}

function resolvedNotice(outcome: RequestOutcome, people: number): string {
  return `${REQUEST_STATUS_LABEL[outcome]}. ${people === 1 ? "The person who sent a request sees" : `The ${people} people who sent a request see`} it in Library.`;
}
