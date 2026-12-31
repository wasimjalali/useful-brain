"use client";

import {
  AnswerActions,
  AnswerText,
  ErrorAlert,
  FileWords,
  RestrictedNote,
  SideLabel,
  SourceChanged,
  SourcesRow,
} from "./answer";
import { ApprovalCard } from "./answer/late-approval-card";
import { NoEvidence } from "./answer/late-no-evidence";
import { groupSources } from "./answer/sources-row";
import { approvalCardView } from "./approval-card-view";
import { liveParagraphViews, paragraphDisplayViews, sourceRefs } from "./answer-view";
import { RecordAnswerText } from "./record-answer-text";
import type { LiveParagraph } from "./live-turn";
import { readersPhrase } from "./reader-view";
import { isNewQuestion, type ChatTurnState } from "./turn-model";
import { SquarePenIcon } from "@/components/icons";
import { Message, MessageContent } from "@/components/ui/message";
import { onlyMissing, type ClosestDocument } from "@/lib/contracts/chat";
import type { FeedbackReason, FeedbackValue } from "@/lib/contracts/chat-view";
import { Button } from "@/ui/button";

export type AssistantTurnProps = {
  turn: ChatTurnState;
  /** Documents the asker can read, for "Searched N documents". Null for a question about one document. */
  documentsSearched: number | null;
  now: number;
  approvalBusy: boolean;
  /** Short failure text for the last action on this turn (feedback, request, approval). */
  actionError: string | null;
  /** False for turns Brain never stored (view as): no feedback or request. */
  stored: boolean;
  /** View as: what changed since a stored answer was judged with the admin's own rights, so it isn't said. */
  viewingAs?: boolean;
  /** The answer just arrived while the person watched: show it in a few quick steps. */
  reveal?: boolean;
  onRetry: () => void;
  /** Asks this turn's question again without its document. */
  onAskEveryDocument: () => void;
  /** Picks this turn's file again and asks once more. Left out while files in chats are off. */
  onAddFile?: () => void;
  /** Asks once more with the file the chat has now. */
  onAskWithFile?: () => void;
  onAskWithoutFile?: () => void;
  /** The file picked for it is being read. */
  waitsForFile?: boolean;
  /** Another question is running: Brain takes one at a time. */
  retryDisabled: boolean;
  /** Resolves to whether the answer reached the clipboard. */
  onCopy: () => Promise<boolean>;
  onFeedback: (value: FeedbackValue | null, reason: FeedbackReason | null) => void;
  onRequestDocument: () => void;
  /** Puts this turn's question back in the field. */
  onEditQuestion: () => void;
  /** Looks for this turn's question in Search; left out in View as. */
  onSearchDocuments?: () => void;
  /** Opens one of a refusal's closest documents at its section. */
  onOpenClosest: (document: ClosestDocument) => void;
  onApprove: () => void;
  onDeny: () => void;
  onOpenTicket: (ticketId: string) => void;
  onSignIn: () => void;
  /** The Evidence button after the sources: how many passages the search read, and whether its panel is open. */
  evidence?: { count: number; open: boolean; onToggle: () => void };
  className?: string;
};

/**
 * The first paragraphs of an answer still being written, where the finished answer will stand. Silent to a screen
 * reader: the finished answer takes this place and is read out once, whole.
 */
export function LiveAnswer({ paragraphs }: { paragraphs: LiveParagraph[] }) {
  return (
    <Message aria-live="off">
      <MessageContent className="gap-4">
        <AnswerText live paragraphs={liveParagraphViews(paragraphs)} reveal />
      </MessageContent>
    </Message>
  );
}

/** The assistant side of one turn, as its message. The working state is the status line in the workspace. */
export function AssistantTurn({ className, ...props }: AssistantTurnProps) {
  const failed = !props.turn.answer;
  const refused = props.turn.answer?.structuredAnswer.answerType === "insufficient_evidence";
  return (
    <Message className={className}>
      <MessageContent className={failed || refused ? "gap-3" : "gap-4"}>
        <AssistantBody {...props} />
      </MessageContent>
    </Message>
  );
}

function AssistantBody({
  turn,
  documentsSearched,
  now,
  approvalBusy,
  actionError,
  stored,
  viewingAs = false,
  reveal = false,
  onRetry,
  onAskEveryDocument,
  onAddFile,
  onAskWithFile,
  onAskWithoutFile,
  waitsForFile,
  retryDisabled,
  onCopy,
  onFeedback,
  onRequestDocument,
  onEditQuestion,
  onSearchDocuments,
  onOpenClosest,
  onApprove,
  onDeny,
  onOpenTicket,
  onSignIn,
  evidence,
}: Omit<AssistantTurnProps, "className">) {
  const answer = turn.answer;
  if (!answer) {
    return (
      <>
        {/* Checked paragraphs the person has read stay, above the line that says the answer didn't finish. */}
        {turn.shownEarly?.length ? <AnswerText live paragraphs={liveParagraphViews(turn.shownEarly)} /> : null}
        <ErrorAlert
          code={turn.errorCode}
          limit={turn.limit && { ...turn.limit, now, putBack: !viewingAs && isNewQuestion(turn) }}
          message={turn.error}
          onAddFile={onAddFile}
          onAskWithFile={onAskWithFile}
          onAskWithoutFile={onAskWithoutFile}
          onAskEveryDocument={turn.scopeDocumentId || turn.scopeHidden ? onAskEveryDocument : undefined}
          onRetry={onRetry}
          onSignIn={onSignIn}
          retryDisabled={retryDisabled}
          retryable={turn.errorRetryable !== false}
          stopped={turn.cancelled}
          waitsForFile={waitsForFile}
        />
      </>
    );
  }

  if (answer.structuredAnswer.answerType === "insufficient_evidence") {
    const diagnostic = turn.adminDiagnostic?.[0];
    return (
      <>
        {turn.file?.state === "deleted" ? <FileWords file={turn.file} /> : null}
        <NoEvidence
          alsoInFile={turn.file?.state === "nothing"}
          closest={turn.closestDocuments}
          documentTitle={turn.scopeTitle}
          documentsSearched={documentsSearched}
          latencyMs={turn.latencyMs ?? undefined}
          onEdit={onEditQuestion}
          onOpenClosest={onOpenClosest}
          onRequest={stored ? onRequestDocument : undefined}
          onSearch={onSearchDocuments}
          outcome={turn.requestOutcome}
          requested={turn.documentRequested ?? false}
        />
        {diagnostic ? (
          <RestrictedNote readers={readersPhrase(diagnostic.readers)} title={diagnostic.title} />
        ) : null}
        {actionError ? <ActionError message={actionError} /> : null}
      </>
    );
  }

  const sources = sourceRefs(answer);
  // An answer the person just watched arrive is never called old.
  const changed =
    reveal || viewingAs ? [] : groupSources(sources).filter(({ key }) => turn.changedDocumentIds?.includes(key));
  const card = turn.approval ? approvalCardView(turn.approval, now) : null;
  // Only the file had something, and one document was searched beside it.
  const oneHadNothing = (turn.scopeDocumentId || turn.scopeHidden) && onlyMissing(answer.structuredAnswer.paragraphs);
  return (
    <>
      {turn.file ? (
        <>
          <FileWords file={turn.file} />
          <SideLabel>Company documents</SideLabel>
        </>
      ) : null}
      <RecordAnswerText
        alreadyShown={turn.shownEarly?.length}
        answer={answer}
        paragraphs={paragraphDisplayViews(answer)}
        reveal={reveal}
      />
      {card ? (
        <ApprovalCard
          approval={card}
          busy={approvalBusy}
          onApprove={onApprove}
          onDeny={onDeny}
          onOpenTicket={card.status === "done" ? () => onOpenTicket(card.ticketId) : undefined}
        />
      ) : null}
      <div className="flex flex-col gap-2">
        {sources.length > 0 ? (
          <div className={reveal ? "settle-sources" : undefined}>
            <SourcesRow evidence={evidence} sources={sources} />
          </div>
        ) : null}
        {/* As the refusal does (no-evidence.tsx): Edit question brings the document back as a chip that can be dropped. */}
        {oneHadNothing ? (
          <div className={reveal ? "settle-sources flex flex-col items-start gap-3" : "flex flex-col items-start gap-3"}>
            <span className="font-mono text-[11px] wrap-anywhere text-muted-foreground" data-searched="">
              Searched {turn.scopeTitle ?? "this document"}
            </span>
            <Button icon={<SquarePenIcon className="size-4" />} onClick={onEditQuestion} size={32} touch variant="secondary">
              Edit question
            </Button>
          </div>
        ) : null}
        {changed.length > 0 ? (
          <SourceChanged disabled={retryDisabled} documents={changed.map(({ document }) => document)} onAskAgain={onRetry} />
        ) : null}
        <div className={reveal ? "settle-actions" : undefined}>
          <AnswerActions
            feedback={turn.feedback ?? null}
            feedbackReason={turn.feedbackReason ?? null}
            latencyMs={turn.latencyMs ?? undefined}
            onCopy={onCopy}
            onFeedback={stored ? onFeedback : undefined}
            onRetry={onRetry}
            retryDisabled={retryDisabled}
            steps={turn.steps ?? undefined}
          />
        </div>
      </div>
      {actionError ? <ActionError message={actionError} /> : null}
    </>
  );
}

function ActionError({ message }: { message: string }) {
  return (
    <p className="m-0 text-xs leading-4 text-destructive" role="alert">
      {message}
    </p>
  );
}
