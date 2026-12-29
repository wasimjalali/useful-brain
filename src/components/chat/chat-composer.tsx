"use client";

import { useCallback, useEffect, useLayoutEffect, useRef, useState, type ClipboardEvent, type RefObject } from "react";

import { PromptInput, PromptInputSubmit, PromptInputTextarea } from "@/components/ai-elements/prompt-input";
import { ArrowUpIcon, FileTextIcon, SquareIcon, XIcon } from "@/components/icons";
import { InputGroupAddon } from "@/components/ui/input-group";
import { cn } from "@/lib/utils";

import { QUESTION_MAX_LENGTH, withoutControls } from "./question-text";

const LINE_HEIGHT = 24;
const MAX_HEIGHT = 192;
/** The count shows from here, so the limit doesn't arrive as a surprise. */
const COUNT_FROM = 1800;

type ChatComposerProps = {
  disabled?: boolean;
  /** The field, for a caller that moves focus into it (after a send or a picked suggestion). */
  fieldRef?: RefObject<HTMLTextAreaElement | null>;
  onChange: (value: string) => void;
  onSend: () => void;
  onStop?: () => void;
  pending: boolean;
  placeholder: string;
  /** The one document the next question is about: a chip above the field, with a button that drops it. */
  scope?: { title: string; onDrop: () => void };
  stopping?: boolean;
  value: string;
};

const count = (n: number) => n.toLocaleString("en-US");
const CUT_NOTE = `Your paste was cut to fit ${count(QUESTION_MAX_LENGTH)} characters.`;

/**
 * A 52px pill that grows into a 22px-radius box when the text wraps. AI Elements' prompt input gives the keys and the
 * one button, which is Send (36px circle), and Stop while an answer is running.
 */
export function ChatComposer({
  disabled = false,
  fieldRef,
  onChange,
  onSend,
  onStop,
  pending,
  placeholder,
  scope,
  stopping = false,
  value,
}: ChatComposerProps) {
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const buttonRef = useRef<HTMLButtonElement>(null);
  const [wraps, setWraps] = useState(false);
  const [atMax, setAtMax] = useState(false);
  const [pasteCut, setPasteCut] = useState(false);

  const hasText = value.trim().length > 0;
  const stopMode = pending && onStop !== undefined;
  const canSend = hasText && !disabled && !pending;
  const buttonDisabled = stopMode ? stopping : !canSend;
  const showCount = value.length >= COUNT_FROM;
  const showCutNote = pasteCut && value.length >= QUESTION_MAX_LENGTH;
  // The scope chip sits above the field, so a scoped composer is always the box.
  const expanded = wraps || showCount || scope !== undefined;

  // Read by measure(), which also runs from the resize observer, outside a render.
  const expandedRef = useRef(expanded);
  useLayoutEffect(() => {
    expandedRef.current = expanded;
  }, [expanded]);

  /**
   * Sizes the field to its text, up to 192px, and picks pill or box. The box puts Send below the text instead of
   * beside it, so its field is wider by Send's width. The choice is always made at the pill's width, so switching
   * layout never changes it: the composer can't flip between the two at the wrap point.
   */
  const measure = useCallback(() => {
    const area = textareaRef.current;
    const button = buttonRef.current;
    if (!area || !button) {
      return;
    }
    area.style.height = "0px";
    let pillHeight: number | null = null;
    if (expandedRef.current) {
      area.style.width = `${area.offsetWidth - button.offsetWidth}px`;
      pillHeight = area.scrollHeight;
      area.style.width = "";
    }
    const next = Math.min(Math.max(area.scrollHeight, LINE_HEIGHT), MAX_HEIGHT);
    area.style.height = `${next}px`;
    setWraps((pillHeight ?? area.scrollHeight) > LINE_HEIGHT + 4);
    setAtMax(next >= MAX_HEIGHT);
  }, []);

  useLayoutEffect(() => {
    measure();
  }, [measure, value, expanded]);

  // The field's width changes with the window, the rail, the evidence panel and the pill-to-box switch.
  useEffect(() => {
    const area = textareaRef.current;
    if (!area) {
      return;
    }
    let width = area.offsetWidth;
    const observer = new ResizeObserver(() => {
      if (area.offsetWidth !== width) {
        width = area.offsetWidth;
        measure();
      }
    });
    observer.observe(area);
    return () => observer.disconnect();
  }, [measure]);

  // A focused button that turns disabled (Stop pressed, or the answer ending with the field empty) would drop focus
  // to the page. Move it into the field instead. A layout effect runs before the browser blurs the button.
  useLayoutEffect(() => {
    if (buttonDisabled && document.activeElement === buttonRef.current) {
      textareaRef.current?.focus();
    }
  }, [buttonDisabled]);

  function change(next: string) {
    if (next.length < QUESTION_MAX_LENGTH) {
      setPasteCut(false);
    }
    onChange(next);
  }

  // Control characters become spaces (Brain refuses them), and a paste past the limit is cut and says so. A clean
  // paste that fits is left to the browser, which keeps it undoable.
  function handlePaste(event: ClipboardEvent<HTMLTextAreaElement>) {
    const area = event.currentTarget;
    const pasted = event.clipboardData.getData("text/plain");
    const clean = withoutControls(pasted);
    const room = QUESTION_MAX_LENGTH - (area.value.length - (area.selectionEnd - area.selectionStart));
    const cut = clean.length > room;
    setPasteCut(cut);
    if (!cut && clean === pasted) {
      return;
    }
    event.preventDefault();
    // Don't split a surrogate pair at the cut.
    const end = cut && /[\uD800-\uDBFF]/.test(clean.charAt(room - 1)) ? room - 1 : room;
    area.setRangeText(clean.slice(0, Math.max(end, 0)), area.selectionStart, area.selectionEnd, "end");
    onChange(area.value);
  }

  return (
    <PromptInput
      groupClassName={cn(
        "h-auto border-0 bg-fill-picked text-foreground shadow-[0_0_0_1px_var(--app-edge),var(--elevation-float)] transition-shadow duration-[120ms] focus-within:shadow-[0_0_0_1px_var(--border-strong),var(--elevation-float)] has-disabled:opacity-100 has-[[data-slot=input-group-control]:focus]:shadow-[0_0_0_1px_var(--border-strong),var(--elevation-float)]",
        expanded
          ? "flex-col items-stretch rounded-[22px] pb-2 pl-5 pr-2 pt-3.5"
          : "min-h-[52px] items-center rounded-full pl-5 pr-2",
        // On a phone the stage beside the rail is about 130px: the chip needs the padding for the document's name.
        scope && "max-sm:px-1.5",
      )}
      onSubmit={() => {
        if (canSend) {
          onSend();
        }
      }}
    >
      {scope ? (
        <InputGroupAddon align="block-start" className="cursor-auto p-0 pb-2">
          <span
            aria-label={`Asking about ${scope.title}`}
            className="inline-flex h-[26px] max-w-full min-w-0 items-center gap-1.5 rounded-lg bg-fill pr-1 pl-2.5 text-xs font-normal text-foreground max-sm:h-auto max-sm:gap-1 max-sm:py-1 max-sm:pr-0.5 max-sm:pl-2"
            role="group"
          >
            <FileTextIcon aria-hidden="true" className="size-[13px] shrink-0 text-foreground-3 max-sm:hidden" />
            {/* Wraps on a phone, where one line would cut the name to nothing. The group's label still says what it is. */}
            <span className="min-w-0 wrap-anywhere sm:truncate">
              <span className="max-sm:sr-only">Asking about </span>
              {scope.title}
            </span>
            <button
              aria-label="Ask about every document instead"
              className="ub-press-glyph ub-ring grid size-5 shrink-0 max-sm:size-6 place-items-center rounded-md text-foreground-3 transition-colors duration-(--app-dur-tone) hover:bg-fill-hover hover:text-foreground"
              onClick={scope.onDrop}
              type="button"
            >
              <XIcon aria-hidden="true" className="size-3" />
            </button>
          </span>
        </InputGroupAddon>
      ) : null}
      <label className="sr-only" htmlFor="chat-question">
        Question
      </label>
      <PromptInputTextarea
        className={cn(
          "block min-h-0 w-full min-w-0 resize-none border-0 bg-transparent p-0 text-[15px] leading-6 text-foreground outline-none field-sizing-fixed placeholder:text-muted-foreground focus:outline-none disabled:text-muted-foreground disabled:opacity-100",
          // In the pill the field takes the width beside Send. In the box (a column) a flex-1 basis would override
          // the measured height and hold the field at one line, so it keeps its own height there.
          expanded ? "flex-none" : "flex-1",
          atMax ? "overflow-y-auto" : "overflow-hidden",
        )}
        data-composer="true"
        disabled={disabled}
        id="chat-question"
        maxLength={QUESTION_MAX_LENGTH}
        onChange={(event) => change(event.target.value)}
        onPaste={handlePaste}
        placeholder={placeholder}
        ref={(node) => {
          textareaRef.current = node;
          if (fieldRef) {
            fieldRef.current = node;
          }
        }}
        rows={1}
        value={value}
      />
      <InputGroupAddon
        align={expanded ? "block-end" : "inline-end"}
        className={cn(
          "cursor-auto gap-0 p-0 has-[>button]:mr-0",
          expanded ? "w-full justify-end pt-1.5" : "shrink-0",
        )}
      >
        {showCount ? (
          <span className="mr-auto self-center text-xs leading-4 font-normal text-muted-foreground">
            {showCutNote ? (
              <span aria-hidden="true">{CUT_NOTE}</span>
            ) : (
              `${count(value.length)} of ${count(QUESTION_MAX_LENGTH)}`
            )}
          </span>
        ) : null}
        {/* Always on the page, so a screen reader hears the note when it's filled in. */}
        <span className="sr-only" role="status">
          {showCutNote ? CUT_NOTE : ""}
        </span>
        <PromptInputSubmit
          aria-label={stopMode ? "Stop" : "Send"}
          className={cn(
            "ub-ring grid size-9 place-items-center gap-0 rounded-full p-0 transition-[background-color,color,opacity,scale] duration-(--app-dur-tone) ease-out not-disabled:active:scale-(--app-press-glyph) disabled:opacity-100",
            stopMode
              ? "bg-primary text-primary-foreground hover:bg-primary hover:opacity-[0.86] disabled:opacity-60"
              : canSend
                ? "bg-primary text-primary-foreground hover:bg-primary hover:opacity-[0.86]"
                : "cursor-not-allowed bg-fill text-faint hover:bg-fill disabled:pointer-events-auto",
          )}
          disabled={buttonDisabled}
          onStop={onStop}
          ref={buttonRef}
          status={stopMode ? "streaming" : "ready"}
        >
          {stopMode ? <SquareIcon className="size-3.5 animate-in duration-150 zoom-in-75 fade-in" /> : <ArrowUpIcon className="size-4" />}
        </PromptInputSubmit>
      </InputGroupAddon>
    </PromptInput>
  );
}
