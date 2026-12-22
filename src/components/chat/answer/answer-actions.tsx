"use client";

import { useEffect, useState, type ReactNode } from "react";

import { MessageAction, MessageActions } from "@/components/ai-elements/message";
import { CheckIcon, CopyIcon, RotateCcwIcon, ThumbsDownIcon, ThumbsUpIcon } from "@/components/icons";
import { Toggle } from "@/components/ui/toggle";
import { TraceCollapsible, TraceCollapsibleTrigger } from "@/components/ui/trace";
import { FEEDBACK_REASONS, type ChatStepsView } from "@/lib/contracts/chat";
import type { FeedbackReason, FeedbackValue } from "@/lib/contracts/chat-view";
import { FEEDBACK_REASON_LABEL } from "@/lib/labels";
import { cn } from "@/lib/utils";
import { iconButtonClass } from "@/ui/button";
import { FilterChip } from "@/ui/filter-chip";
import { Tip } from "@/ui/tip";

import { formatSeconds } from "./format";
import { StepsList, stepsSummary } from "./steps-line";

/** How long Copy shows its check after the answer reached the clipboard. */
export const COPIED_MS = 1500;

function Action({ label, onClick, disabled, children }: {
  label: string;
  onClick: () => void;
  disabled?: boolean;
  children: ReactNode;
}) {
  return (
    <Tip text={label}>
      <MessageAction className={iconButtonClass} disabled={disabled} label={label} onClick={onClick} size="icon">
        {children}
      </MessageAction>
    </Tip>
  );
}

/** Copy, whose glyph turns into a check for a moment, only once the answer really is on the clipboard. */
function CopyAction({ onCopy }: { onCopy: () => Promise<boolean> }) {
  // How many copies have worked; each one starts the check's time again.
  const [copies, setCopies] = useState(0);
  const [shown, setShown] = useState(false);
  useEffect(() => {
    if (copies === 0) return;
    const timer = window.setTimeout(() => setShown(false), COPIED_MS);
    return () => window.clearTimeout(timer);
  }, [copies]);
  async function copy() {
    if (!(await onCopy())) {
      setShown(false);
      return;
    }
    setCopies((count) => count + 1);
    setShown(true);
  }
  return (
    <>
      <Action label="Copy" onClick={() => void copy()}>
        {shown ? (
          <CheckIcon className="size-4 animate-in text-foreground duration-150 zoom-in-75 fade-in" />
        ) : (
          <CopyIcon className="size-4" />
        )}
      </Action>
      <span aria-live="polite" className="sr-only">
        {shown ? "Answer copied" : ""}
      </span>
    </>
  );
}

/** A feedback vote: a toggle with the icon button's look, pressed while it's the person's vote. */
function Vote({ label, pressed, onPressedChange, children }: {
  label: string;
  pressed: boolean;
  onPressedChange: (pressed: boolean) => void;
  children: ReactNode;
}) {
  return (
    // The hint writes its own data-state over the toggle's, so the pressed look comes from aria-pressed.
    <Tip text={label}>
      <Toggle asChild className={cn(iconButtonClass, "size-8 px-0")} onPressedChange={onPressedChange} pressed={pressed}>
        <MessageAction className={iconButtonClass} label={label} size="icon">
          {children}
        </MessageAction>
      </Toggle>
    </Tip>
  );
}

/**
 * Why the answer was bad: one optional pick, cleared by pressing it again. They end the actions row, so nothing under
 * the answer moves while the row has room.
 */
function Reasons({ reason, onPick }: { reason: FeedbackReason | null; onPick: (reason: FeedbackReason | null) => void }) {
  return (
    <div aria-label="What was wrong? Optional" className="ml-1 flex animate-in flex-wrap gap-1 duration-150 fade-in" role="group">
      {FEEDBACK_REASONS.map((option) => (
        <FilterChip key={option} onClick={() => onPick(option === reason ? null : option)} pressed={option === reason}>
          {FEEDBACK_REASON_LABEL[option]}
        </FilterChip>
      ))}
    </div>
  );
}

/**
 * An answer's one row of actions, then how long it took. When the run stored its steps, that line is the button that
 * opens them under the row; without a time it reads as the steps' summary.
 */
export function AnswerActions({
  feedback,
  feedbackReason = null,
  latencyMs,
  steps,
  onCopy,
  onRetry,
  retryDisabled = false,
  onFeedback,
}: {
  feedback: FeedbackValue | null;
  feedbackReason?: FeedbackReason | null;
  latencyMs?: number;
  steps?: ChatStepsView;
  /** Resolves to whether the answer reached the clipboard. */
  onCopy: () => Promise<boolean>;
  onRetry: () => void;
  retryDisabled?: boolean;
  /** Called with the whole new vote: a null value clears it, and only a down vote carries a reason. */
  onFeedback?: (value: FeedbackValue | null, reason: FeedbackReason | null) => void;
}) {
  // Said to a screen reader after a vote made here, not for one that was already stored.
  const [votedDown, setVotedDown] = useState(false);
  const summary = steps ? stepsSummary(steps) : null;
  const took = latencyMs === undefined ? summary : `Answered in ${formatSeconds(latencyMs)}`;
  return (
    <TraceCollapsible>
      {/* The buttons are 32px boxes around 16px glyphs: pulled left so the first glyph lines up with the text. */}
      <MessageActions className="-ml-2 flex-wrap">
        <CopyAction onCopy={onCopy} />
        <Action disabled={retryDisabled} label="Retry" onClick={onRetry}>
          <RotateCcwIcon className="size-4" />
        </Action>
        {onFeedback ? (
          <>
            <Vote label="Good answer" onPressedChange={(on) => onFeedback(on ? "up" : null, null)} pressed={feedback === "up"}>
              <ThumbsUpIcon className="size-4" />
            </Vote>
            <Vote label="Bad answer" onPressedChange={(on) => {
              setVotedDown(on);
              onFeedback(on ? "down" : null, null);
            }} pressed={feedback === "down"}>
              <ThumbsDownIcon className="size-4" />
            </Vote>
          </>
        ) : null}
        {steps && summary ? (
          <TraceCollapsibleTrigger className="ml-1 h-8 px-1.5 text-xs leading-4 text-muted-foreground">
            <span className="min-w-0 truncate">{took}</span>
          </TraceCollapsibleTrigger>
        ) : took ? (
          <span className="ml-1 px-1.5 text-xs leading-4 text-muted-foreground">{took}</span>
        ) : null}
        {onFeedback && feedback === "down" ? (
          <Reasons onPick={(reason) => onFeedback("down", reason)} reason={feedbackReason} />
        ) : null}
        {onFeedback ? (
          <span aria-live="polite" className="sr-only">
            {votedDown && feedback === "down" ? "You can say what was wrong" : ""}
          </span>
        ) : null}
      </MessageActions>
      {steps && summary ? <StepsList steps={steps} /> : null}
    </TraceCollapsible>
  );
}
