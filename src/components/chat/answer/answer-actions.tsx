"use client";

import { useEffect, useState, type ComponentType, type ReactNode, type SVGProps } from "react";

import { MessageAction, MessageActions } from "@/components/ai-elements/message";
import { CheckIcon, CopyIcon, RotateCcwIcon, ThumbsDownIcon, ThumbsUpIcon } from "@/components/icons";
import { Toggle } from "@/components/ui/toggle";
import { TraceCollapsible, TraceCollapsibleTrigger } from "@/components/ui/trace";
import { FEEDBACK_REASONS, type ChatStepsView } from "@/lib/contracts/chat";
import type { FeedbackReason, FeedbackValue } from "@/lib/contracts/chat-view";
import { FEEDBACK_REASON_LABEL } from "@/lib/labels";
import { cn } from "@/lib/utils";
import { iconButtonClass } from "@/ui/button";
import { FilterChip } from "@/ui/chip";
import { Tip } from "@/ui/tip";

import { prefersReducedMotion } from "../reveal";
import { formatSeconds } from "./format";
import { StepsList, stepsSummary } from "./steps-line";

/** How long Copy shows its check after the answer reached the clipboard. */
export const COPIED_MS = 1500;

/** Said once a reason is picked. */
const THANKS = "Thanks";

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
          <CopyIcon className={cn("size-4", copies > 0 && "animate-in duration-150 fade-in")} />
        )}
      </Action>
      <span aria-live="polite" className="sr-only">
        {shown ? "Answer copied" : ""}
      </span>
    </>
  );
}

/** Retry, whose glyph makes one turn back each time it's pressed. */
function RetryAction({ disabled, onRetry }: { disabled: boolean; onRetry: () => void }) {
  const [turns, setTurns] = useState(0);
  return (
    <Action
      disabled={disabled}
      label="Retry"
      onClick={() => {
        setTurns((count) => count + 1);
        onRetry();
      }}
    >
      <RotateCcwIcon className="ub-turn size-4" style={{ rotate: `${turns * -360}deg` }} />
    </Action>
  );
}

/**
 * A feedback vote: a toggle with the icon button's look, its thumb filled while it's the person's vote. `landed` plays
 * the thumb's motion once: a vote just made here, never one that was already stored or came back when a save failed.
 */
function Vote({ label, value, Icon, pressed, landed, onLanded, onPressedChange }: {
  label: string;
  value: FeedbackValue;
  Icon: ComponentType<SVGProps<SVGSVGElement> & { filled?: boolean }>;
  pressed: boolean;
  landed: boolean;
  /** The motion has played. */
  onLanded: () => void;
  onPressedChange: (pressed: boolean) => void;
}) {
  return (
    // The hint writes its own data-state over the toggle's, so the pressed look comes from aria-pressed.
    <Tip text={label}>
      <Toggle asChild className={cn(iconButtonClass, "size-8 px-0")} onPressedChange={onPressedChange} pressed={pressed}>
        <MessageAction className={iconButtonClass} label={label} size="icon">
          <Icon
            className="size-4"
            data-landed={landed ? value : undefined}
            data-thumb={value}
            filled={pressed}
            onAnimationEnd={onLanded}
          />
        </MessageAction>
      </Toggle>
    </Tip>
  );
}

/**
 * Why the answer was bad: one optional pick, cleared by pressing it again. They end the actions row, so nothing under
 * the answer moves while the row has room. The thank-you shows just under the last chip, out of
 * the flow, so it neither moves anything nor makes the row wrap sooner.
 */
function Reasons({ reason, arriving, thanks, onPick }: {
  reason: FeedbackReason | null;
  /** They come with a vote made here, not one that was stored. */
  arriving: boolean;
  thanks: boolean;
  onPick: (reason: FeedbackReason | null) => void;
}) {
  const chip = (option: FeedbackReason) => (
    <FilterChip key={option} onClick={() => onPick(option === reason ? null : option)} pressed={option === reason}>
      {FEEDBACK_REASON_LABEL[option]}
    </FilterChip>
  );
  return (
    <div
      aria-label="What was wrong? Optional"
      className="ml-1 flex flex-wrap gap-1"
      data-arriving={arriving ? "" : undefined}
      role="group"
    >
      {FEEDBACK_REASONS.slice(0, -1).map(chip)}
      <span className="relative inline-flex">
        {FEEDBACK_REASONS.slice(-1).map(chip)}
        <span
          aria-hidden="true"
          className={cn(
            "pointer-events-none absolute top-full left-2.5 text-xs leading-4 text-muted-foreground transition-[opacity,translate] duration-(--app-dur-color) ease-out",
            !thanks && "-translate-y-1 opacity-0",
          )}
        >
          {THANKS}
        </span>
      </span>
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
  // The last vote and reason chosen here. They only count while they're also the answer's own: a stored vote, or one
  // that came back when a save failed, doesn't move, thank or speak.
  const [votedHere, setVotedHere] = useState<FeedbackValue | null>(null);
  const [reasonHere, setReasonHere] = useState<FeedbackReason | null>(null);
  const spoken = votedHere === "down" && feedback === "down";
  // The vote whose motion is playing, for that long only: a page shown again must not replay it. Never set with
  // reduced motion, where nothing plays and so nothing would end it.
  const [moving, setMoving] = useState<FeedbackValue | null>(null);
  const landed = moving === feedback ? moving : null;
  const onLanded = () => setMoving(null);
  const thanks = feedback === "down" && reasonHere !== null && reasonHere === feedbackReason;
  function vote(value: FeedbackValue | null) {
    setVotedHere(value);
    setMoving(prefersReducedMotion() ? null : value);
    setReasonHere(null);
    onFeedback?.(value, null);
  }
  const summary = steps ? stepsSummary(steps) : null;
  const took = latencyMs === undefined ? summary : `Answered in ${formatSeconds(latencyMs)}`;
  return (
    <TraceCollapsible>
      {/* The buttons are 32px boxes around 16px glyphs: pulled left so the first glyph lines up with the text. */}
      <MessageActions className="-ml-2 flex-wrap">
        <CopyAction onCopy={onCopy} />
        <RetryAction disabled={retryDisabled} onRetry={onRetry} />
        {onFeedback ? (
          <>
            <Vote
              Icon={ThumbsUpIcon}
              label="Good answer"
              landed={landed === "up"}
              onLanded={onLanded}
              onPressedChange={(on) => vote(on ? "up" : null)}
              pressed={feedback === "up"}
              value="up"
            />
            <Vote
              Icon={ThumbsDownIcon}
              label="Bad answer"
              landed={landed === "down"}
              onLanded={onLanded}
              onPressedChange={(on) => vote(on ? "down" : null)}
              pressed={feedback === "down"}
              value="down"
            />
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
          <Reasons
            arriving={landed === "down"}
            onPick={(reason) => {
              setReasonHere(reason);
              onFeedback("down", reason);
            }}
            reason={feedbackReason}
            thanks={thanks}
          />
        ) : null}
        {onFeedback ? (
          <span aria-live="polite" className="sr-only">
            {thanks ? THANKS : spoken ? "You can say what was wrong" : ""}
          </span>
        ) : null}
      </MessageActions>
      {steps && summary ? <StepsList steps={steps} /> : null}
    </TraceCollapsible>
  );
}
