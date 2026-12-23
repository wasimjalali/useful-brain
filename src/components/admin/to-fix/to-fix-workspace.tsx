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
  AddFixBody,
  CloseQuestionBody,
  CloseQuestionResponse,
  DraftAnswerBody,
  DraftAnswerResponse,
  FixAddedResponse,
  ReplacementBody,
  ReplacementResponse,
  SuggestFixBody,
  SuggestFixResponse,
} from "@/lib/contracts/to-fix";
import type { OverdueRowView, QuestionRowView, ToFixRowView, ToFixView } from "@/lib/contracts/to-fix-view";
import { REQUEST_STATUS_LABEL } from "@/lib/labels";
import { effectiveLabel } from "@/lib/library/mappers";
import { actionSuccess, rejectedAction, type ActionResult } from "@/lib/rag/app-errors";
import { Button, IconButton } from "@/ui/button";
import { EmptyState } from "@/ui/empty-state";
import { InlineAlert } from "@/ui/inline-alert";
import { SectionHeader, SectionLink } from "@/ui/section-header";

import { AnswerDialog, answerDraftFrom, type AnswerDraft } from "./answer-dialog";
import { FixDialog, fixDraftFrom, type FixDraft } from "./fix-dialog";
import { ResolveRequestDialog } from "./resolve-request-dialog";
import { ToFixList } from "./to-fix-list";

export type ToFixActions = {
  closeQuestion: (input: CloseQuestionBody) => Promise<ActionResult<CloseQuestionResponse>>;
  stillCorrect: (documentId: string) => Promise<ActionResult<DocumentChangeResponse>>;
  draftAnswer: (input: DraftAnswerBody) => Promise<ActionResult<DraftAnswerResponse>>;
  addAnswer: (input: AddAnswerBody) => Promise<ActionResult<FixAddedResponse>>;
  suggestFix: (input: SuggestFixBody) => Promise<ActionResult<SuggestFixResponse>>;
  addFix: (input: AddFixBody) => Promise<ActionResult<FixAddedResponse>>;
  replaceDocument: (input: ReplacementBody) => Promise<ActionResult<ReplacementResponse>>;
  putFile: (batchId: string, fileId: string, file: File) => Promise<{ ok: true } | { ok: false; message: string }>;
};

/** Everything wrong with the knowledge that this admin may know about, and the one next step for each. */
export function ToFixWorkspace({ view, actions }: { view: ToFixView; actions: ToFixActions }) {
  const router = useRouter();
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [open, setOpen] = useState<{ window: "answer" | "fix" | "resolve"; row: QuestionRowView } | null>(null);
  // Kept by row while the page is open, so closing the window by accident loses no writing. Null: being drafted.
  const [answers, setAnswers] = useState<Record<string, AnswerDraft | null>>({});
  const [fixes, setFixes] = useState<Record<string, FixDraft | "failed" | null>>({});
  // A corrected file that didn't arrive is sent again under the same key, so it takes the place made for it.
  const uploadKeys = useRef(new Map<string, string>());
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
    setOpen(null);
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

  async function suggestFix(row: QuestionRowView, documentId: string) {
    setFixes((current) => ({ ...current, [row.id]: null }));
    const result = await actions
      .suggestFix({ question: row.title, documentId })
      .catch((cause: unknown) => rejectedAction("to_fix_suggest", cause));
    setFixes((current) => ({ ...current, [row.id]: result.ok ? fixDraftFrom(result.data) : "failed" }));
  }

  async function sendCorrectedFile(row: QuestionRowView, documentId: string, file: File): Promise<ActionResult<null>> {
    const name = [documentId, file.name, file.size, file.lastModified].join("/");
    const idempotencyKey = uploadKeys.current.get(name) ?? crypto.randomUUID();
    uploadKeys.current.set(name, idempotencyKey);
    const place = await actions.replaceDocument({
      question: row.title,
      documentId,
      file: { name: file.name, size: file.size },
      idempotencyKey,
    });
    if (!place.ok) return place;
    const sent = await actions.putFile(place.data.batchId, place.data.fileId, file);
    return sent.ok
      ? actionSuccess(null)
      : { ok: false, error: { code: "PROVIDER_TEMPORARY", message: sent.message, retryable: true } };
  }

  function openWindow(window: "answer" | "fix" | "resolve", row: QuestionRowView) {
    setError(null);
    setNotice(null);
    setOpen({ window, row });
    if (window === "answer" && !(row.id in answers)) void draftAnswer(row);
    if (window === "fix" && row.document && !(row.id in fixes)) void suggestFix(row, row.document.id);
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
          aria-label={`${STEP[row.step]}: ${row.title}`}
          disabled={busy !== null}
          onClick={() => openWindow(row.step, row)}
          size={32}
        >
          {STEP[row.step]}
        </Button>
        <DropdownMenu modal={false}>
          <DropdownMenuTrigger asChild disabled={busy !== null}>
            <IconButton aria-label={`More for: ${row.title}`}>
              <EllipsisIcon className="size-4" />
            </IconButton>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end">
            {row.document ? (
              <DropdownMenuItem onSelect={() => openWindow(row.step === "fix" ? "answer" : "fix", row)}>
                {STEP[row.step === "fix" ? "answer" : "fix"]}
              </DropdownMenuItem>
            ) : null}
            <DropdownMenuItem asChild>
              <Link href={uploadHref(row.title)}>Add document</Link>
            </DropdownMenuItem>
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
        {error && !open ? <InlineAlert>{error}</InlineAlert> : null}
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
      {open?.window === "fix" && open.row.document ? (
        <FixDialog
          busy={busy !== null}
          draft={fixes[open.row.id] ?? null}
          error={error}
          onChange={(draft) => setFixes((current) => ({ ...current, [open.row.id]: draft }))}
          onClose={closeWindow}
          onRetry={() => void suggestFix(open.row, open.row.document!.id)}
          onSave={({ suggestion, after, idempotencyKey }) =>
            void act(
              open.row,
              () =>
                actions.addFix({
                  question: open.row.title,
                  documentId: suggestion.document.id,
                  at: suggestion.at,
                  before: suggestion.before,
                  after,
                  idempotencyKey,
                }),
              () => inDraft(suggestion.document.title),
            )
          }
          onUpload={(file) =>
            void act(
              open.row,
              () => sendCorrectedFile(open.row, open.row.document!.id, file),
              () => inDraft(open.row.document!.title),
            )
          }
          question={open.row.title}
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

const STEP = { answer: "Write the answer", fix: "Suggest a fix" } as const;

const inDraft = (title: string) => `${title} is in the draft. People can read it once you promote it.`;

function resolvedNotice(outcome: RequestOutcome, people: number): string {
  return `${REQUEST_STATUS_LABEL[outcome]}. ${people === 1 ? "The person who sent a request sees" : `The ${people} people who sent a request see`} it in Library.`;
}
