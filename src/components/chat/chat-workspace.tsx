"use client";

import { useEffect, useRef, useState, type ReactNode } from "react";

import { LayersIcon, PanelRightIcon } from "@/components/icons";
import { Button, IconButton } from "@/ui/button";
import type { ChatProgressView, SuggestionView } from "@/lib/contracts/chat-view";
import { DEFAULT_USEFUL_BRAIN_CONFIG } from "@/lib/useful-brain-config";
import { ScrollPane } from "@/ui/scroll-pane";

import { EmptyState, StatusLine, SuggestionList, UserBubble } from "./answer";
import { ChatComposer } from "./chat-composer";
import { withoutControls } from "./question-text";

type ChatWorkspaceProps = {
  /** Banner above the head (View as). */
  banner?: ReactNode;
  title: string;
  /** Evidence panel toggle in the head. Omitted when no answer has evidence. */
  panelToggle?: { open: boolean; onToggle: () => void };
  /** The rendered turns, in order. */
  children: ReactNode;
  hasTurns: boolean;
  ready: boolean;
  onOpenKnowledge?: () => void;
  placeholder: string;
  suggestions: SuggestionView[];
  suggestionsAfterAnswers?: boolean;
  onSubmit: (value: string) => void;
  onStop?: () => void;
  pendingQuestion: string | null;
  progress: ChatProgressView | null;
  stopError?: string | null;
  stopping?: boolean;
};

export function ChatWorkspace({
  banner,
  title,
  panelToggle,
  children,
  hasTurns,
  ready,
  onOpenKnowledge = () => {},
  placeholder,
  suggestions,
  suggestionsAfterAnswers = false,
  onSubmit,
  onStop,
  pendingQuestion,
  progress,
  stopError = null,
  stopping = false,
}: ChatWorkspaceProps) {
  const [question, setQuestion] = useState("");
  const bottomRef = useRef<HTMLDivElement>(null);
  const fieldRef = useRef<HTMLTextAreaElement>(null);
  // Bumped to put focus in the field after a render: the first question moves the composer from the empty state to
  // the dock, which mounts a new field, and a picked suggestion should be ready to send with Enter.
  const [focusRequest, setFocusRequest] = useState(0);
  const hasConversation = hasTurns || pendingQuestion !== null;

  useEffect(() => {
    bottomRef.current?.scrollIntoView?.({ behavior: "smooth", block: "end" });
  }, [hasTurns, pendingQuestion, progress]);

  useEffect(() => {
    const field = fieldRef.current;
    if (focusRequest === 0 || !field) {
      return;
    }
    field.focus();
    field.setSelectionRange(field.value.length, field.value.length);
  }, [focusRequest]);

  function send(value = question) {
    const next = withoutControls(value).trim();
    if (!next || !ready || pendingQuestion) {
      return;
    }
    onSubmit(next);
    setQuestion("");
    setFocusRequest((n) => n + 1);
  }

  function pick(picked: string) {
    setQuestion(picked);
    setFocusRequest((n) => n + 1);
  }

  const composer = (
    <ChatComposer
      disabled={!ready}
      fieldRef={fieldRef}
      onChange={setQuestion}
      onSend={() => send()}
      onStop={onStop}
      pending={pendingQuestion !== null}
      placeholder={placeholder}
      stopping={stopping}
      value={question}
    />
  );

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      {banner}
      {/* The mobile shell header already carries menu, title and new chat. */}
      <header className="flex h-[52px] shrink-0 items-center gap-3 pl-6 pr-3 max-[767px]:hidden">
        {title ? (
          <h1 className="m-0 min-w-0 flex-1 truncate text-base leading-5 font-medium text-foreground max-[1199px]:hidden">{title}</h1>
        ) : (
          <span className="min-w-0 flex-1 max-[1199px]:hidden" />
        )}
        <span className="min-[1200px]:hidden flex-1" />
        {panelToggle ? (
          <span
            className={`rounded-lg ${panelToggle.open ? "bg-fill" : ""}`}
          >
            <IconButton
              aria-label="Evidence"
              aria-pressed={panelToggle.open}
              onClick={panelToggle.onToggle}
            >
              <PanelRightIcon className="size-4" />
            </IconButton>
          </span>
        ) : null}
        </header>

      {!ready ? (
        <SetupNotice onOpenKnowledge={onOpenKnowledge} />
      ) : !hasConversation ? (
        <ScrollPane className="flex-1">
          <div className="mx-auto w-full max-w-[768px] px-4 min-[768px]:px-6">
            <EmptyState
              composer={composer}
              onPick={pick}
              suggestions={suggestions}
            />
          </div>
        </ScrollPane>
      ) : (
        <>
          <ScrollPane className="flex-1">
            <div className="mx-auto flex w-full max-w-[768px] flex-col gap-8 px-4 pb-6 pt-4 min-[768px]:px-6">
              {children}
              {pendingQuestion ? (
                <div className="flex flex-col gap-4">
                  <UserBubble>{pendingQuestion}</UserBubble>
                  {progress ? <StatusLine progress={progress} /> : null}
                  {stopError ? (
                    <p className="m-0 text-xs leading-4 text-destructive" role="alert">
                      {stopError}
                    </p>
                  ) : null}
                </div>
              ) : null}
              {suggestionsAfterAnswers && !pendingQuestion && suggestions.length > 0 ? (
                <SuggestionList onPick={pick} suggestions={suggestions} />
              ) : null}
              <div aria-hidden="true" ref={bottomRef} />
            </div>
          </ScrollPane>
          <div className="mx-auto w-full max-w-[768px] shrink-0 px-4 pb-6 min-[768px]:px-6">
            {composer}
          </div>
        </>
      )}
    </div>
  );
}

function SetupNotice({ onOpenKnowledge }: { onOpenKnowledge: () => void }) {
  return (
    <div className="mx-auto flex w-full max-w-[768px] flex-1 flex-col items-start gap-3 px-6 pt-24">
      <span className="grid size-10 place-items-center rounded-lg bg-fill text-foreground-3">
        <LayersIcon className="size-5" />
      </span>
      <h2 className="m-0 text-lg leading-6 font-semibold text-foreground">Set up sources</h2>
      <p className="m-0 text-base leading-5 text-foreground-3">
        Chat becomes available after a ready generation is promoted.
      </p>
      <Button onClick={onOpenKnowledge} variant="primary">
        Open {DEFAULT_USEFUL_BRAIN_CONFIG.knowledgeLabel}
      </Button>
    </div>
  );
}
