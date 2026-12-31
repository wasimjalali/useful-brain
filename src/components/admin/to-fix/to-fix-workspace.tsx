"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";

import { ProblemAlert } from "@/components/auth/problem-alert";
import { problemText } from "@/components/auth/sign-in-again";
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
  FixTarget,
  NotAConflictResponse,
} from "@/lib/contracts/to-fix";
import type { ConflictRowView, OverdueRowView, QuestionRowView, ToFixRowView, ToFixView } from "@/lib/contracts/to-fix-view";
import { REQUEST_STATUS_LABEL } from "@/lib/labels";
import { effectiveLabel } from "@/lib/library/mappers";
import { rejectedAction, type ActionResult } from "@/lib/rag/app-errors";
import { Button, IconButton } from "@/ui/button";
import { EmptyState } from "@/ui/empty-state";
import { SectionHeader, SectionLink } from "@/ui/section-header";

import { AnswerDialog, answerDraftFrom, type AnswerDraft } from "./answer-dialog";
import { ConflictDialog } from "./conflict-dialog";
import { FixedDialog, type FixedActions } from "./fixed-dialog";
import { limitOf } from "./fix-dialog";
import { FixWindow, inDraft, type FixActions, type KeptFix } from "./fix-window";
import { ResolveRequestDialog } from "./resolve-request-dialog";
import { ToFixList } from "./to-fix-list";

export type ToFixActions = FixActions & FixedActions & {
  closeQuestion: (input: CloseQuestionBody) => Promise<ActionResult<CloseQuestionResponse>>;
  stillCorrect: (documentId: string) => Promise<ActionResult<DocumentChangeResponse>>;
  draftAnswer: (input: DraftAnswerBody) => Promise<ActionResult<DraftAnswerResponse>>;
  addAnswer: (input: AddAnswerBody) => Promise<ActionResult<FixAddedResponse>>;
  notAConflict: (id: string) => Promise<ActionResult<NotAConflictResponse>>;
};

type OpenWindow =
  | { window: "answer" | "fixed" | "resolve"; row: QuestionRowView }
  | { window: "compare"; row: ConflictRowView }
  | { window: "fix"; row: QuestionRowView | ConflictRowView; target: FixTarget; title: string };

/** Everything wrong with the knowledge that this admin may know about, and the one next step for each. */
export function ToFixWorkspace({ view, actions }: { view: ToFixView; actions: ToFixActions }) {
  const router = useRouter();
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [open, setOpen] = useState<OpenWindow | null>(null);
  // Kept by row while the page is open, so closing the window by accident loses no writing. Null: being drafted.
  const [answers, setAnswers] = useState<Record<string, AnswerDraft | null>>({});
  const [fixes, setFixes] = useState<Record<string, KeptFix>>({});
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

  /** False when it was refused. */
  async function act<T>(row: ToFixRowView, work: () => Promise<ActionResult<T>>, say: (data: T) => string): Promise<boolean> {
    setBusy(row.id);
    setError(null);
    setNotice(null);
    const result = await work().catch((cause: unknown) => rejectedAction("to_fix", cause));
    setBusy(null);
    if (!result.ok) {
      setError(problemText(result.error));
      return false;
    }
    settled(row, say(result.data));
    return true;
  }

  function settled(row: ToFixRowView, done: string) {
    setOpen(null);
    setHandled((current) => new Set([...current, row.id]));
    setNotice(done);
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

  function openWindow(window: keyof typeof STEP | "resolve", row: QuestionRowView) {
    setError(null);
    setNotice(null);
    if (window === "fix") {
      if (row.document) {
        const { id: documentId, title } = row.document;
        setOpen({ window, row, target: { documentId, question: row.title, conflictId: null }, title });
      }
      return;
    }
    setOpen({ window, row });
    if (window === "answer" && (!(row.id in answers) || answers[row.id]?.overLimit)) void draftAnswer(row);
  }

  function rowActions(row: ToFixRowView) {
    if (row.kind === "overdue") {
      if (!row.canConfirm) return null;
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
    if (row.kind === "conflict") {
      return (
        <Button
          aria-label={`Compare: ${row.title}`}
          disabled={busy !== null}
          onClick={() => {
            setError(null);
            setNotice(null);
            setOpen({ window: "compare", row });
          }}
          size={32}
        >
          Compare
        </Button>
      );
    }
    return (
      <>
        <Button
          aria-label={`${step(row)}: ${row.title}`}
          disabled={busy !== null}
          onClick={() => {
            const { step } = row;
            if (step === "answered") {
              void close(row, "answered", resolvedNotice("answered", row.requestIds.length));
            } else {
              openWindow(step, row);
            }
          }}
          size={32}
        >
          {step(row)}
        </Button>
        <DropdownMenu modal={false}>
          <DropdownMenuTrigger asChild disabled={busy !== null}>
            <IconButton aria-label={`More for: ${row.title}`}>
              <EllipsisIcon className="size-4" />
            </IconButton>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end">
            {row.step !== "answer" ? (
              <DropdownMenuItem onSelect={() => openWindow("answer", row)}>{STEP.answer}</DropdownMenuItem>
            ) : row.document ? (
              <DropdownMenuItem onSelect={() => openWindow("fix", row)}>{STEP.fix}</DropdownMenuItem>
            ) : null}
            <DropdownMenuItem asChild>
              <Link href={uploadHref(row.title)}>Add document</Link>
            </DropdownMenuItem>
            {row.step !== "fixed" ? (
              <DropdownMenuItem onSelect={() => openWindow("fixed", row)}>{STEP.fixed}</DropdownMenuItem>
            ) : null}
            {row.requestIds.length > 0 ? (
              <DropdownMenuItem onSelect={() => openWindow("resolve", row)}>Resolve request</DropdownMenuItem>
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
  const closeWindow = () => {
    setError(null);
    setOpen(null);
  };
  return (
    <>
      {openDoc ? (
        <DocumentPanel documentId={openDoc.id} key={openDoc.id} onClose={() => setOpenDoc(null)} title={openDoc.title} />
      ) : null}
      <div className="flex flex-col gap-4">
        {error && !open ? <ProblemAlert>{error}</ProblemAlert> : null}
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
            description="Questions with no answer, answers people marked wrong, documents past their Review by date and documents that disagree show up here."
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
      {open?.window === "answer" ? (
        <AnswerDialog
          busy={busy !== null}
          draft={answers[open.row.id] ?? null}
          error={error}
          onChange={(draft) => setAnswers((current) => ({ ...current, [open.row.id]: draft }))}
          onClose={closeWindow}
          onRetry={() => void draftAnswer(open.row)}
          onSave={(answer) =>
            void act(
              open.row,
              () => actions.addAnswer({ ...answer, question: open.row.title }),
              () => inDraft(answer.title),
            )
          }
          question={open.row.title}
        />
      ) : null}
      {open?.window === "compare" ? (
        <ConflictDialog
          busy={busy !== null}
          conflict={open.row.conflict}
          error={error}
          onClose={closeWindow}
          onFix={({ id, title }) => {
            setError(null);
            setOpen({ window: "fix", row: open.row, target: { documentId: id, question: null, conflictId: open.row.id }, title });
          }}
          onNotAConflict={() =>
            void act(open.row, () => actions.notAConflict(open.row.id), () => "Put aside. It comes back if either passage changes.")
          }
        />
      ) : null}
      {open?.window === "fix" ? (
        <FixWindow
          actions={actions}
          kept={fixes[fixKey(open)]}
          onClose={closeWindow}
          onDone={(done) => settled(open.row, done)}
          onKeep={(fix) => setFixes((current) => ({ ...current, [fixKey(open)]: fix }))}
          // The first one stands: a second, asked for by closing and opening the window, must not replace edited words.
          onSuggested={(fix) =>
            setFixes((current) => {
              const first = current[fixKey(open)];
              return first && !limitOf(first.draft) ? current : { ...current, [fixKey(open)]: fix };
            })
          }
          problem={open.row.title}
          target={open.target}
          title={open.title}
        />
      ) : null}
      {open?.window === "fixed" ? (
        <FixedDialog
          busy={busy !== null}
          error={error}
          load={actions.recentChanges}
          onClose={closeWindow}
          onSave={({ fileId, title }) =>
            act(
              open.row,
              () => actions.markFixed({ question: open.row.title, fileId }),
              ({ live }) =>
                live
                  ? `Marked as fixed. Whoever asked and can read ${title} is told in their Library.`
                  : `Marked as fixed. Whoever asked and can read ${title} is told once the draft is live.`,
            )
          }
          row={open.row}
        />
      ) : null}
      {open?.window === "resolve" ? (
        <ResolveRequestDialog
          busy={busy !== null}
          draftOpen={view.draftOpen}
          error={error}
          item={open.row}
          onClose={closeWindow}
          onResolve={(outcome) => void close(open.row, outcome, resolvedNotice(outcome, open.row.requestIds.length))}
        />
      ) : null}
    </>
  );
}

const fixKey = ({ row, target }: Extract<OpenWindow, { window: "fix" }>) => `${row.id}/${target.documentId}`;

const STEP = { answer: "Write the answer", fix: "Suggest a fix", fixed: "Mark as fixed" } as const;

const step = (row: QuestionRowView) => (row.step === "answered" ? "Mark answered" : STEP[row.step]);

function resolvedNotice(outcome: RequestOutcome, people: number): string {
  return `${REQUEST_STATUS_LABEL[outcome]}. ${people === 1 ? "The person who sent a request sees" : `The ${people} people who sent a request see`} it in Library.`;
}
