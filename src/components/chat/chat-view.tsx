"use client";

import { usePathname, useSearchParams } from "next/navigation";
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore, type ComponentType } from "react";

import { conversationIdFromPath } from "@/components/shell/nav";
import { PageSkeleton } from "@/components/shell/page-skeleton";
import { ShellPanel, useAddressWrite, useShell } from "@/components/shell/shell-context";
import { SESSION_ENDED, SIGN_IN } from "@/components/auth/sign-in-again";
import { WorkspaceLoadError } from "@/components/shell/workspace-load-error";
import { InputGroupAddon } from "@/components/ui/input-group";
import { MessageScrollerItem } from "@/components/ui/message-scroller";
import type { ApprovalBinding } from "@/lib/agent/policy";
import { viewedPerson } from "@/lib/chat/viewed-person";
import type { ConversationView, FeedbackReason, FeedbackValue, RequestDocumentResponse } from "@/lib/contracts/chat";
import type { ReaderDocumentView, RetrievedPassageView, SuggestionView } from "@/lib/contracts/chat-view";
import type { DocumentResponse } from "@/lib/contracts/library";
import { markPagesChanged } from "@/components/shell/page-freshness";
import { knownTitles, loadTitles, readDocuments } from "@/lib/dictation/title-list";
import { CHAT_UNAVAILABLE_MESSAGE, type ActionResult } from "@/lib/rag/app-errors";
import { deriveConversationTitle } from "@/lib/rag/chat-history";
import { Button } from "@/ui/button";

import { UserBubble } from "./answer/user-bubble";
import { ViewAsBanner } from "./answer/view-as-banner";
import {
  citedPassages,
  displayNumbers,
  documentIdForCitation,
  retrievalModeLabel,
  retrievalModeOf,
  sourceRefs,
} from "./answer-view";
import type { ComposerFile } from "./chat-composer";
import { useChatFiles } from "./chat-file-link";
import { rememberChat, type ChatPaint } from "./chat-memory";
import { draftAbout, NEW_CHAT, readDraft, typeDraft, unsentThen, writeDraft, type AboutDocument } from "./drafts";
import { ChatWorkspace, type QuestionField } from "./chat-workspace";
import type { AssistantTurnProps } from "./conversation-turn";
import type { DictationOption } from "./dictation/use-dictation";
import { CitationLinkProvider, CitationScope } from "./evidence/citation-link";
import type { CitationKey, CitationPreview } from "./evidence/citation-link";
import { applyEvidenceUrl, parseEvidenceUrl } from "./evidence-url";
import { AnswerEvidence, AssistantTurn, DocumentReader, ReaderIndex, warmLateParts } from "./late-parts";
import { postTurn } from "./post-turn";
import { isNewQuestion, messageIdOf, runningIndex, type ChatTurnState } from "./turn-model";
import { useSavedChat } from "./use-saved-chat";
import {
  useChatTurn,
  type AskAction,
  type CancelAction,
  type LoadConversationAction,
} from "./use-chat-turn";

type Vote = { value: FeedbackValue | null; reason: FeedbackReason | null };
/** A vote being saved: `wanted` is the newest choice. */
type FeedbackSave = { wanted: Vote };

/** The server actions the chat page calls besides asking and stopping. */
export type ChatActions = {
  setFeedback: (
    messageId: string,
    value: FeedbackValue | null,
    reason: FeedbackReason | null,
  ) => Promise<ActionResult<null>>;
  requestDocument: (messageId: string) => Promise<ActionResult<RequestDocumentResponse>>;
  loadDocument: (input: {
    documentId: string;
    messageId?: string;
    citation?: string;
    viewAs?: string;
  }) => Promise<ActionResult<DocumentResponse>>;
  loadConversation: LoadConversationAction;
  startApproval: (
    runId: string,
  ) => Promise<ActionResult<{ workflowId: string; binding: ApprovalBinding }>>;
  decideApproval: (input: {
    workflowId: string;
    decision: "approve" | "reject";
    binding: ApprovalBinding;
  }) => Promise<ActionResult<null>>;
};

export type ChatViewProps = {
  /** How a question is sent. Defaults to POST /api/turns, which never queues behind the page's other actions. */
  askAction?: AskAction;
  cancelAction?: CancelAction;
  actions?: Partial<ChatActions>;
  /** The saved chat this page is for, or none for a blank chat. */
  conversationId?: string | null;
  /** With the newest turn, when it's still running: the page reattaches to it. */
  initialConversation?: ChatPaint | null;
  loadError?: string | null;
  /** Whether a question can be dictated. Not on the public demo, which has no speech model. */
  dictation?: boolean;
  /** Starter questions, or the promise of them: the page paints first and they join when they arrive. */
  suggestions?: SuggestionView[] | Promise<SuggestionView[]>;
  /** Draws one answer. Left out, its code loads late, once the page is idle (late-parts.tsx). */
  turnView?: ComponentType<AssistantTurnProps>;
};

/**
 * How long Approve and run waits for the run to finish: 15 checks, one second
 * apart. It stops early on denied, expired, or approved with its ticket.
 */
const APPROVAL_POLL_MS = 1000;
const APPROVAL_POLL_TRIES = 15;

/**
 * The chat for `/chat` and `/chat/[id]`. After the first answer the URL moves
 * to the conversation with history.replaceState, which Next folds into
 * usePathname without remounting, so the answer never flashes.
 */
export function ChatSession(props: ChatViewProps) {
  const { newChatNonce, newChatChosen } = useShell();
  const addressed = conversationIdFromPath(usePathname());
  // The chat the blank page on screen started, whose address it then took.
  const [started, setStarted] = useState<{ id: string; nonce: number } | null>(null);
  const onStarted = useCallback((id: string) => setStarted({ id, nonce: newChatNonce }), [newChatNonce]);
  // Back to another chat drops that one's view, so Forward opens it again.
  if (started && addressed && addressed !== started.id) setStarted(null);
  // That address's history entry keeps the blank page, so the browser's Back brings the blank page for a saved chat.
  // It's opened here as any revisited chat is.
  const own = started !== null && started.id === addressed && started.nonce === newChatNonce;
  const returnedTo = props.conversationId || newChatChosen || own ? null : addressed;
  return (
    <OpenChat key={returnedTo} {...props} conversationId={returnedTo ?? props.conversationId} onStarted={onStarted} />
  );
}

function OpenChat({ onStarted, ...props }: ChatViewProps & { onStarted: (id: string) => void }) {
  const { newChatNonce, newChatChosen, newChatComing, newChat, navigated, deletedChats, showToast, switching } = useShell();
  const writeAddress = useAddressWrite(switching);
  const pathname = usePathname();
  const searchParams = useSearchParams();
  // /chat?viewAs=<principalId> comes from the People page. Exit remembers which
  // id was dismissed so the same URL does not bring it back.
  const viewAsParam = searchParams?.get("viewAs") || null;
  const [dismissedViewAs, setDismissedViewAs] = useState<string | null>(null);
  // New chat ends View as at once, though the address says so only when its page is here.
  const viewAsId = viewAsParam !== dismissedViewAs && !newChatComing ? viewAsParam : null;
  // /chat?scope=<documentId> scopes a new chat's first question. It's read from the URL, not the page's props, so
  // New chat (which moves the URL to a bare /chat) and dropping the chip both end it: Next keeps
  // useSearchParams in step with history.pushState and replaceState, but not the server page's props.
  const scopeDocumentId = searchParams?.get("scope") || null;

  // A saved conversation keeps its own instance. A blank chat starts over
  // whenever New chat is chosen, even when the URL does not change.
  // The evidence panel is seeded from the URL only until New chat is chosen:
  // after that the query string still names the previous chat's reader.
  const [firstNonce] = useState(newChatNonce);
  const seedFromUrl = newChatNonce === firstNonce;
  const savedId = props.conversationId ?? null;
  // Only an in-app switch can paint an old copy; a full page load's is new. Read once: it's how this chat was reached.
  const [reread] = useState(navigated);
  const saved = useSavedChat({
    id: savedId,
    page: { conversation: props.initialConversation ?? null, error: props.loadError ?? null },
    reread: reread && viewAsId === null,
    onRereadFailed: () =>
      showToast({ key: "chat-reread", text: "Couldn't check this chat for newer answers. Reload to see them.", tone: "error" }),
  });
  // New chat chosen here: the blank chat shows at once, while its own page is on the way. The path alone would be late:
  // it changes together with the page.
  const leftForNew = savedId !== null && !seedFromUrl && (newChatChosen || pathname === "/chat");
  const deleted = savedId !== null && deletedChats.has(savedId);
  const conversation = leftForNew || deleted ? null : saved.painted;
  const loadError = leftForNew ? null : deleted ? CHAT_UNAVAILABLE_MESSAGE : saved.error;
  // Back to a chat this tab no longer remembers: its page came with no copy, so nothing can paint until it's read.
  if (savedId !== null && !leftForNew && !conversation && !loadError) return <PageSkeleton path={pathname} />;
  const key = `${conversation ? conversation.id : `new:${newChatNonce}`}:${viewAsId ?? ""}`;
  return (
    <ChatView
      key={key}
      {...props}
      initialConversation={conversation}
      loadError={loadError}
      stored={conversation ? saved.stored : null}
      onStarted={onStarted}
      onExitViewAs={() => {
        setDismissedViewAs(viewAsParam);
        writeAddress(() => {
          // A page that arrived meanwhile without it has already ended View as.
          if (new URLSearchParams(window.location.search).get("viewAs") !== viewAsParam) return;
          window.history.replaceState(null, "", window.location.pathname);
          newChat();
        });
      }}
      scopeDocumentId={scopeDocumentId}
      seedFromUrl={seedFromUrl}
      viewAsId={viewAsId}
    />
  );
}

const NO_STORE = () => () => {};
const noFile = () => null;

type PanelState = { open: boolean; turnId: string | null };

type ReaderState = {
  documentId: string;
  /** Citation the reader opened for. Null when opened from search. */
  n: number | null;
  turnId: string | null;
  title: string;
  status: "loading" | "ready" | "missing" | "failed" | "signed_out";
  view: ReaderDocumentView | null;
  activeN: number | null;
  /** Counts the moves within the open document, so picking the same citation again goes back to it. */
  visit: number;
  /** A section heading to open at: search's, or the cited passage's. */
  section: string | null;
  /** Filling the stage up to the rail. */
  expanded: boolean;
};

function loadingReader(
  documentId: string,
  n: number | null,
  turnId: string | null,
  title: string,
  section: string | null = null,
): ReaderState {
  return { documentId, n, turnId, title, status: "loading", view: null, activeN: n, visit: 0, section, expanded: false };
}

const EMPTY_READER: ReaderDocumentView = {
  title: "",
  version: "",
  effective: "",
  reviewBy: "",
  reviewOverdue: false,
  readableBy: { label: "", everyone: false },
  owner: "",
  fileName: "",
  sections: [],
};

/** The turn a passage link means: the answer it names, else (older links) the latest with evidence. */
function linkedTurnOf(turns: ChatTurnState[], message: string | null | undefined): ChatTurnState | null {
  const evidence = turns.filter(hasEvidence);
  return (message ? evidence.find((turn) => messageIdOf(turn) === message) : evidence.at(-1)) ?? null;
}

function hasEvidence(turn: ChatTurnState): boolean {
  return (
    turn.answer !== null &&
    turn.answer.structuredAnswer.answerType === "grounded" &&
    turn.answer.retrieval.results.length > 0
  );
}

/**
 * Whether a question that failed was asked again further down, about the same document or about every one. The same words
 * about another document are another question.
 */
function askedAgain(turns: ChatTurnState[], turn: ChatTurnState): boolean {
  if (turn.answer) return false;
  return turns.slice(turns.indexOf(turn) + 1).some(
    (later) =>
      later.question === turn.question &&
      !later.scopeHidden &&
      (!later.scopeDocumentId || later.scopeDocumentId === turn.scopeDocumentId),
  );
}

const NO_SUGGESTIONS: SuggestionView[] = [];

/** The starter questions: given ones at once, promised ones when they arrive (none until then, or if it fails). */
function useSuggestions(source: SuggestionView[] | Promise<SuggestionView[]>): SuggestionView[] {
  const [resolved, setResolved] = useState(NO_SUGGESTIONS);
  useEffect(() => {
    if (Array.isArray(source)) return;
    let current = true;
    source.then(
      (list) => {
        if (current) setResolved(list);
      },
      (error: unknown) => console.error("chat_suggestions_failed", error),
    );
    return () => {
      current = false;
    };
  }, [source]);
  return Array.isArray(source) ? source : resolved;
}

function ChatView({
  askAction: post = postTurn,
  cancelAction,
  actions = {},
  initialConversation = null,
  loadError = null,
  dictation = false,
  scopeDocumentId,
  suggestions: suggestionSource = NO_SUGGESTIONS,
  turnView: TurnView = AssistantTurn,
  viewAsId,
  seedFromUrl,
  stored,
  onStarted,
  onExitViewAs,
}: ChatViewProps & {
  scopeDocumentId: string | null;
  viewAsId: string | null;
  seedFromUrl: boolean;
  /** What Brain has stored for a chat painted from memory, once it was read again. */
  stored: ConversationView | null;
  /** The blank page's chat got its id, and its address is about to follow. */
  onStarted: (id: string) => void;
  onExitViewAs: () => void;
}) {
  const shell = useShell();
  const questionField = useRef<QuestionField>(null);
  const fillField = useCallback<QuestionField["edit"]>((...draft) => questionField.current?.edit(...draft), []);
  const searchParams = useSearchParams();
  const pathname = usePathname();
  const { switching, heldQuestion, holdQuestion } = shell;
  const writeAddress = useAddressWrite(switching);
  const isAdmin = shell.identity?.isAdmin === true;
  const readable = shell.identity?.readableDocumentCount ?? 0;
  const suggestions = useSuggestions(suggestionSource);
  const { showToast } = shell;
  const dictationOption = useMemo<DictationOption | undefined>(
    () =>
      dictation
        ? {
            notify: (text) => showToast({ key: "dictation", text }),
            // In View as the list would be the admin's own, so it isn't used for the person viewed as.
            ...(viewAsId === null && { prepare: () => void loadTitles(), titles: knownTitles }),
          }
        : undefined,
    [dictation, showToast, viewAsId],
  );
  // Safari has no requestIdleCallback.
  useEffect(() => {
    if (window.requestIdleCallback) window.requestIdleCallback(() => void warmLateParts(), { timeout: 2000 });
    else setTimeout(() => void warmLateParts(), 200);
  }, []);
  // The Library's "Ask about this" scopes a new chat's first question to one document, until it's dropped.
  const [droppedScope, setDroppedScope] = useState<string | null>(null);
  const scoped = scopeDocumentId !== droppedScope ? scopeDocumentId : null;
  // The document picked in the composer for the next question, in any chat. A scope in the address is newer than a
  // pick left in the draft, and picking drops the scope, so there's one at a time.
  const [picked, setPicked] = useState<AboutDocument | null>(() =>
    viewAsId || scopeDocumentId ? null : (draftAbout(initialConversation?.id ?? NEW_CHAT) ?? null),
  );

  const mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);

  // Asked, retried or stopped in this view: its running turn is newer than what the reread found.
  const acted = useRef(false);
  /** What the last question was about, with its title. */
  const lastAbout = useRef<AboutDocument | null>(null);
  const putBackRef = useRef<typeof putBack>(() => undefined);
  const askAction = useCallback<AskAction>(
    async (input) => {
      acted.current = true;
      const asked = lastAbout.current;
      try {
        const result = await post(input);
        // Brain stored nothing of it, so it's this chat's unsent question again, also once the person has left.
        if (!result.ok && result.error.limit && !input.assumePrincipalId && !input.retryOfMessageId && !input.repeatOfMessageId) {
          const id = input.scopeDocumentId;
          const unsent = { text: input.question, about: id ? (asked?.id === id ? asked : { id }) : undefined };
          const key = input.conversationId ?? NEW_CHAT;
          if (questionField.current) putBackRef.current(unsent);
          else writeDraft(key, unsentThen(unsent.text, readDraft(key)), undefined, draftAbout(key) ?? unsent.about);
        }
        return result;
      } finally {
        markPagesChanged();
      }
    },
    [post],
  );
  // The chat Brain made for a new chat's first question, known before its answer arrives.
  const [startedId, setStartedId] = useState<string | null>(null);

  // Its stored name, for a chat too old for the rail's list: it may have been renamed.
  const savedTitle = stored?.title ?? initialConversation?.title;

  // Only while an admin has files in chats on, and never in View as. Off, nothing here loads or asks for anything.
  const filesOn = shell.chatFiles && viewAsId === null;
  const { code, load: loadFiles } = useChatFiles(filesOn);
  const files = code === "failed" ? null : code;

  const chat = useChatTurn({
    askAction,
    cancelAction,
    loadConversation: actions.loadConversation,
    initialTurns: initialConversation?.turns ?? [],
    initialConversationId: initialConversation?.id ?? null,
    scopeDocumentId: scoped,
    initialRunning: viewAsId ? null : (initialConversation?.running ?? null),
    assumePrincipalId: viewAsId,
    onConversationChange: (id, turns) =>
      shell.upsertConversation(id, savedTitle ?? deriveConversationTitle(turns[0]?.question ?? "")),
    // The run's first step names a new chat's id: the rail lists it (with its answering dot) and the URL moves
    // while the answer is still being written, so a reload reattaches to it.
    onConversationStarted: (id, question) => {
      shell.upsertConversation(id, deriveConversationTitle(question));
      setStartedId(id);
      moveTo(id);
    },
    onOtherChat: (id, question) => {
      shell.upsertConversation(id, deriveConversationTitle(question));
      shell.navigate(`/chat/${id}`);
    },
    onLeftEnded: (requestId, id) => {
      const lost = files?.arrive(requestId, id);
      if (lost) showToast({ key: "chat-file", text: `${lost} wasn't added: the chat it was for couldn't be found. Add it again.`, tone: "error" });
    },
    onNavigate: (id) => moveTo(id),
  });
  const { turns, patchTurn, pendingRequestId, settle } = chat;

  // Settle on the stored chat, once. While an answer asked here is running it waits: the stored copy may already
  // have that answer, which would then show twice.
  const settled = useRef<ConversationView | null>(null);
  const waiting = chat.pendingQuestion !== null;
  useEffect(() => {
    if (!stored || settled.current === stored || (acted.current && waiting)) return;
    settled.current = stored;
    settle(stored, !acted.current);
  }, [settle, stored, waiting]);

  // Remember what's on screen for the next visit. View as is never remembered.
  const chatId = chat.conversationId ?? startedId;
  const { running } = chat;
  useEffect(() => {
    if (!chatId || viewAsId) return;
    if (turns.length > 0 || running) rememberChat({ id: chatId, title: savedTitle, turns, running });
  }, [chatId, running, savedTitle, turns, viewAsId]);

  function moveTo(id: string) {
    writeAddress(() => {
      const path = `/chat/${id}`;
      if (window.location.pathname === path) return;
      onStarted(id);
      // Keep the query string: it carries the open evidence panel. The scope was the first question's alone.
      const params = new URLSearchParams(window.location.search);
      params.delete("scope");
      const query = params.toString();
      window.history.replaceState(null, "", `${path}${query ? `?${query}` : ""}`);
    });
  }

  const draftKey = viewAsId ? null : (chatId ?? NEW_CHAT);
  const shownPending = chat.pendingQuestion ?? (chat.conversationId === null ? (heldQuestion?.text ?? null) : null);
  // Also after a first question that failed before Brain stored it: the next one is still about the document.
  const firstAbout = scoped !== null && chat.conversationId === null && !shownPending ? { id: scoped } : null;
  const about: AboutDocument | null = firstAbout ?? picked;

  // --- the chat's own file ---------------------------------------------------
  const fileKey = filesOn ? draftKey : null;
  const file = useSyncExternalStore(
    files ? files.subscribe : NO_STORE,
    () => (files && fileKey ? files.read(fileKey) : null),
    noFile,
  );
  const fileId = file?.state === "ready" && !file.removing ? file.id : null;
  // A saved chat's file isn't known until its code is here and Brain has said.
  const fileUnknown = filesOn && code !== "failed" && fileKey !== NEW_CHAT && (!file || file.state === "checking");
  // The blank chat gets its id while its first question runs: its file goes along, before the next paint.
  const fileKeptFor = useRef(fileKey);
  useLayoutEffect(() => {
    const before = fileKeptFor.current;
    fileKeptFor.current = fileKey;
    if (files && fileKey && before === NEW_CHAT && fileKey !== before) files.move(NEW_CHAT, fileKey);
  }, [fileKey, files]);
  useEffect(() => {
    if (!files || !fileKey) return;
    const look = () => files.open(fileKey, fileKey === NEW_CHAT ? null : fileKey);
    look();
    // Another tab may have changed it.
    window.addEventListener("focus", look);
    return () => {
      window.removeEventListener("focus", look);
      files.leave(NEW_CHAT);
    };
  }, [fileKey, files]);
  // One added while a blank chat's first question runs waits for the chat that question makes.
  useEffect(() => {
    if (fileKey === NEW_CHAT) files?.asking(NEW_CHAT, pendingRequestId);
  }, [fileKey, files, pendingRequestId]);
  // A question whose file is gone says the same of the file shown.
  const goneId = turns.findLast((turn) => turn.errorCode === "FILE_GONE")?.id;
  useEffect(() => {
    if (goneId && files && fileKey) files.recheck(fileKey);
  }, [fileKey, files, goneId]);
  // Another file makes the draft another question: Brain asks a saved question about the file that one had.
  const draftedWith = useRef(fileId);
  useEffect(() => {
    if (draftedWith.current === fileId) return;
    draftedWith.current = fileId;
    if (draftKey) typeDraft(draftKey, readDraft(draftKey));
  }, [draftKey, fileId]);
  /** The failed question that goes out again once the file picked for it is read. */
  const [sendWith, setSendWith] = useState<string | null>(null);
  useEffect(() => {
    if (!sendWith) return;
    if (file?.state === "none" || file?.state === "failed" || file?.offer) {
      // Not the file picked for it, or not yet. The question keeps its own ways on.
      // eslint-disable-next-line react-hooks/set-state-in-effect
      setSendWith(null);
    } else if (fileId && !waiting) {
      setSendWith(null);
      const failed = turns.find(({ id }) => id === sendWith);
      if (failed) askWithFile(failed, fileId);
    }
    // askWithFile is new on each render, and only its turn's end or its file's state may send it.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sendWith, file?.state, file?.offer, fileId, waiting]);

  const filesUnavailable = () => showToast({ key: "chat-file", text: "Files couldn't be loaded. Reload the page and try again.", tone: "error" });

  /** `forTurn`: the failed question that goes out again with this file. */
  function addFiles(added: File[], forTurn?: string, code = files) {
    if (!code) {
      void loadFiles().then((loaded) => (loaded ? newestAdd.current(added, forTurn, loaded) : filesUnavailable()));
      return;
    }
    if (!fileKey) return;
    const taken = code.add(fileKey, fileKey === NEW_CHAT ? null : fileKey, added);
    if (forTurn) setSendWith(taken ? forTurn : null);
    questionField.current?.focus();
  }
  // The blank chat can get its id while the window that picks a file is open: the file is for the chat on screen then.
  const newestAdd = useRef(addFiles);
  useEffect(() => {
    newestAdd.current = addFiles;
  });

  function pickFile(forTurn?: string) {
    const pick = (code: NonNullable<typeof files>) => code.chooseFile((added) => newestAdd.current(added, forTurn));
    if (files) pick(files);
    else void loadFiles().then((loaded) => (loaded ? pick(loaded) : filesUnavailable()));
  }

  /**
   * Once a file is gone, so is what answers quoted from it: the page shows what a reload would. One that was never added
   * has no id, and nothing quoted from it.
   */
  async function afterRemoval(removed: string | null, removal: Promise<boolean>) {
    if (!(await removal) || !removed) return;
    for (const turn of turns) if (turn.file && turn.file.state !== "deleted") patchTurn(turn.id, { file: { state: "deleted" } });
  }

  /** The turn whose document is being checked again. */
  const [checking, setChecking] = useState<string | null>(null);
  /**
   * Goes on with a turn once its document is known. When its access couldn't be checked as the chat was read, it's checked
   * again, so that no wider question is asked unsaid. When it still can't be, the page says so instead.
   */
  function withDocument(turn: ChatTurnState, act: (turn: ChatTurnState) => void) {
    if (turn.scopeHidden !== "unchecked") return act(turn);
    if (checking) return;
    // One that failed before it was stored goes by the turn it stood in for.
    const ids = [messageIdOf(turn), turn.repeatOf, ...(turn.replaces ?? [])];
    setChecking(turn.id);
    void (async () => {
      const loaded = chat.conversationId ? await actions.loadConversation?.(chat.conversationId).catch(() => null) : null;
      if (!mounted.current) return;
      setChecking(null);
      const stored = loaded?.ok ? loaded.data.turns.find(({ id }) => ids.includes(id)) : undefined;
      if (!stored || stored.scopeHidden === "unchecked") {
        showToast({ key: "document-check", text: "Couldn't check the document this question was about. Try again in a moment.", tone: "error" });
        return;
      }
      const { scopeDocumentId, scopeHidden, scopeTitle } = stored;
      patchTurn(turn.id, { scopeDocumentId, scopeHidden, scopeTitle });
      act({ ...turn, scopeDocumentId, scopeHidden, scopeTitle });
    })();
  }

  /** Asks a failed question as a new one, about this document or every one (null), with this file or none. */
  function askAnew(turnId: string, scopeDocumentId: string | null, chatFileId: string | null) {
    if (chatFileId && fileKey) files?.markAsked(fileKey);
    void chat.askAnew(turnId, { scopeDocumentId, chatFileId: chatFileId ?? undefined });
  }

  /** The same about the document it had, with this file or none. */
  function askWithFile(failed: ChatTurnState, chatFileId: string | null) {
    withDocument(failed, (turn) => {
      // The card then says that the document is lost, and offers every document.
      if (turn.scopeHidden) patchTurn(turn.id, { errorCode: "NOT_FOUND" });
      else askAnew(turn.id, turn.scopeDocumentId ?? null, chatFileId);
    });
  }

  const askedWithFile = turns.some((turn) => turn.chatFileId === fileId || (turn.file && turn.file.state !== "deleted")) || Boolean(running?.chatFileId);
  // A saved chat may have a file this page can't show or ask about.
  const fileUnreachable = code === "failed" && fileKey !== NEW_CHAT;
  // The chat's file is on its way out, and the offered one goes in after it: by Replace file, or by removing the first.
  const nextFileComes = Boolean(file?.replacing || (file?.removing && file.offer));
  /** The button pressed goes with what it answers, and the caret would go with it. */
  const fromSlot = (act: () => void) => () => {
    act();
    questionField.current?.focus();
  };
  const composerFile: ComposerFile | undefined = filesOn
    ? {
        slot:
          files && fileKey && file ? (
            <files.FileSlot
              fresh={!fileId || !askedWithFile}
              onAgain={fromSlot(() => files.again(fileKey))}
              onDismiss={fromSlot(() => files.dismiss(fileKey))}
              onKeep={fromSlot(() => files.keep(fileKey))}
              onRecheck={fromSlot(() => files.recheck(fileKey))}
              onRemove={fromSlot(() => void afterRemoval(file.id, files.remove(fileKey)))}
              onReplace={fromSlot(() => void afterRemoval(file.id, files.replace(fileKey)))}
              view={file}
            />
          ) : fileUnreachable ? (
            <InputGroupAddon align="block-start" className="cursor-auto flex-wrap gap-x-3 gap-y-1.5 p-0 pr-2 pb-2.5 font-normal select-auto" data-dictation-moves="">
              <p className="m-0 min-w-0 flex-1 basis-48 text-[13px] leading-5 wrap-anywhere text-foreground" role="alert">
                Couldn&apos;t check whether this chat has a file. Until that works, questions go without it.
              </p>
              <Button onClick={() => void loadFiles().then((loaded) => (loaded ? questionField.current?.focus() : filesUnavailable()))} size={32} touch>
                Check again
              </Button>
            </InputGroupAddon>
          ) : null,
        open: fileUnreachable || Boolean(files && file && files.isOpen(file)),
        waits: file?.state === "reading" || nextFileComes ? "Send waits until your file is read." : fileUnknown ? "Send waits while this chat is checked for a file." : null,
        onPaste: (added) => addFiles(added),
      }
    : undefined;

  function dropScope() {
    setDroppedScope(scopeDocumentId);
    writeAddress(() => {
      const params = new URLSearchParams(window.location.search);
      // Another document's page may have arrived meanwhile.
      if (params.get("scope") !== scopeDocumentId) return;
      params.delete("scope");
      const next = params.toString();
      window.history.replaceState(null, "", `${window.location.pathname}${next ? `?${next}` : ""}`);
    });
  }

  /** What the next question is about: a picked document, or none for every document. */
  function askAbout(next: AboutDocument | null) {
    if (scoped) dropScope();
    setPicked(next);
    // Without `repeatOf`: Brain asks a repeated question about its own document and would ignore this one.
    if (draftKey) writeDraft(draftKey, readDraft(draftKey), undefined, next ?? undefined);
  }

  function editQuestion(shown: ChatTurnState) {
    // As Brain picks it: a question whose request was answered is asked of every document.
    const every = shown.requestOutcome?.outcome === "answered" && !shown.requestOutcome.refusedAgain;
    if (every) return putInField(shown, true);
    const draft = () => draftKey && JSON.stringify([readDraft(draftKey), draftAbout(draftKey)]);
    const before = draft();
    withDocument(shown, (turn) => {
      if (draft() === before) return putInField(turn, false);
      showToast({ key: "document-check", text: "You started another question, so this one wasn't put back. Press Edit question again to use it." });
    });
  }

  function putInField(turn: ChatTurnState, every: boolean) {
    const own = turn.scopeDocumentId && !every ? { id: turn.scopeDocumentId } : null;
    setPicked(own);
    // The saved question would still be about a document the person can't read: it's a new one, about every document.
    // Nor would it be about the file shown now, unless that's the one it had.
    const had = turn.file && turn.file.state !== "deleted" ? (turn.chatFileId ?? fileId) : null;
    const repeatOf = (turn.scopeHidden && !every) || had !== fileId || turn.file?.state === "deleted" ? null : messageIdOf(turn);
    fillField(turn.question, repeatOf ?? undefined, own ?? undefined);
  }

  function send(question: string, repeatOf?: string) {
    // The document is this question's alone.
    if (picked) {
      setPicked(null);
      if (draftKey) writeDraft(draftKey, readDraft(draftKey));
    }
    ask(question, repeatOf, about);
  }

  function ask(question: string, repeatOf: string | undefined, asked: AboutDocument | null) {
    // The blank chat's own page isn't here yet: it asks the question.
    if (switching && shell.newChatChosen && chat.conversationId === null) {
      // A document in the address is in the page on its way too.
      holdQuestion(question, picked && asked === picked ? picked : undefined);
      return;
    }
    if (fileId && fileKey) files?.markAsked(fileKey);
    lastAbout.current = asked;
    // One a daily limit put back in the field goes out in its own place.
    const refused = turns.findLast((turn) => turn.limit && isNewQuestion(turn) && turn.question === question);
    void chat.submit(question, { replaceTurnId: refused?.id, repeatOf, scopeDocumentId: asked?.id, chatFileId: fileId ?? undefined });
    // View as has no chat to move to, which would end it.
    if (viewAsId && scoped) dropScope();
  }

  function putBack({ text, about: held }: { text: string; about?: AboutDocument }) {
    questionField.current?.putBack(text);
    // Not in View as, which offers no pick.
    if (held && !picked && !viewAsId) askAbout(held);
  }
  useEffect(() => {
    putBackRef.current = putBack;
  });

  function retry(turn: ChatTurnState) {
    // It was put back in the field, and goes out from here instead.
    if (turn.limit && draftKey && readDraft(draftKey) === turn.question) {
      setPicked(null);
      fillField("");
    }
    void chat.retryTurn(turn.id);
  }
  const taken = useRef(false);
  useEffect(() => {
    if (heldQuestion === null) taken.current = false;
    if (heldQuestion === null || taken.current || switching || pathname !== "/chat") return;
    taken.current = true;
    holdQuestion(null);
    const meant = new URLSearchParams(heldQuestion.to.split("?")[1]);
    if (meant.get("scope") === scopeDocumentId && meant.get("viewAs") === viewAsId) ask(heldQuestion.text, undefined, heldQuestion.about ?? null);
    // Follows the page that landed, once per held question.
    else putBack(heldQuestion);
  });

  // --- evidence panel ------------------------------------------------------
  const [initialUrl] = useState(() => parseEvidenceUrl(searchParams ?? new URLSearchParams()));
  // The answer a deep link's citation belongs to.
  const [initialTurn] = useState(() =>
    seedFromUrl && initialUrl.doc && initialUrl.c !== null ? linkedTurnOf(turns, initialUrl.m) : null,
  );
  const [panel, setPanel] = useState<PanelState>(() => ({
    open: seedFromUrl && (initialUrl.evidence || initialUrl.doc !== null),
    turnId: initialTurn?.id ?? null,
  }));
  const [reader, setReader] = useState<ReaderState | null>(() =>
    seedFromUrl && initialUrl.doc ? loadingReader(initialUrl.doc, initialUrl.c, initialTurn?.id ?? null, "", initialUrl.section ?? null) : null,
  );
  const readerSeq = useRef(0);
  // Titles of documents the reader has loaded: the scope chip keeps its title after the reader closes.
  const [titles, setTitles] = useState<Record<string, string>>({});

  const evidenceTurns = useMemo(() => turns.filter(hasEvidence), [turns]);
  const panelTurn =
    evidenceTurns.find((turn) => turn.id === panel.turnId) ?? evidenceTurns[evidenceTurns.length - 1] ?? null;
  const panelAnswer = panelTurn?.answer ?? null;

  const fetchReader = useCallback(
    async (seq: number, documentId: string, n: number | null, turn: ChatTurnState | null) => {
      const display = turn?.answer ? displayNumbers(turn.answer) : undefined;
      const messageId = turn ? messageIdOf(turn) : null;
      const load = actions.loadDocument;
      const failed: ActionResult<DocumentResponse> = {
        ok: false,
        error: { code: "INTERNAL_ERROR", message: "The document could not be loaded.", retryable: true },
      };
      const loaded = await Promise.all([
        load
          ? load({
              documentId,
              ...(messageId && n !== null ? { messageId, citation: `[${n}]` } : {}),
            })
          : failed,
        import("./reader-view"),
      ]).catch((error: unknown) => {
        console.error("document_load_rejected", error);
        return null;
      });
      if (seq !== readerSeq.current) return;
      const [result, reading] = loaded ?? [failed, null];
      if (!result.ok || !reading) {
        const code = result.ok ? null : result.error.code;
        const status = code === "NOT_FOUND" ? "missing" : code === "AUTH_REQUIRED" ? "signed_out" : "failed";
        setReader((current) => (current ? { ...current, status } : current));
        return;
      }
      const { view, activeN } = reading.readerFromDocument(result.data, display);
      setTitles((current) => (current[documentId] === view.title ? current : { ...current, [documentId]: view.title }));
      setReader((current) =>
        current ? { ...current, status: "ready", view, title: view.title, activeN: current.activeN ?? activeN ?? current.n } : current,
      );
    },
    [actions.loadDocument],
  );

  const openDocument = useCallback(
    (documentId: string, n: number | null, turn: ChatTurnState | null, title: string, section: string | null = null) => {
      readerSeq.current += 1;
      setReader(loadingReader(documentId, n, turn?.id ?? null, title, section));
      void fetchReader(readerSeq.current, documentId, n, turn);
    },
    [fetchReader],
  );

  // Deep links: ?evidence=...&doc=<id>&c=<n> and ?doc=<id> from search. The
  // reader starts in its loading state; this only fetches the document.
  const deepLinked = useRef(false);
  useEffect(() => {
    if (deepLinked.current || !seedFromUrl || !initialUrl.doc) return;
    deepLinked.current = true;
    readerSeq.current += 1;
    void fetchReader(readerSeq.current, initialUrl.doc, initialUrl.c, initialTurn);
  }, [fetchReader, initialUrl, initialTurn, seedFromUrl]);

  // A doc link that arrives while the chat is mounted (Cmd+K on /chat) changes
  // the search params without remounting, so follow it here. Our own URL
  // writes below land in the same params; the key and the open reader screen
  // those out.
  const urlDoc = searchParams?.get("doc") || null;
  const urlC = searchParams?.get("c") || null;
  const urlSection = searchParams?.get("section") || null;
  const urlMessage = searchParams?.get("m") || null;
  const handledDoc = useRef<string | null>(
    initialUrl.doc ? `${initialUrl.doc}|${initialUrl.c ?? ""}|${initialUrl.section ?? ""}` : null,
  );
  const readerDocumentId = reader?.documentId ?? null;
  const readerSection = reader && reader.activeN === null ? reader.section : null;
  useEffect(() => {
    const key = urlDoc ? `${urlDoc}|${urlC ?? ""}|${urlSection ?? ""}` : null;
    if (key === handledDoc.current) return;
    handledDoc.current = key;
    if (!urlDoc) return;
    const parsed = parseEvidenceUrl(
      new URLSearchParams({ doc: urlDoc, ...(urlC ? { c: urlC } : {}), ...(urlSection ? { section: urlSection } : {}) }),
    );
    if (urlDoc === readerDocumentId) {
      // The same document at another section (search): move the open reader there. With a citation it's our own write.
      if (parsed.c === null && parsed.section && parsed.section !== readerSection) {
        // eslint-disable-next-line react-hooks/set-state-in-effect
        setReader((current) =>
          current ? { ...current, n: null, activeN: null, visit: current.visit + 1, section: parsed.section ?? null } : current,
        );
      }
      return;
    }
    if (!parsed.doc) return;
    const linkedTurn = parsed.c !== null ? linkedTurnOf(turns, urlMessage) : null;
    readerSeq.current += 1;
    // Follows the URL, an external system, once per change of the doc link.
    setPanel((current) => ({ open: true, turnId: linkedTurn?.id ?? current.turnId }));
    setReader(loadingReader(parsed.doc, parsed.c, linkedTurn?.id ?? null, "", parsed.section ?? null));
    void fetchReader(readerSeq.current, parsed.doc, parsed.c, linkedTurn);
  }, [urlDoc, urlC, urlSection, urlMessage, readerDocumentId, readerSection, fetchReader, turns]);

  // View as: the chip names the document only from a read that also passed for the person viewed as. Titles the
  // reader loaded don't count: those were read with the admin's own rights.
  const [viewedTitle, setViewedTitle] = useState<{ documentId: string; title: string } | null>(null);

  // A scoped new chat opens its document beside it. The scope can arrive after mount (Ask about this from the
  // reader starts a new chat, then navigates), so this follows the prop, once per document. Below 1200px the reader
  // would be a sheet over the question field, so only the document's title is read, for the chip.
  const loadDocument = actions.loadDocument;
  const openedScope = useRef<string | null>(null);
  const hasTurns = turns.length > 0;
  useEffect(() => {
    if (!scoped || openedScope.current === scoped || hasTurns) return;
    openedScope.current = scoped;
    // View as asks as someone else, but the reader would load with the admin's own rights: it isn't opened for them.
    // Only the title is read, and only if they can read the document too.
    if (viewAsId) {
      void loadDocument?.({ documentId: scoped, viewAs: viewAsId })
        .catch((error: unknown) => {
          console.error("document_load_rejected", error);
          return null;
        })
        .then((result) => {
          if (result?.ok) setViewedTitle({ documentId: scoped, title: result.data.title });
          else if (result?.error.code !== "NOT_FOUND") {
            showToast({ key: "scope-document", text: "The document could not be loaded", tone: "error" });
          }
        });
      return;
    }
    if (readerDocumentId === scoped) return;
    // Asked here, not of the shell: on a full load its value is still the server's when this first runs.
    if (window.matchMedia?.("(max-width: 1199px)").matches) {
      void loadDocument?.({ documentId: scoped })
        .catch((error: unknown) => {
          console.error("document_load_rejected", error);
          return null;
        })
        .then((result) => {
          if (result?.ok) {
            setTitles((current) => ({ ...current, [scoped]: result.data.title }));
            return;
          }
          const missing = result?.error.code === "NOT_FOUND";
          const text = missing ? "This document isn't available" : "The document could not be loaded";
          showToast({ key: "scope-document", text, tone: "error" });
        });
      return;
    }
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setPanel((current) => ({ ...current, open: true }));
    openDocument(scoped, null, null, "");
  }, [scoped, viewAsId, hasTurns, readerDocumentId, openDocument, loadDocument, showToast]);

  // A document known by its id alone (Edit question, a request asked again) gets its name from the list of documents
  // this person can read now. One that isn't there stays "this document".
  const unnamed = !viewAsId && picked && !picked.title && !titles[picked.id] ? picked.id : null;
  useEffect(() => {
    if (!unnamed) return;
    readDocuments().then(
      (documents) => {
        const found = documents.find(({ id }) => id === unnamed);
        if (found) setTitles((current) => ({ ...current, [unnamed]: found.title }));
      },
      (error: unknown) => console.error("document_title_failed", error),
    );
  }, [unnamed]);
  // Asking about a document from elsewhere takes the place of one left in the draft.
  const fromAddress = firstAbout !== null;
  useEffect(() => {
    if (fromAddress && draftKey) writeDraft(draftKey, readDraft(draftKey));
  }, [draftKey, fromAddress]);

  // The panel state lives in the URL without navigating. While a page is on its way the address is still the one being
  // left, and this write would cancel it (Ask about this from an open reader): it waits.
  const readerTurn = reader?.turnId ? turns.find((turn) => turn.id === reader.turnId) : undefined;
  const readerMessage = readerTurn ? messageIdOf(readerTurn) : null;
  // A citation with a highlight is its own place in the document; without one, the section is what a reload opens at.
  const highlighted = reader?.view?.sections.some((section) => section.marks.some((mark) => mark.citation === reader.activeN));
  useEffect(() => {
    if (switching) return;
    const next = applyEvidenceUrl(window.location.search, {
      evidence: panel.open,
      doc: panel.open && reader ? reader.documentId : null,
      c: panel.open && reader?.activeN ? reader.activeN : null,
      section: panel.open && reader && !highlighted ? reader.section : null,
      m: panel.open && reader?.activeN ? readerMessage : null,
    });
    const target = `${window.location.pathname}${next ? `?${next}` : ""}`;
    if (target !== `${window.location.pathname}${window.location.search}`) {
      window.history.replaceState(null, "", target);
    }
  }, [highlighted, panel.open, reader, readerMessage, switching]);

  // A new answer takes over an open panel, but not a document that belongs to no answer (Ask about this, search):
  // the person is reading it, and the answer's evidence is one click away.
  const lastEvidenceId = evidenceTurns[evidenceTurns.length - 1]?.id ?? null;
  const seenEvidenceId = useRef(lastEvidenceId);
  useEffect(() => {
    if (lastEvidenceId === seenEvidenceId.current) return;
    seenEvidenceId.current = lastEvidenceId;
    setPanel((current) => (current.open ? { ...current, turnId: lastEvidenceId } : current));
    setReader((current) => (current && current.turnId === null ? current : null));
  }, [lastEvidenceId]);

  function closePanel() {
    setPanel((current) => ({ ...current, open: false }));
    setReader(null);
  }

  function openEvidenceFor(turnId: string) {
    setPanel((current) => {
      if (!current.open) return { open: true, turnId };
      return current.turnId === turnId ? current : { ...current, turnId };
    });
    // A reader opened from search (no turn) belongs to no turn, so it stays.
    setReader((current) => (current && current.turnId !== null && current.turnId !== turnId ? null : current));
  }

  /** A turn's Evidence button: opens the evidence panel on that turn, or closes it when it's already showing it. */
  function toggleEvidence(turnId: string) {
    if (panel.open && !reader && panelTurn?.id === turnId) {
      closePanel();
      return;
    }
    setPanel({ open: true, turnId });
    setReader(null);
  }

  /** Any citation (the answer's numbers, its sources, the evidence cards, the reader's margin) opens the reader there. */
  const openCitation = useCallback(
    (key: CitationKey) => {
      const turn = key.turnId ? turns.find((candidate) => candidate.id === key.turnId) : null;
      const answer = turn && hasEvidence(turn) ? turn.answer : null;
      if (!turn || !answer) return;
      const documentId = documentIdForCitation(answer, key.n);
      if (!documentId) return;
      setPanel({ open: true, turnId: turn.id });
      const cited = citedPassages(answer).find((passage) => passage.n === key.n);
      // Where to open when the answer's sentences weren't found in the passage, so it has no span to go to.
      const citedSection = cited?.section ?? null;
      // The reader already shows this document for this answer with its spans (or is loading them): only move. One
      // opened from Also read came without spans, so it loads again for the citation.
      const hasSpans = reader?.n !== null || (reader?.view?.sections.some((section) => section.marks.length > 0) ?? false);
      if (reader && reader.turnId === turn.id && reader.documentId === documentId && hasSpans) {
        setReader({ ...reader, n: key.n, activeN: key.n, visit: reader.visit + 1, section: citedSection });
        return;
      }
      openDocument(documentId, key.n, turn, cited?.document ?? "", citedSection);
    },
    [turns, reader, openDocument],
  );

  const previewCitation = useCallback(
    (key: CitationKey): CitationPreview | null => {
      const turn = key.turnId ? turns.find((candidate) => candidate.id === key.turnId) : null;
      const answer = turn && hasEvidence(turn) ? turn.answer : null;
      const passage = answer ? citedPassages(answer).find((candidate) => candidate.n === key.n) : null;
      return passage ?? null;
    },
    [turns],
  );

  async function copyReaderLink() {
    try {
      await navigator.clipboard.writeText(window.location.href);
      shell.showToast({ key: "reader-link", text: "Link copied." });
    } catch {
      shell.showToast({ key: "reader-link", text: "Couldn't copy the link." });
    }
  }

  // --- per-turn actions ----------------------------------------------------
  const [actionErrors, setActionErrors] = useState<Record<string, string>>({});
  const feedbackSaves = useRef(new Map<string, FeedbackSave>());
  const setActionError = useCallback((turnId: string, message: string | null) => {
    setActionErrors((current) => {
      const next = { ...current };
      if (message) next[turnId] = message;
      else delete next[turnId];
      return next;
    });
  }, []);

  /** Each turn's element: Copy reads the answer as it's drawn. */
  const turnItems = useRef(new Map<string, HTMLElement>());

  /** Whether the answer reached the clipboard: Copy shows its check only then. */
  async function copy(turn: ChatTurnState): Promise<boolean> {
    try {
      const shown = turnItems.current.get(turn.id);
      if (!shown || !turn.answer) throw new Error("No answer on screen to copy.");
      // Not in the first load; warmLateParts brings it once the chat is idle.
      const { answerCopy } = await import("./answer-copy");
      await navigator.clipboard.writeText(answerCopy(shown, sourceRefs(turn.answer)));
      setActionError(turn.id, null);
      return true;
    } catch {
      setActionError(turn.id, "The answer could not be copied.");
      return false;
    }
  }

  /**
   * One save at a time per answer, so quick clicks end with the last choice stored: a click during a save only changes
   * what goes next. A failed save shows the vote that is stored.
   */
  async function sendFeedback(turn: ChatTurnState, value: FeedbackValue | null, reason: FeedbackReason | null) {
    const id = messageIdOf(turn);
    if (!id || !actions.setFeedback) return;
    patchTurn(turn.id, { feedback: value, feedbackReason: reason });
    const waiting = feedbackSaves.current.get(id);
    if (waiting) {
      waiting.wanted = { value, reason };
      return;
    }
    const save: FeedbackSave = { wanted: { value, reason } };
    feedbackSaves.current.set(id, save);
    let stored: Vote = { value: turn.feedback ?? null, reason: turn.feedbackReason ?? null };
    let sending: Vote;
    let saved: boolean;
    do {
      sending = save.wanted;
      const result = await actions.setFeedback(id, sending.value, sending.reason).catch(() => null);
      saved = result?.ok === true;
      if (saved) {
        stored = sending;
        markPagesChanged();
      }
    } while (save.wanted !== sending);
    feedbackSaves.current.delete(id);
    if (!saved) patchTurn(turn.id, { feedback: stored.value, feedbackReason: stored.reason });
    setActionError(turn.id, saved ? null : "Your feedback could not be saved.");
  }

  async function requestDocument(turn: ChatTurnState) {
    const id = messageIdOf(turn);
    if (!id || !actions.requestDocument) return;
    const result = await actions.requestDocument(id).catch(() => null);
    if (!result || !result.ok) {
      setActionError(turn.id, "The request could not be sent.");
      return;
    }
    markPagesChanged();
    // An admin may have resolved the request since this refusal was read: then the outcome shows, not a new request.
    const { data } = result;
    patchTurn(
      turn.id,
      data.requested
        ? { documentRequested: true, requestOutcome: undefined }
        : { documentRequested: false, requestOutcome: { outcome: data.outcome, refusedAgain: false } },
    );
    setActionError(turn.id, null);
  }

  // --- approvals -----------------------------------------------------------
  const [busyApprovals, setBusyApprovals] = useState<Set<string>>(new Set());

  const [now, setNow] = useState(() => Date.now());
  const hasPendingApproval = turns.some((turn) => turn.approval?.state === "pending");
  const watchesClock = turns.some((turn) => turn.limit) || hasPendingApproval;
  useEffect(() => {
    if (!watchesClock) return;
    const tick = () => setNow(Date.now());
    // At once too: the clock stood still until now.
    const first = setTimeout(tick, 0);
    const timer = setInterval(tick, 15_000);
    return () => {
      clearTimeout(first);
      clearInterval(timer);
    };
  }, [watchesClock]);

  async function decide(turn: ChatTurnState, decision: "approve" | "reject") {
    const approval = turn.approval;
    const assistantId = messageIdOf(turn);
    if (!approval || !assistantId || !actions.startApproval || !actions.decideApproval) return;
    setBusyApprovals((current) => new Set(current).add(turn.id));
    setActionError(turn.id, null);
    const finish = () => {
      if (mounted.current) {
        setBusyApprovals((current) => {
          const next = new Set(current);
          next.delete(turn.id);
          return next;
        });
      }
    };
    try {
      const started = await actions.startApproval(approval.runId);
      if (!started.ok) {
        setActionError(turn.id, "The approval could not be started.");
        return;
      }
      const decided = await actions.decideApproval({
        workflowId: started.data.workflowId,
        decision,
        binding: started.data.binding,
      });
      if (!decided.ok) {
        setActionError(turn.id, "The decision could not be recorded.");
        return;
      }
      markPagesChanged();
      for (let attempt = 0; attempt < APPROVAL_POLL_TRIES; attempt += 1) {
        await new Promise((resolve) => setTimeout(resolve, APPROVAL_POLL_MS));
        if (!mounted.current) return;
        const conversationId = chat.conversationId;
        const loaded = conversationId && actions.loadConversation
          ? await actions.loadConversation(conversationId).catch(() => null)
          : null;
        const stored = loaded?.ok ? loaded.data.turns.find((candidate) => candidate.id === assistantId) : undefined;
        // Approved is not the end: the ticket is made by the resume that
        // follows. Stop on denied, expired, or approved with its ticket.
        if (
          stored?.approval &&
          stored.approval.state !== "pending" &&
          !(stored.approval.state === "approved" && !stored.approval.ticket)
        ) {
          patchTurn(turn.id, { approval: stored.approval });
          return;
        }
      }
      setActionError(turn.id, "The approval is still processing. Reload in a moment to see the result.");
    } catch {
      setActionError(turn.id, "The decision could not be recorded.");
    } finally {
      finish();
    }
  }

  // --- view as -------------------------------------------------------------
  // Brain's word on who it is, once it has answered. Before that, the person picked on People.
  const viewed = [...turns].reverse().find((turn) => turn.assumedPerson)?.assumedPerson ?? viewedPerson(viewAsId);

  const title = turns[0]
    ? (shell.conversations.find((conversation) => conversation.id === chat.conversationId)?.title ??
      savedTitle ??
      deriveConversationTitle(turns[0].question))
    : "";
  const placeholder = viewed
    ? `Ask as ${viewed.displayName}`
    : about
      ? "Ask about this document"
      : turns.length > 0 || shownPending
        ? "Ask a follow-up"
        : "Ask a question";

  if (loadError) {
    return <WorkspaceLoadError message={loadError} />;
  }

  const visibleTurns = turns.filter(
    (turn) => !(chat.pendingQuestion && turn.id === chat.retryingTurnId),
  );

  // Expanded only while the panel is docked: a sheet on a narrow window has no room for the details column.
  const readerExpanded = (reader?.expanded ?? false) && shell.panelDocked;
  const readerBody: ReaderDocumentView = reader?.view ?? { ...EMPTY_READER, title: reader?.title ?? "" };

  return (
    <CitationLinkProvider
      current={reader && reader.activeN !== null ? { turnId: reader.turnId, n: reader.activeN } : null}
      onOpen={openCitation}
      preview={previewCitation}
    >
      <ChatWorkspace
        banner={
          // Only an admin can view as someone: for anyone else Brain refuses a hand-typed id, so nothing is claimed.
          viewAsId && (viewed || isAdmin) ? <ViewAsBanner onExit={onExitViewAs} person={viewed} /> : null
        }
        // In View as the count is the admin's own, so it isn't said for the person viewed as.
        dictation={dictationOption}
        // The new chat's own page brings its own composer.
        micOff={shell.newChatComing}
        documents={viewAsId ? undefined : readable}
        field={questionField}
        draftKey={draftKey}
        // In View as the list would be the admin's own, so it isn't offered for the person viewed as.
        documentPick={
          viewAsId
            ? undefined
            : {
                onPick: askAbout,
                onUnavailable: () =>
                  showToast({
                    key: "document-list",
                    text: filesOn ? "The menu couldn't be opened. Try again." : "The list of documents couldn't be opened. Try again.",
                    tone: "error",
                  }),
                ...(filesOn && { onAttach: () => pickFile() }),
              }
        }
        dropArea={files && fileKey && shell.retrievalReady ? <files.DropArea onFiles={(added) => addFiles(added)} /> : undefined}
        file={composerFile}
        hasTurns={visibleTurns.length > 0}
        onOpenKnowledge={() => shell.navigate("/admin/sources")}
        onStop={
          cancelAction
            ? () => {
                if (heldQuestion !== null) {
                  holdQuestion(null);
                  putBack(heldQuestion);
                  return;
                }
                acted.current = true;
                void chat.stop();
              }
            : undefined
        }
        onSubmit={send}
        pendingAt={runningIndex(visibleTurns, running)}
        pendingQuestion={shownPending}
        placeholder={placeholder}
        scope={
          about
            ? {
                title:
                  (viewAsId
                    ? viewedTitle?.documentId === about.id && viewedTitle.title
                    : about.title || titles[about.id] || (reader?.documentId === about.id && reader.title)) || "this document",
                onDrop: () => askAbout(null),
              }
            : undefined
        }
        live={chat.live}
        ready={shell.retrievalReady}
        stopError={chat.stopError}
        startedAt={chat.startedAt}
        stopping={chat.isStopping}
        // Starter questions are about every document: under a scope they would be asked of the one document.
        suggestions={about ? NO_SUGGESTIONS : suggestions}
        title={title}
      >
        {visibleTurns.map((turn) => (
          <MessageScrollerItem
            className="flex flex-col gap-4"
            key={turn.id}
            ref={(item: HTMLDivElement) => {
              const items = turnItems.current;
              items.set(turn.id, item);
              return () => void items.delete(turn.id);
            }}
            onClickCapture={
              hasEvidence(turn)
                ? (event) => {
                    // Only citations open the panel. When it is already open,
                    // any click in a turn points it at that turn.
                    const opener = (event.target as HTMLElement).closest("[data-opens-evidence]");
                    if (opener || panel.open) openEvidenceFor(turn.id);
                  }
                : undefined
            }
          >
            <UserBubble>{turn.question}</UserBubble>
            <CitationScope turnId={turn.id}>
              <TurnView
                actionError={actionErrors[turn.id] ?? null}
                approvalBusy={busyApprovals.has(turn.id)}
                className={turn.id.startsWith("turn_") && turn.answer && !turn.shownEarly?.length ? "rise" : undefined}
                documentsSearched={turn.scopeDocumentId || turn.scopeHidden ? null : (turn.assumedPerson?.readableDocuments ?? readable)}
                evidence={
                  hasEvidence(turn) && turn.answer
                    ? {
                        count: turn.answer.retrieval.results.length,
                        open: panel.open && !reader && panelTurn?.id === turn.id,
                        onToggle: () => toggleEvidence(turn.id),
                      }
                    : undefined
                }
                now={now}
                onApprove={() => void decide(turn, "approve")}
                onCopy={() => copy(turn)}
                onDeny={() => void decide(turn, "reject")}
                onFeedback={(value, reason) => void sendFeedback(turn, value, reason)}
                onOpenTicket={(ticketId) => shell.navigate(`/tickets/${encodeURIComponent(ticketId)}`)}
                onSignIn={SIGN_IN.onClick}
                // It names the answer it repeats: sent unchanged, the question keeps its place, as in Retry. It keeps its
                // document too, unless its request was answered: Brain searches everything then.
                onEditQuestion={() => editQuestion(turn)}
                onRequestDocument={() => void requestDocument(turn)}
                onRetry={() => retry(turn)}
                onAskEveryDocument={() => {
                  if (scoped) dropScope();
                  askAnew(turn.id, null, fileId);
                }}
                onAskWithFile={fileId ? () => askWithFile(turn, fileId) : undefined}
                onAddFile={files ? () => pickFile(turn.id) : undefined}
                onAskWithoutFile={() => askWithFile(turn, null)}
                askedAgain={askedAgain(turns, turn)}
                waitsForFile={sendWith === turn.id && file?.state === "reading"}
                checkingDocument={checking === turn.id}
                retryDisabled={chat.pendingQuestion !== null || checking === turn.id}
                // It belongs to no answer's evidence, so the reader opens it as search does: at the section, no citation.
                onOpenClosest={({ documentId, title, section }) => {
                  setPanel((current) => ({ ...current, open: true }));
                  openDocument(documentId, null, null, title, section);
                }}
                onSearchDocuments={viewAsId ? undefined : () => shell.searchDocuments(turn.question)}
                reveal={turn.id === chat.freshTurnId}
                stored={messageIdOf(turn) !== null}
                turn={turn}
                viewingAs={viewAsId !== null}
              />
            </CitationScope>
          </MessageScrollerItem>
        ))}
      </ChatWorkspace>

      <ShellPanel expanded={readerExpanded} label="Evidence" onClose={closePanel} open={panel.open}>
        <CitationScope turnId={reader ? reader.turnId : (panelTurn?.id ?? null)}>
          {reader ? (
            <DocumentReader
              activeN={reader.activeN}
              doc={readerBody}
              expanded={readerExpanded}
              loading={reader.status === "loading"}
              onActiveChange={(n) => setReader((current) => (current ? { ...current, n, activeN: n, section: null } : current))}
              onAsk={() => {
                // Only the query changes on /chat, which keeps this chat mounted: start a new one first.
                shell.newChat({ pushUrl: false });
                shell.navigate(`/chat?scope=${encodeURIComponent(reader.documentId)}`);
              }}
              onBack={panelTurn ? () => setReader(null) : undefined}
              onClose={closePanel}
              onCopyLink={() => void copyReaderLink()}
              onExpandedChange={
                shell.panelDocked
                  ? (expanded) => setReader((current) => (current ? { ...current, expanded } : current))
                  : undefined
              }
              section={reader.section}
              visit={reader.visit}
              adminDetails={
                isAdmin ? (
                  <ReaderIndex
                    chunkCount={reader.view?.chunkCount}
                    documentId={reader.documentId}
                    generation={reader.turnId ? (panelAnswer?.corpusGenerationId ?? undefined) : undefined}
                    retrievalMode={retrievalModeLabel(reader.turnId && panelAnswer ? retrievalModeOf(panelAnswer) : shell.retrievalMode)}
                  />
                ) : undefined
              }
              unavailable={
                reader.status === "missing"
                  ? "This document isn't available"
                  : reader.status === "failed"
                    ? "The document could not be loaded"
                    : reader.status === "signed_out"
                      ? SESSION_ENDED
                      : undefined
              }
              unavailableAction={
                reader.status === "signed_out"
                  ? SIGN_IN
                  : reader.status === "failed"
                    ? {
                        label: "Retry",
                        onClick: () =>
                          openDocument(reader.documentId, reader.n, turns.find((turn) => turn.id === reader.turnId) ?? null, reader.title, reader.section),
                      }
                    : undefined
              }
            />
          ) : (
            <AnswerEvidence
              answer={panelAnswer}
              isAdmin={isAdmin}
              onClose={closePanel}
              onOpenDocument={(n) => openCitation({ turnId: panelTurn?.id ?? null, n })}
              onOpenRetrieved={(row: RetrievedPassageView) => {
                if (row.documentId) openDocument(row.documentId, null, panelTurn, row.document);
              }}
              retrievalMode={shell.retrievalMode}
            />
          )}
        </CitationScope>
      </ShellPanel>
    </CitationLinkProvider>
  );
}
