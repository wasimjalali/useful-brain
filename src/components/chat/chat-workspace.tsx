"use client";

import { Children, useEffect, useImperativeHandle, useRef, useState, type ReactNode, type Ref } from "react";

import { LayersIcon } from "@/components/icons";
import {
  MessageScroller,
  MessageScrollerButton,
  MessageScrollerContent,
  MessageScrollerItem,
  MessageScrollerProvider,
  MessageScrollerViewport,
  useMessageScroller,
} from "@/components/ui/message-scroller";
import { Button } from "@/ui/button";
import type { SuggestionView } from "@/lib/contracts/chat-view";
import { ADD_DOCUMENTS, NOTHING_LIVE } from "@/lib/empty-library";
import { DEFAULT_USEFUL_BRAIN_CONFIG } from "@/lib/useful-brain-config";
import { cn } from "@/lib/utils";
import { ScrollPane } from "@/ui/scroll-pane";

import { EmptyState } from "./answer/empty-state";
import { StatusLine } from "./answer/status-line";
import { UserBubble } from "./answer/user-bubble";
import { ChatComposer, type ComposerFile } from "./chat-composer";
import type { DictationOption } from "./dictation/use-dictation";
import type { DocumentPick } from "./document-button";
import { draftAbout, draftRepeatOf, readDraft, typeDraft, unsentThen, writeDraft, type AboutDocument } from "./drafts";
import { LiveAnswer } from "./late-parts";
import type { LiveTurn } from "./live-turn";
import { withoutControls } from "./question-text";

/** The question field, for a control elsewhere in the thread. */
export type QuestionField = {
  /** `about` is the document it was asked about, kept with it in the draft. */
  edit: (question: string, repeatOf?: string, about?: AboutDocument) => void;
  /** Puts a question that never went out back, keeping what was typed since. */
  putBack: (question: string) => void;
  /** Puts the caret in it, for a file that was just added. */
  focus: () => void;
};

type ChatWorkspaceProps = {
  /** Lets an answer put its question back in the field. */
  field?: Ref<QuestionField>;
  /** Banner above the head (View as). */
  banner?: ReactNode;
  /** Which chat an unsent question is kept for, or null to keep none (View as). */
  draftKey?: string | null;
  /** Puts a mic in the composer. */
  dictation?: DictationOption;
  /** The mic is off: this composer is about to be replaced. */
  micOff?: boolean;
  title: string;
  /** The rendered turns, in order. */
  children: ReactNode;
  hasTurns: boolean;
  ready: boolean;
  onOpenKnowledge?: () => void;
  placeholder: string;
  /** Puts a plus button in the composer that picks a document to ask about. */
  documentPick?: DocumentPick;
  /** The chat's own file, while files in chats are on. */
  file?: ComposerFile;
  /** Takes a file dropped on the chat. */
  dropArea?: ReactNode;
  /** The one document the next question is about. */
  scope?: { title: string; onDrop: () => void };
  /** Starter questions: shown only in a new chat, under the composer, never under answers. */
  suggestions: SuggestionView[];
  /** How many documents the asker can read, named in a new chat. Left out when it isn't known. */
  documents?: number;
  /** `repeatOf` is the answer whose question this asks again, unchanged. */
  onSubmit: (value: string, repeatOf?: string) => void;
  onStop?: () => void;
  pendingQuestion: string | null;
  /** How many of the turns stand above the pending question. Left out, all of them do. */
  pendingAt?: number;
  /** The running turn's live steps, or null before the server takes the send. */
  live: LiveTurn | null;
  /** When the running turn's clock started. */
  startedAt: number | null;
  stopError?: string | null;
  stopping?: boolean;
};

export function ChatWorkspace({
  banner,
  field,
  draftKey = null,
  dropArea,
  file,
  dictation,
  documentPick,
  micOff,
  title,
  children,
  hasTurns,
  ready,
  onOpenKnowledge = () => {},
  placeholder,
  scope,
  suggestions,
  documents,
  onSubmit,
  onStop,
  pendingQuestion,
  pendingAt,
  live,
  startedAt,
  stopError = null,
  stopping = false,
}: ChatWorkspaceProps) {
  const [question, setText] = useState(() => (draftKey ? readDraft(draftKey) : ""));
  function setQuestion(value: string) {
    setText(value);
    if (draftKey) typeDraft(draftKey, value);
  }
  // A blank chat gets its id once its first question is running: what's typed and picked by then goes along with it.
  const keptFor = useRef(draftKey);
  useEffect(() => {
    const before = keptFor.current;
    keptFor.current = draftKey;
    if (!before || !draftKey || before === draftKey) return;
    writeDraft(draftKey, readDraft(before), undefined, draftAbout(before));
    writeDraft(before, "");
  }, [draftKey]);
  // Bumped on each send: the thread then scrolls to its newest turn, even for a reader who had scrolled up.
  const [sends, setSends] = useState(0);
  const fieldRef = useRef<HTMLTextAreaElement>(null);
  // Bumped to put focus in the field after a render: the first question moves the composer from the empty state to
  // the dock, which mounts a new field, and a picked suggestion should be ready to send with Enter.
  const [focusRequest, setFocusRequest] = useState(0);
  const hasConversation = hasTurns || pendingQuestion !== null;
  // Whether the composer is in the dock. A first question that ends without a turn brings the empty state back, with a
  // field of its own: not while someone dictates into this one, which would turn their microphone off.
  const [dictating, setDictating] = useState(false);
  const [docked, setDocked] = useState(hasConversation);
  if (docked !== hasConversation && (hasConversation || !dictating)) setDocked(hasConversation);

  useEffect(() => {
    const field = fieldRef.current;
    if (focusRequest === 0 || !field) {
      return;
    }
    field.focus();
    field.setSelectionRange(field.value.length, field.value.length);
  }, [focusRequest]);

  // A new chat is for typing: the field has focus from the start, unless the person is already somewhere else on the
  // page that takes keys (a window over it, another field).
  const blank = ready && !docked;
  useEffect(() => {
    if (!blank || document.activeElement?.closest('[role="dialog"], input, textarea')) return;
    const field = fieldRef.current;
    field?.focus({ preventScroll: true });
    field?.setSelectionRange(field.value.length, field.value.length);
  }, [blank]);

  function send() {
    const next = withoutControls(question).trim();
    if (!next || !ready || pendingQuestion) {
      return;
    }
    onSubmit(next, draftKey ? draftRepeatOf(draftKey, question) : undefined);
    setQuestion("");
    setSends((n) => n + 1);
    setFocusRequest((n) => n + 1);
  }

  function pick(picked: string) {
    setQuestion(picked);
    setFocusRequest((n) => n + 1);
  }
  useImperativeHandle(field, () => ({
    edit: (edited, repeatOf, about) => {
      pick(edited);
      if (draftKey) writeDraft(draftKey, edited, repeatOf, about);
    },
    putBack: (unsent) => pick(unsentThen(unsent, question)),
    focus: () => setFocusRequest((n) => n + 1),
  }));

  const composer = (
    <ChatComposer
      dictation={dictation}
      disabled={!ready}
      documentPick={documentPick}
      fieldRef={fieldRef}
      file={file}
      micOff={micOff}
      onChange={setQuestion}
      onDictating={setDictating}
      onSend={send}
      onStop={onStop}
      pending={pendingQuestion !== null}
      placeholder={placeholder}
      scope={scope}
      stopping={stopping}
      value={question}
    />
  );

  // One keyed list, so a turn asked after the running one stays mounted when that one ends above it.
  const thread = Children.toArray(children);
  if (pendingQuestion) {
    thread.splice(
      pendingAt ?? thread.length,
      0,
      <MessageScrollerItem className="flex flex-col gap-4" key="pending">
        <UserBubble>{pendingQuestion}</UserBubble>
        {live && live.paragraphs.length > 0 ? <LiveAnswer paragraphs={live.paragraphs} /> : null}
        <StatusLine live={live} startedAt={startedAt} />
        {stopError ? (
          <p className="m-0 text-xs leading-4 text-destructive" role="alert">
            {stopError}
          </p>
        ) : null}
      </MessageScrollerItem>,
    );
  }

  return (
    <div className={cn("flex min-h-0 flex-1 flex-col", dropArea && "relative")}>
      {dropArea}
      {banner}
      <header className="flex h-[52px] shrink-0 items-center gap-3 pl-6 pr-3">
        {title ? (
          <h1 className="m-0 min-w-0 flex-1 truncate text-base leading-5 font-medium text-foreground">{title}</h1>
        ) : (
          <span className="min-w-0 flex-1" />
        )}

        </header>

      {!ready ? (
        <SetupNotice onOpenKnowledge={onOpenKnowledge} />
      ) : !docked ? (
        <ScrollPane className="flex-1">
          <div className="mx-auto w-full max-w-[768px] px-6">
            <EmptyState
              composer={composer}
              documents={documents}
              idle={question === ""}
              onPick={pick}
              suggestions={suggestions}
            />
          </div>
        </ScrollPane>
      ) : (
        <MessageScrollerProvider autoScroll>
          <MessageScroller className="app-thread flex-1">
            <MessageScrollerViewport>
              <MessageScrollerContent className="mx-auto w-full max-w-[768px] gap-8 px-6 pt-4 pb-14">
                {thread}
              </MessageScrollerContent>
            </MessageScrollerViewport>
            <MessageScrollerButton />
            <ScrollOnSend sends={sends} />
          </MessageScroller>
          <div className="mx-auto w-full max-w-[768px] shrink-0 px-6 pb-6">{composer}</div>
        </MessageScrollerProvider>
      )}
    </div>
  );
}

/** Brings the thread to its newest turn after a send. Otherwise it follows new content only while at the bottom. */
function ScrollOnSend({ sends }: { sends: number }) {
  const { scrollToEnd } = useMessageScroller();
  const handled = useRef(sends);
  useEffect(() => {
    if (sends === handled.current) return;
    handled.current = sends;
    scrollToEnd();
  }, [sends, scrollToEnd]);
  return null;
}

function SetupNotice({ onOpenKnowledge }: { onOpenKnowledge: () => void }) {
  return (
    <div className="mx-auto flex w-full max-w-[768px] flex-1 flex-col items-start gap-3 px-6 pt-24">
      <span className="grid size-10 place-items-center rounded-lg bg-fill text-foreground-3">
        <LayersIcon className="size-5" />
      </span>
      <h2 className="m-0 text-lg leading-6 font-semibold text-foreground">{NOTHING_LIVE}</h2>
      <p className="m-0 text-base leading-5 text-foreground-3">
        {ADD_DOCUMENTS} Then people can ask about them.
      </p>
      <Button onClick={onOpenKnowledge} variant="primary">
        Open {DEFAULT_USEFUL_BRAIN_CONFIG.knowledgeLabel}
      </Button>
    </div>
  );
}
