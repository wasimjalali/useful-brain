"use client";

import dynamic from "next/dynamic";

import {
  AnswerActions,
  AnswerText,
  ErrorAlert,
  NoEvidence,
  RestrictedNote,
  SourcesRow,
} from "./answer";
import { approvalCardView } from "./approval-card-view";
import { liveParagraphViews, paragraphDisplayViews, sourceRefs } from "./answer-view";
import type { LiveParagraph } from "./live-turn";
import { readersPhrase } from "./reader-view";
import type { ChatTurnState } from "./turn-model";
import { Message, MessageContent } from "@/components/ui/message";
import type { FeedbackReason, FeedbackValue } from "@/lib/contracts/chat-view";

// Few answers propose a ticket, so the card isn't in the first load: it comes with a page that shows one, or once the
// chat is idle (late-parts.tsx). The server still draws it.
const ApprovalCard = dynamic(() => import("./answer/approval-card").then((mod) => mod.ApprovalCard));

export type AssistantTurnProps = {
  turn: ChatTurnState;
  /** Documents the asker can read, for "Searched N documents". */
  documentsSearched: number;
  now: number;
  approvalBusy: boolean;
  /** Short failure text for the last action on this turn (feedback, request, approval). */
  actionError: string | null;
  /** False for turns Brain never stored (view as): no feedback or request. */
  stored: boolean;
  /** The answer just arrived while the person watched: show it in a few quick steps. */
  reveal?: boolean;
  onRetry: () => void;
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
  reveal = false,
  onRetry,
  retryDisabled,
  onCopy,
  onFeedback,
  onRequestDocument,
  onEditQuestion,
  onSearchDocuments,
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
          message={turn.error}
          onRetry={onRetry}
          onSignIn={onSignIn}
          retryDisabled={retryDisabled}
          retryable={turn.errorRetryable !== false}
          signedOut={turn.errorCode === "AUTH_REQUIRED"}
          unavailable={turn.errorCode === "PROVIDER_TEMPORARY"}
        />
      </>
    );
  }

  if (answer.structuredAnswer.answerType === "insufficient_evidence") {
    const diagnostic = turn.adminDiagnostic?.[0];
    return (
      <>
        <NoEvidence
          documentsSearched={documentsSearched}
          latencyMs={turn.latencyMs ?? undefined}
          onEdit={onEditQuestion}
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
  const card = turn.approval ? approvalCardView(turn.approval, now) : null;
  return (
    <>
      <AnswerText alreadyShown={turn.shownEarly?.length} paragraphs={paragraphDisplayViews(answer)} reveal={reveal} />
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
