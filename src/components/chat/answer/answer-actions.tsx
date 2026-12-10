import type { ReactNode } from "react";

import { MessageAction, MessageActions } from "@/components/ai-elements/message";
import { CopyIcon, RotateCcwIcon, ThumbsDownIcon, ThumbsUpIcon } from "@/components/icons";
import { Toggle } from "@/components/ui/toggle";
import type { FeedbackValue } from "@/lib/contracts/chat-view";
import { cn } from "@/lib/utils";
import { iconButtonClass } from "@/ui/button";

import { formatSeconds, plural } from "./format";

function Action({ label, onClick, children }: { label: string; onClick: () => void; children: ReactNode }) {
  return (
    <MessageAction className={iconButtonClass} label={label} onClick={onClick} size="icon">
      {children}
    </MessageAction>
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
    <Toggle
      asChild
      className={cn(iconButtonClass, "size-8 px-0 data-[state=on]:bg-fill data-[state=on]:shadow-none")}
      onPressedChange={onPressedChange}
      pressed={pressed}
    >
      <MessageAction className={iconButtonClass} label={label} size="icon">
        {children}
      </MessageAction>
    </Toggle>
  );
}

export function AnswerActions({
  feedback,
  passages,
  latencyMs,
  onCopy,
  onRetry,
  onFeedback,
}: {
  feedback: FeedbackValue | null;
  passages?: number;
  latencyMs?: number;
  onCopy: () => void;
  onRetry: () => void;
  /** Called with the new value, or null when the current one is toggled off. */
  onFeedback?: (value: FeedbackValue | null) => void;
}) {
  const meta = [
    passages === undefined ? null : plural(passages, "passage", "passages"),
    latencyMs === undefined ? null : formatSeconds(latencyMs),
  ]
    .filter(Boolean)
    .join(" · ");
  return (
    <MessageActions>
      <Action label="Copy" onClick={onCopy}>
        <CopyIcon className="size-4" />
      </Action>
      <Action label="Retry" onClick={onRetry}>
        <RotateCcwIcon className="size-4" />
      </Action>
      {onFeedback ? (
        <>
          <Vote label="Good" onPressedChange={(on) => onFeedback(on ? "up" : null)} pressed={feedback === "up"}>
            <ThumbsUpIcon className="size-4" />
          </Vote>
          <Vote label="Bad" onPressedChange={(on) => onFeedback(on ? "down" : null)} pressed={feedback === "down"}>
            <ThumbsDownIcon className="size-4" />
          </Vote>
        </>
      ) : null}
      {meta ? <span className="ml-2 font-mono text-[11px] text-muted-foreground">{meta}</span> : null}
    </MessageActions>
  );
}
