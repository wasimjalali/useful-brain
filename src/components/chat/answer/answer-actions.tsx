"use client";

import { useEffect, useEffectEvent, useLayoutEffect, useRef, useState, type ComponentProps, type ComponentType, type ReactNode } from "react";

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
 * Plays a thumb whose swing is being cut short from where it is back to rest. Script, not a CSS transition: Chromium
 * doesn't start one from an animation's value. Does nothing when no swing is showing.
 */
function settleThumb(glyph: SVGSVGElement): Animation | null {
  const style = getComputedStyle(glyph);
  const from = style.transform;
  if (!from || from === "none") return null;
  // The CSS build may write the token as ".16s".
  const token = style.getPropertyValue("--app-dur-color").trim();
  const duration = parseFloat(token) * (token.endsWith("ms") ? 1 : 1000);
  return glyph.animate([{ transform: from }, { transform: "none" }], {
    duration,
    easing: style.getPropertyValue("--ease-out").trim(),
  });
}

/**
 * A feedback vote: a toggle with the icon button's look, its thumb filled while it's the person's vote. A vote made
 * here swings the thumb once, never one that was already stored or came back when a save failed.
 */
function Vote({ label, value, Icon, pressed, onSwung, onPressedChange }: {
  label: string;
  value: FeedbackValue;
  Icon: ComponentType<ComponentProps<"svg"> & { filled?: boolean }>;
  pressed: boolean;
  /** The swing is over: played to its end, or cancelled. */
  onSwung?: () => void;
  onPressedChange: (pressed: boolean) => void;
}) {
  const glyph = useRef<SVGSVGElement>(null);
  const settling = useRef<Animation | null>(null);
  // `data-landed` plays the swing (globals.css) and is on the thumb for that time only, so a page shown again can't
  // replay it. It's written here, not rendered: when the vote goes mid-swing (cleared, switched or its save failed) the
  // swing must still be there for the effect to read, before the page paints.
  useLayoutEffect(() => {
    const thumb = glyph.current;
    if (pressed || !thumb?.dataset.landed) return;
    settling.current = settleThumb(thumb);
    delete thumb.dataset.landed;
  }, [pressed]);
  const swung = useEffectEvent(() => {
    delete glyph.current?.dataset.landed;
    onSwung?.();
  });
  // Cancelled too: the page was hidden mid-swing, or reduced motion turned on. React has no prop for that event.
  useEffect(() => {
    const thumb = glyph.current;
    const over = () => swung();
    thumb?.addEventListener("animationend", over);
    thumb?.addEventListener("animationcancel", over);
    return () => {
      thumb?.removeEventListener("animationend", over);
      thumb?.removeEventListener("animationcancel", over);
    };
  }, []);
  function change(on: boolean) {
    settling.current?.cancel();
    // Nothing plays with reduced motion, so nothing would end it.
    if (on && glyph.current && !prefersReducedMotion()) glyph.current.dataset.landed = value;
    onPressedChange(on);
  }
  return (
    // The hint writes its own data-state over the toggle's, so the pressed look comes from aria-pressed.
    <Tip text={label}>
      <Toggle asChild className={cn(iconButtonClass, "size-8 px-0")} onPressedChange={change} pressed={pressed}>
        <MessageAction className={iconButtonClass} label={label} size="icon">
          <Icon
            className="size-4"
            data-thumb={value}
            filled={pressed}
            ref={glyph}
          />
        </MessageAction>
      </Toggle>
    </Tip>
  );
}

/**
 * Why the answer was bad: one optional pick, cleared by pressing it again. They end the actions row, so nothing under
 * the answer moves while the row has room. The thank-you shows just under the picked chip, out of the flow, so it
 * neither moves anything nor makes the row wrap sooner; chips on two lines leave room for it between them.
 */
function Reasons({ reason, arriving, thanks, onPick }: {
  reason: FeedbackReason | null;
  /** They come with a vote made here, not one that was stored. */
  arriving: boolean;
  thanks: boolean;
  onPick: (reason: FeedbackReason | null) => void;
}) {
  return (
    <div
      aria-label="What was wrong? Optional"
      className="ml-1 flex flex-wrap gap-x-1 gap-y-5"
      data-arriving={arriving ? "" : undefined}
      role="group"
    >
      {FEEDBACK_REASONS.map((option) => {
        const picked = option === reason;
        return (
          <span className="relative inline-flex" key={option}>
            <FilterChip onClick={() => onPick(picked ? null : option)} pressed={picked}>
              {FEEDBACK_REASON_LABEL[option]}
            </FilterChip>
            <span
              aria-hidden="true"
              className={cn(
                "pointer-events-none absolute top-full left-2.5 text-xs leading-4 text-muted-foreground transition-[opacity,translate] duration-(--app-dur-color) ease-out",
                !(thanks && picked) && "-translate-y-1 opacity-0",
              )}
              data-thanks={thanks && picked}
            >
              {THANKS}
            </span>
          </span>
        );
      })}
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
  // A down vote made here asks what was wrong, once: not after a reason was picked, even if it's cleared again.
  const [asking, setAsking] = useState(false);
  // The reason picked here. It's thanked only while it's also the answer's own, not one that was already stored.
  const [reasonHere, setReasonHere] = useState<FeedbackReason | null>(null);
  // The reasons come in with the down thumb's swing, for its time only.
  const [arriving, setArriving] = useState(false);
  const thanks = feedback === "down" && reasonHere !== null && reasonHere === feedbackReason;
  function vote(value: FeedbackValue | null) {
    setAsking(value === "down");
    setArriving(value === "down" && !prefersReducedMotion());
    setReasonHere(null);
    onFeedback?.(value, null);
  }
  const summary = steps ? stepsSummary(steps) : null;
  const took = latencyMs === undefined ? summary : `Answered in ${formatSeconds(latencyMs)}`;
  return (
    <TraceCollapsible className="@container">
      {/* The buttons are 32px boxes around 16px glyphs: pulled left so the first glyph lines up with the text. */}
      <MessageActions className="-ml-2 flex-wrap">
        <CopyAction onCopy={onCopy} />
        <RetryAction disabled={retryDisabled} onRetry={onRetry} />
        {onFeedback ? (
          <>
            <Vote
              Icon={ThumbsUpIcon}
              label="Good answer"
              onPressedChange={(on) => vote(on ? "up" : null)}
              pressed={feedback === "up"}
              value="up"
            />
            <Vote
              Icon={ThumbsDownIcon}
              label="Bad answer"
              onPressedChange={(on) => vote(on ? "down" : null)}
              onSwung={() => setArriving(false)}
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
            arriving={arriving}
            onPick={(reason) => {
              setAsking(false);
              setReasonHere(reason);
              onFeedback("down", reason);
            }}
            reason={feedbackReason}
            thanks={thanks}
          />
        ) : null}
        {onFeedback ? (
          <span aria-live="polite" className="sr-only">
            {thanks ? THANKS : asking && feedback === "down" ? "You can say what was wrong" : ""}
          </span>
        ) : null}
      </MessageActions>
      {steps && summary ? <StepsList belowReasons={onFeedback !== undefined && feedback === "down"} steps={steps} /> : null}
    </TraceCollapsible>
  );
}
