"use client";

import { useCallback, useEffect, useLayoutEffect, useRef, useState, type ClipboardEvent, type ReactNode, type RefObject } from "react";

import { PromptInput, PromptInputSubmit, PromptInputTextarea } from "@/components/ai-elements/prompt-input";
import { ArrowUpIcon, FileTextIcon, MicIcon, SquareIcon, XIcon } from "@/components/icons";
import { InputGroupAddon } from "@/components/ui/input-group";
import { cn } from "@/lib/utils";

import { useDocumentButton, type DocumentPick } from "./document-button";
import { useDictation, type DictationOption } from "./dictation/use-dictation";
import { needsBox } from "./dictation/view";
import { QUESTION_MAX_LENGTH, withoutControls } from "./question-text";

const LINE_HEIGHT = 24;
const MAX_HEIGHT = 192;
/** How much further in the pill's text starts with a plus button before it. In the box the button is under the text. */
const PLUS_INDENT = 28;
/** The count shows from here, so the limit doesn't arrive as a surprise. */
const COUNT_FROM = 1800;

/** The chat's own file (decision 0028). Left out while files in chats are off. */
export type ComposerFile = {
  /** What stands over the field: the file, and what it says about it. */
  slot: ReactNode;
  /** The slot takes room. */
  open: boolean;
  /** Why Send waits. */
  waits: string | null;
  onPaste: (files: File[]) => void;
};

/**
 * The files of a paste, unless it holds words: a cell or a paragraph copied from Office comes with a picture of itself.
 * A file copied on the computer brings its own name as the words.
 */
function pastedFiles(files: FileList | undefined, text: string): File[] {
  const all = [...(files ?? [])];
  const words = text.trim();
  return words === "" || words === all.map(({ name }) => name).join("\n") ? all : [];
}

type ChatComposerProps = {
  /** Puts a mic beside Send. Leave it out and there's none. */
  dictation?: DictationOption;
  disabled?: boolean;
  /** The mic is off: this composer is about to be replaced, which would lose what is said. */
  micOff?: boolean;
  /** The field, for a caller that moves focus into it (after a send or a picked suggestion). */
  fieldRef?: RefObject<HTMLTextAreaElement | null>;
  /** The chat's own file, and pasting one. */
  file?: ComposerFile;
  onChange: (value: string) => void;
  /** Someone started dictating, or the last of their words is in the field. */
  onDictating?: (on: boolean) => void;
  onSend: () => void;
  onStop?: () => void;
  pending: boolean;
  placeholder: string;
  /** Puts a plus button at the left that lists the documents to ask about. Leave it out and there's none. */
  documentPick?: DocumentPick;
  /** The one document the next question is about: a chip above the field, with a button that drops it. */
  scope?: { title: string; onDrop: () => void };
  stopping?: boolean;
  value: string;
};

const count = (n: number) => n.toLocaleString("en-US");
const CUT_NOTE = `Your paste was cut to fit ${count(QUESTION_MAX_LENGTH)} characters.`;

/**
 * A 52px pill that grows into a 22px-radius box when the text wraps. AI Elements' prompt input gives the keys and the
 * main button, which is Send (36px circle), and Stop while an answer is running. Beside it is the mic (dictation/), and
 * at the left the plus button that picks a document to ask about.
 */
export function ChatComposer({
  dictation: dictationOption,
  documentPick,
  disabled = false,
  micOff = false,
  fieldRef,
  file,
  onChange,
  onDictating,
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
  /** The mic and Send. */
  const buttonsRef = useRef<HTMLDivElement>(null);
  const expandedRef = useRef(false);
  const touchedRef = useRef(false);
  const [wraps, setWraps] = useState(false);
  const [atMax, setAtMax] = useState(false);
  const [pasteCut, setPasteCut] = useState(false);

  const box = useCallback(() => buttonRef.current?.closest<HTMLElement>("[data-slot=input-group]") ?? null, []);
  const { offered, ui, control, view, press, warm, typed } = useDictation(dictationOption, {
    box,
    field: () => textareaRef.current,
    touched: () => touchedRef.current,
    boxed: () => expandedRef.current,
    set: onChange,
    limit: QUESTION_MAX_LENGTH,
    value,
  });
  const dictating = view.phase !== "idle";
  const { inkHeight } = view;
  const running = dictating || view.layered;
  useEffect(() => onDictating?.(running), [onDictating, running]);
  const hasPlus = documentPick !== undefined;
  const documentButton = useDocumentButton({ disabled: disabled || dictating, field: textareaRef, pick: documentPick });

  const hasText = value.trim().length > 0;
  const stopMode = pending && onStop !== undefined;
  // Half a question can't go out while the rest of it is being said.
  const canSend = hasText && !disabled && !pending && !dictating && !file?.waits;
  const buttonDisabled = stopMode ? stopping : !canSend;
  // Dictation's own words stand in the same place.
  const showCount = value.length >= COUNT_FROM && view.foot === null;
  const asking = scope ? `Asking about ${scope.title}, for this question only` : undefined;
  // Said once there's something to send.
  const waits = hasText && !pending ? (file?.waits ?? null) : null;
  const showCutNote = pasteCut && value.length >= QUESTION_MAX_LENGTH;
  // A chip sits above the field, so a composer with one is always the box.
  const expanded = wraps || value.length >= COUNT_FROM || scope !== undefined || file?.open || needsBox(view, value);

  // Read by measure(), which also runs from the resize observer, outside a render.
  useLayoutEffect(() => {
    expandedRef.current = expanded;
  }, [expanded]);

  /**
   * Sizes the field to its text, up to 192px, and picks pill or box. The box puts Send below the text instead of
   * beside it, so its field is wider by the buttons' width and the plus button's room. The choice is always made at the
   * pill's width, so switching layout never changes it: the composer can't flip between the two at the wrap point.
   */
  const measure = useCallback(() => {
    const area = textareaRef.current;
    const buttons = buttonsRef.current;
    if (!area || !buttons) {
      return;
    }
    area.style.height = "0px";
    let pillHeight: number | null = null;
    if (expandedRef.current) {
      area.style.width = `${area.offsetWidth - buttons.offsetWidth - (hasPlus ? PLUS_INDENT : 0)}px`;
      pillHeight = area.scrollHeight;
      area.style.width = "";
    }
    // While dictation draws the field's words, the voice trace among them can push them onto one more line.
    const next = Math.min(Math.max(area.scrollHeight, inkHeight, LINE_HEIGHT), MAX_HEIGHT);
    area.style.height = `${next}px`;
    setWraps((pillHeight ?? area.scrollHeight) > LINE_HEIGHT + 4);
    setAtMax(next >= MAX_HEIGHT);
  }, [hasPlus, inkHeight]);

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
    typed();
    onChange(next);
  }

  // Control characters become spaces (Brain refuses them), and a paste past the limit is cut and says so. A clean
  // paste that fits is left to the browser, which keeps it undoable.
  function handlePaste(event: ClipboardEvent<HTMLTextAreaElement>) {
    const area = event.currentTarget;
    const pasted = event.clipboardData.getData("text/plain");
    const files = file ? pastedFiles(event.clipboardData.files, pasted) : [];
    if (files.length > 0) {
      event.preventDefault();
      file?.onPaste(files);
      return;
    }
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
    <>
      <PromptInput
        data-boxed={expanded ? "" : undefined}
        data-dictates={ui ? "" : undefined}
        data-dictation={dictating ? view.phase : undefined}
        data-dictation-panel={view.row?.kind === "setup" ? "" : undefined}
        data-dictation-slot={view.slot ? "" : undefined}
        data-layered={view.layered ? "" : undefined}
        groupClassName={cn(
          "h-auto border-0 bg-fill-picked text-foreground shadow-[0_0_0_1px_var(--app-edge),var(--elevation-float)] transition-shadow duration-[120ms] focus-within:shadow-[0_0_0_1px_var(--border-strong),var(--elevation-float)] has-disabled:opacity-100 has-[[data-slot=input-group-control]:focus]:shadow-[0_0_0_1px_var(--border-strong),var(--elevation-float)]",
          expanded
            ? "flex-col items-stretch rounded-[22px] pb-2 pl-5 pr-2 pt-3.5"
            : cn("min-h-[52px] items-center rounded-full pr-2", hasPlus ? "pl-12" : "pl-5"),
        )}
        onSubmit={() => {
          if (canSend) {
            typed();
            onSend();
          }
        }}
      >
        {ui && control ? <ui.Row control={control} view={view} /> : null}
        {file?.slot}
        {scope ? (
          <InputGroupAddon align="block-start" className="cursor-auto p-0 pb-2" data-dictation-moves="">
            {/* The field's description: heard when focus comes back from the list, and whenever the field is entered. */}
            <span hidden id="chat-question-about">
              {asking}
            </span>
            <span
              aria-label={asking}
              className="inline-flex h-[26px] max-w-full min-w-0 items-center gap-1.5 rounded-lg bg-fill pr-1 pl-2.5 text-xs font-normal text-foreground max-sm:h-auto max-sm:gap-1 max-sm:py-1 max-sm:pr-0.5 max-sm:pl-2"
              role="group"
            >
              <FileTextIcon aria-hidden="true" className="size-[13px] shrink-0 text-foreground-3 max-sm:hidden" />
              {/* Wraps on a phone, where one line would cut the name to nothing. The group's label still says what it is. */}
              <span className="min-w-0 wrap-anywhere sm:truncate">
                <span className="max-sm:sr-only">Asking about </span>
                {scope.title}
              </span>
              {/* The title gives way first. On a phone it keeps more than half the chip. */}
              <span className="shrink-0 whitespace-nowrap text-foreground-3">
                · this question<span className="max-sm:hidden"> only</span>
              </span>
              <button
                aria-label="Ask about every document instead"
                className="ub-press-glyph ub-ring relative grid size-5 shrink-0 max-md:after:absolute max-md:after:-inset-3 pointer-coarse:after:absolute pointer-coarse:after:-inset-3 max-sm:size-6 place-items-center rounded-md text-foreground-3 transition-colors duration-(--app-dur-tone) hover:bg-fill-hover hover:text-foreground"
                onClick={() => {
                  scope.onDrop();
                  // The button goes with the chip.
                  textareaRef.current?.focus();
                }}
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
        {/* In the pill the field takes the width beside the buttons. In the box (a column) it's as tall as its text. */}
        <div
          className={cn("relative min-w-0", expanded ? "w-full flex-none" : "flex-1")}
          data-composer-field=""
          data-dictation-moves=""
        >
          <PromptInputTextarea
            aria-describedby={scope ? "chat-question-about" : undefined}
            className={cn(
              "block min-h-0 w-full min-w-0 resize-none border-0 bg-transparent p-0 text-[15px] leading-6 text-foreground outline-none field-sizing-fixed placeholder:text-muted-foreground focus:outline-none disabled:text-muted-foreground disabled:opacity-100",
              // InputGroupTextarea grows with its row. Here the measured height is the field's own.
              "flex-none",
              atMax ? "overflow-y-auto" : "overflow-hidden",
            )}
            data-composer="true"
            disabled={disabled}
            id="chat-question"
            maxLength={QUESTION_MAX_LENGTH}
            onChange={(event) => change(event.target.value)}
            onFocus={() => {
              touchedRef.current = true;
              void warm();
            }}
            onPaste={handlePaste}
            placeholder={placeholder}
            readOnly={dictating && view.layered}
            ref={(node) => {
              textareaRef.current = node;
              if (fieldRef) {
                fieldRef.current = node;
              }
            }}
            rows={1}
            value={value}
          />
          {ui && control && view.layered ? <ui.Layer control={control} /> : null}
        </div>
        {/* Always the bottom left corner: beside the text in the pill, under it in the box. */}
        {hasPlus ? <div className="absolute bottom-2 left-2">{documentButton.button}</div> : null}
        {ui && control ? <ui.Slot onDismiss={() => control.dismiss()} view={view} /> : null}
        <InputGroupAddon
          align={expanded ? "block-end" : "inline-end"}
          className={cn(
            "cursor-auto gap-0 p-0 has-[>button]:mr-0",
            expanded ? cn("w-full justify-end pt-1.5", hasPlus && "pl-7") : "shrink-0",
          )}
          data-composer-end=""
        >
          {ui && expanded ? <ui.Foot hint={view.foot} /> : null}
          {waits && expanded ? (
            <span aria-hidden="true" className="mr-auto self-center text-xs leading-4 font-normal text-muted-foreground">
              {waits}
            </span>
          ) : showCount ? (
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
            {showCutNote ? CUT_NOTE : (waits ?? view.said)}
          </span>
          <div className="relative flex shrink-0 gap-1" data-dictation-moves="" ref={buttonsRef}>
            {ui && control ? <ui.Running control={control} view={view} /> : null}
            {offered ? (
              // A computer's: on a phone the keyboard has its own.
              <button
                aria-label={view.micLabel}
                className="ub-press-glyph ub-ring relative grid size-9 place-items-center rounded-full text-foreground-3 transition-[background-color,color] duration-(--app-dur-tone) ease-out hover:bg-fill hover:text-foreground disabled:cursor-not-allowed disabled:bg-transparent disabled:text-faint max-sm:hidden pointer-coarse:hidden"
                data-armed={view.armed ? "" : undefined}
                data-composer-mic=""
                disabled={disabled || micOff}
                onClick={() => void press()}
                type="button"
              >
                {ui ? <ui.MicFace view={view} /> : <MicIcon className="size-4.5" />}
              </button>
            ) : null}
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
          </div>
        </InputGroupAddon>
      </PromptInput>
      {documentButton.list}
    </>
  );
}
