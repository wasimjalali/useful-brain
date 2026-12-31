"use client";

import { SIGN_IN } from "@/components/auth/sign-in-again";
import { FileUpIcon, XIcon } from "@/components/icons";
import { InputGroupAddon } from "@/components/ui/input-group";
import { CHAT_FILE_LIFETIME_MS } from "@/lib/contracts/chat-files";
import { chatFileType } from "@/lib/ingest/chat-file-rules";
import { cn } from "@/lib/utils";
import { Button } from "@/ui/button";

import type { ChatFileView, NoticeAction } from "./chat-file-store";

const HOURS = CHAT_FILE_LIFETIME_MS / 3_600_000;

/** Pictures between the words of a PDF or Word file aren't read, as for uploads (decision 0028). */
const skipsPictures = (name: string) => ["pdf", "docx"].includes(chatFileType(name) ?? "");

function stateWords({ state, unreadable, removing, waiting }: ChatFileView): string {
  if (removing) return "removing";
  if (state === "reading") return waiting ? "waiting" : "reading";
  if (state === "ready") return "for this whole chat";
  return unreadable ? "couldn't be read" : "not added";
}

const XBUTTON =
  "ub-press-glyph ub-ring relative grid size-6 shrink-0 place-items-center rounded-md text-foreground-3 transition-colors duration-(--app-dur-tone) hover:bg-fill hover:text-foreground disabled:cursor-not-allowed disabled:text-faint max-md:after:absolute max-md:after:-inset-2.5 pointer-coarse:after:absolute pointer-coarse:after:-inset-2.5";

/** Whether the slot takes room over the field. */
export const isOpen = (view: ChatFileView): boolean =>
  view.state === "reading" || view.state === "ready" || view.state === "failed" || view.slow || view.notice !== null || view.offer !== null;

/**
 * The chat's own file, over the question field: its name, where it stands and a button to remove it, with what went
 * wrong or a second file's question under it. It stays for the whole chat, so it has the dashed edge an answer gives
 * "Your file", never the filled chip of a document that's for one question.
 */
export function FileSlot({
  view,
  fresh,
  onAgain,
  onDismiss,
  onKeep,
  onRecheck,
  onRemove,
  onReplace,
}: {
  view: ChatFileView;
  /** No question has gone out with it yet: what it's for still needs saying. */
  fresh: boolean;
  onAgain: () => void;
  onDismiss: () => void;
  onKeep: () => void;
  onRecheck: () => void;
  onRemove: () => void;
  onReplace: () => void;
}) {
  const { name, state, notice, offer, removing } = view;
  const shown = state === "reading" || state === "ready" || state === "failed";
  const words = stateWords(view);
  const run: Record<NoticeAction, { label: string; onClick: () => void }> = {
    again: { label: "Try again", onClick: onAgain },
    recheck: { label: "Check again", onClick: onRecheck },
    sign_in: SIGN_IN,
  };
  const action = notice?.action && run[notice.action];
  return (
    <>
      {/* Always on the page, so each change of state is heard once. */}
      <span className="sr-only" role="status">
        {shown ? `${name}, ${words}` : view.slow ? "Checking whether this chat has a file" : ""}
      </span>
      {isOpen(view) ? (
        <InputGroupAddon align="block-start" className="cursor-auto flex-col items-start gap-1.5 p-0 pr-2 pb-2.5 font-normal select-auto" data-chat-file={state} data-dictation-moves="">
          {shown ? (
            <span
              aria-label={`Your file in this chat: ${name}, ${words}`}
              className="inline-flex max-w-full min-w-0 items-center gap-1.5 rounded-lg border border-dashed border-border-strong py-0.5 pr-0.5 pl-2 text-[13px] leading-5 text-foreground"
              role="group"
            >
              <FileUpIcon className={cn("size-4 shrink-0 text-foreground-3 max-[359px]:hidden", state === "reading" && "motion-safe:animate-pulse")} />
              <span className="min-w-0 truncate">{name}</span>
              <span className={cn("shrink-0 whitespace-nowrap", state === "failed" ? "text-destructive" : "text-foreground-3")}>· {words}</span>
              <button aria-label={`Remove ${name}`} className={XBUTTON} disabled={removing} onClick={onRemove} type="button">
                <XIcon className="size-3.5" />
              </button>
            </span>
          ) : null}
          {view.slow ? <p className="m-0 text-xs leading-4 text-muted-foreground">Checking whether this chat has a file</p> : null}
          {state === "ready" && fresh && !notice && !offer ? (
            <p className="m-0 text-xs leading-4 text-muted-foreground">
              Answers show what it says beside what company documents say. You can use it for up to {HOURS} hours.
              {skipsPictures(name) ? " Pictures next to its text aren't read." : ""}
            </p>
          ) : null}
          {notice ? (
            <div className="flex w-full flex-wrap items-center gap-x-3 gap-y-1.5">
              <p className="m-0 min-w-0 flex-1 basis-48 text-[13px] leading-5 wrap-anywhere text-foreground" role="alert">
                {notice.text}
              </p>
              {action ? (
                <Button onClick={action.onClick} size={32} touch>
                  {action.label}
                </Button>
              ) : null}
              {/* A file that failed goes with its own button. */}
              {state !== "failed" && !action ? (
                <button aria-label="Dismiss" className={XBUTTON} onClick={onDismiss} type="button">
                  <XIcon className="size-3.5" />
                </button>
              ) : null}
            </div>
          ) : null}
          {offer ? (
            <div aria-label="Replace the file" className="flex w-full flex-wrap items-center gap-x-3 gap-y-1.5" role="group">
              <p className="m-0 min-w-0 flex-1 basis-48 text-[13px] leading-5 wrap-anywhere text-foreground" role="alert">
                {`There's one file per chat. Replace ${name || "it"} with ${offer}?${fresh ? "" : " What answers quoted from it goes too."}`}
              </p>
              <span className="flex flex-wrap gap-1.5 max-md:gap-y-3">
                <Button disabled={removing} onClick={onReplace} size={32} touch>
                  Replace file
                </Button>
                <Button onClick={onKeep} size={32} touch variant="ghost">
                  Keep this one
                </Button>
              </span>
            </div>
          ) : null}
        </InputGroupAddon>
      ) : null}
    </>
  );
}
