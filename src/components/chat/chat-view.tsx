"use client";

import { useRouter, useSearchParams } from "next/navigation";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";

import { ShellPanel, useShell } from "@/components/shell/shell-context";
import { WorkspaceLoadError } from "@/components/shell/workspace-load-error";
import { MessageScrollerItem } from "@/components/ui/message-scroller";
import type { ApprovalBinding } from "@/lib/agent/policy";
import { departmentLabel } from "@/lib/labels";
import { assumedPrincipalFor, loadAssumedPrincipalKey } from "@/lib/chat/assumed-principal";
import type { FeedbackValue, RunningTurnView } from "@/lib/contracts/chat";
import type { EvidenceTab, ReaderDocumentView, SuggestionView } from "@/lib/contracts/chat-view";
import type { DocumentResponse } from "@/lib/contracts/library";
import type { ActionResult } from "@/lib/rag/app-errors";
import { deriveConversationTitle } from "@/lib/rag/chat-history";
import { REAL_STACK_FINGERPRINT } from "@/lib/retrieve/fingerprint";

import { UserBubble, ViewAsBanner } from "./answer";
import {
  citedPassages,
  displayNumbers,
  documentIdForCitation,
  paragraphViews,
  readerFromDocument,
  retrievedPassages,
} from "./answer-view";
import { ChatWorkspace } from "./chat-workspace";
import { AssistantTurn } from "./conversation-turn";
import { CitationLinkProvider, CitationScope, DocumentReader, EvidencePanel } from "./evidence";
import { applyEvidenceUrl, parseEvidenceUrl } from "./evidence-url";
import { postTurn } from "./post-turn";
import { messageIdOf, type ChatTurnState } from "./turn-model";
import {
  useChatTurn,
  type AskAction,
  type CancelAction,
  type LoadConversationAction,
} from "./use-chat-turn";

/** The server actions the chat page calls besides asking and stopping. */
export type ChatActions = {
  setFeedback: (messageId: string, value: FeedbackValue | null) => Promise<ActionResult<null>>;
  requestDocument: (messageId: string) => Promise<ActionResult<null>>;
  loadDocument: (input: {
    documentId: string;
    messageId?: string;
    citation?: string;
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
  initialConversation?: {
    id: string;
    title: string;
    turns: ChatTurnState[];
    /** The newest turn, still running: the page reattaches to it. */
    running?: RunningTurnView | null;
  } | null;
  loadError?: string | null;
  scopeDocumentId?: string | null;
  /** Starter questions, or the promise of them: the page paints first and they join when they arrive. */
  suggestions?: SuggestionView[] | Promise<SuggestionView[]>;
  /** The public demo keeps its sample questions under the answers, so a visitor can always ask another. */
  suggestionsAfterAnswers?: boolean;
};

/**
 * How long Approve and run waits for the run to finish: 15 checks, one second
 * apart. It stops early on denied, expired, or approved with its ticket.
 */
const APPROVAL_POLL_MS = 1000;
const APPROVAL_POLL_TRIES = 15;

const RERANK_FLOOR = REAL_STACK_FINGERPRINT.relevanceFloor;

/**
 * The chat for `/chat` and `/chat/[id]`. After the first answer the URL moves
 * to the conversation with history.replaceState, which Next folds into
 * usePathname without remounting, so the answer never flashes.
 */
export function ChatSession(props: ChatViewProps) {
  const { newChatNonce, newChat } = useShell();
  const searchParams = useSearchParams();
  // /chat?viewAs=<principalId> comes from the People page. Exit remembers which
  // id was dismissed so the same URL does not bring it back.
  const viewAsParam = searchParams?.get("viewAs") || null;
  const [dismissedViewAs, setDismissedViewAs] = useState<string | null>(null);
  const viewAsId = viewAsParam !== dismissedViewAs ? viewAsParam : null;

  // A saved conversation keeps its own instance. A blank chat starts over
  // whenever New chat is chosen, even when the URL does not change.
  // The evidence panel is seeded from the URL only until New chat is chosen:
  // after that the query string still names the previous chat's reader.
  const [firstNonce] = useState(newChatNonce);
  const seedFromUrl = newChatNonce === firstNonce;
  const key = `${props.initialConversation ? props.initialConversation.id : `new:${newChatNonce}`}:${viewAsId ?? ""}`;
  return (
    <ChatView
      key={key}
      {...props}
      onExitViewAs={() => {
        setDismissedViewAs(viewAsParam);
        window.history.replaceState(null, "", window.location.pathname);
        newChat();
      }}
      seedFromUrl={seedFromUrl}
      viewAsId={viewAsId}
    />
  );
}

type PanelState = { open: boolean; tab: EvidenceTab; turnId: string | null };

type ReaderState = {
  documentId: string;
  /** Citation the reader opened for. Null when opened from search. */
  n: number | null;
  turnId: string | null;
  title: string;
  status: "loading" | "ready" | "missing" | "failed";
  view: ReaderDocumentView | null;
  activeN: number | null;
};

function loadingReader(
  documentId: string,
  n: number | null,
  turnId: string | null,
  title: string,
): ReaderState {
  return { documentId, n, turnId, title, status: "loading", view: null, activeN: n };
}

const EMPTY_READER: ReaderDocumentView = {
  title: "",
  version: "",
  effective: "",
  readableBy: { label: "", everyone: false },
  owner: "",
  sections: [],
};

function hasEvidence(turn: ChatTurnState): boolean {
  return (
    turn.answer !== null &&
    turn.answer.structuredAnswer.answerType === "grounded" &&
    turn.answer.retrieval.results.length > 0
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

function plainText(turn: ChatTurnState): string {
  if (!turn.answer) return "";
  return paragraphViews(turn.answer)
    .map((paragraph) => paragraph.text.replace(/\s*\[\d+\]/g, ""))
    .join("\n\n");
}

function ChatView({
  askAction = postTurn,
  cancelAction,
  actions = {},
  initialConversation = null,
  loadError = null,
  scopeDocumentId = null,
  suggestions: suggestionSource = NO_SUGGESTIONS,
  suggestionsAfterAnswers = false,
  viewAsId,
  seedFromUrl,
  onExitViewAs,
}: ChatViewProps & { viewAsId: string | null; seedFromUrl: boolean; onExitViewAs: () => void }) {
  const router = useRouter();
  const shell = useShell();
  const searchParams = useSearchParams();
  const isAdmin = shell.identity?.isAdmin === true;
  const readable = shell.identity?.readableDocumentCount ?? 0;
  const suggestions = useSuggestions(suggestionSource);

  const chat = useChatTurn({
    askAction,
    cancelAction,
    loadConversation: actions.loadConversation,
    initialTurns: initialConversation?.turns ?? [],
    initialConversationId: initialConversation?.id ?? null,
    scopeDocumentId,
    initialRunning: viewAsId ? null : (initialConversation?.running ?? null),
    assumePrincipalId: viewAsId,
    getAssumedPrincipal: () => (viewAsId ? null : assumedPrincipalFor(loadAssumedPrincipalKey())),
    onConversationChange: (id, turns) =>
      shell.upsertConversation(id, deriveConversationTitle(turns[0]?.question ?? "")),
    // The run's first step names a new chat's id: the rail lists it (with its answering dot) and the URL moves
    // while the answer is still being written, so a reload reattaches to it.
    onConversationStarted: (id, question) => {
      shell.upsertConversation(id, deriveConversationTitle(question));
      moveTo(id);
    },
    onNavigate: (id) => moveTo(id),
  });
  const { turns, patchTurn } = chat;

  function moveTo(id: string) {
    // Keep the query string: it carries the open evidence panel.
    const path = `/chat/${id}`;
    if (window.location.pathname !== path) {
      window.history.replaceState(null, "", `${path}${window.location.search}`);
    }
  }

  // --- evidence panel ------------------------------------------------------
  const [initialUrl] = useState(() => parseEvidenceUrl(searchParams ?? new URLSearchParams()));
  const [panel, setPanel] = useState<PanelState>(() => ({
    open: seedFromUrl && (initialUrl.evidence !== null || initialUrl.doc !== null),
    tab: (seedFromUrl && initialUrl.evidence) || "cited",
    turnId: null,
  }));
  const [reader, setReader] = useState<ReaderState | null>(() =>
    seedFromUrl && initialUrl.doc ? loadingReader(initialUrl.doc, initialUrl.c, null, "") : null,
  );
  const readerSeq = useRef(0);

  const evidenceTurns = useMemo(() => turns.filter(hasEvidence), [turns]);
  const panelTurn =
    evidenceTurns.find((turn) => turn.id === panel.turnId) ?? evidenceTurns[evidenceTurns.length - 1] ?? null;
  const panelAnswer = panelTurn?.answer ?? null;
  const cited = useMemo(
    () => (panelAnswer ? citedPassages(panelAnswer, { isAdmin }) : []),
    [panelAnswer, isAdmin],
  );
  const retrieved = useMemo(
    () => (panelAnswer ? retrievedPassages(panelAnswer, { isAdmin }) : []),
    [panelAnswer, isAdmin],
  );

  const fetchReader = useCallback(
    async (seq: number, documentId: string, n: number | null, turn: ChatTurnState | null) => {
      const display = turn?.answer ? displayNumbers(turn.answer) : undefined;
      const messageId = turn ? messageIdOf(turn) : null;
      const load = actions.loadDocument;
      const failed: ActionResult<DocumentResponse> = {
        ok: false,
        error: { code: "INTERNAL_ERROR", message: "The document could not be loaded.", retryable: true },
      };
      let result: ActionResult<DocumentResponse>;
      try {
        result = await (load
          ? load({
              documentId,
              ...(messageId && n !== null ? { messageId, citation: `[${n}]` } : {}),
            })
          : Promise.resolve(failed));
      } catch {
        result = failed;
      }
      if (seq !== readerSeq.current) return;
      if (!result.ok) {
        const status = result.error.code === "NOT_FOUND" ? "missing" : "failed";
        setReader((current) => (current ? { ...current, status } : current));
        return;
      }
      const { view, activeN } = readerFromDocument(result.data, display);
      setReader((current) =>
        current ? { ...current, status: "ready", view, title: view.title, activeN: activeN ?? current.n } : current,
      );
    },
    [actions.loadDocument],
  );

  const openDocument = useCallback(
    (documentId: string, n: number | null, turn: ChatTurnState | null, title: string) => {
      readerSeq.current += 1;
      setReader(loadingReader(documentId, n, turn?.id ?? null, title));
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
    void fetchReader(
      readerSeq.current,
      initialUrl.doc,
      initialUrl.c,
      initialUrl.c !== null ? panelTurn : null,
    );
  }, [fetchReader, initialUrl, panelTurn, seedFromUrl]);

  // A doc link that arrives while the chat is mounted (Cmd+K on /chat) changes
  // the search params without remounting, so follow it here. Our own URL
  // writes below land in the same params; the key and the open reader screen
  // those out.
  const urlDoc = searchParams?.get("doc") || null;
  const urlC = searchParams?.get("c") || null;
  const handledDoc = useRef<string | null>(initialUrl.doc ? `${initialUrl.doc}|${initialUrl.c ?? ""}` : null);
  const readerDocumentId = reader?.documentId ?? null;
  useEffect(() => {
    const key = urlDoc ? `${urlDoc}|${urlC ?? ""}` : null;
    if (key === handledDoc.current) return;
    handledDoc.current = key;
    if (!urlDoc || urlDoc === readerDocumentId) return;
    const parsed = parseEvidenceUrl(new URLSearchParams({ doc: urlDoc, ...(urlC ? { c: urlC } : {}) }));
    if (!parsed.doc) return;
    const linkedTurn = parsed.c !== null ? panelTurn : null;
    readerSeq.current += 1;
    // Follows the URL, an external system, once per change of the doc link.
    /* eslint-disable react-hooks/set-state-in-effect */
    setPanel((current) => ({ ...current, open: true }));
    setReader(loadingReader(parsed.doc, parsed.c, linkedTurn?.id ?? null, ""));
    /* eslint-enable react-hooks/set-state-in-effect */
    void fetchReader(readerSeq.current, parsed.doc, parsed.c, linkedTurn);
  }, [urlDoc, urlC, readerDocumentId, fetchReader, panelTurn]);

  // The panel state lives in the URL without navigating.
  useEffect(() => {
    const next = applyEvidenceUrl(window.location.search, {
      evidence: panel.open ? panel.tab : null,
      doc: panel.open && reader ? reader.documentId : null,
      c: panel.open && reader?.n ? reader.n : null,
    });
    const target = `${window.location.pathname}${next ? `?${next}` : ""}`;
    if (target !== `${window.location.pathname}${window.location.search}`) {
      window.history.replaceState(null, "", target);
    }
  }, [panel.open, panel.tab, reader]);

  // A new answer takes over an open panel.
  const lastEvidenceId = evidenceTurns[evidenceTurns.length - 1]?.id ?? null;
  const seenEvidenceId = useRef(lastEvidenceId);
  useEffect(() => {
    if (lastEvidenceId === seenEvidenceId.current) return;
    seenEvidenceId.current = lastEvidenceId;
    setPanel((current) => (current.open ? { ...current, turnId: lastEvidenceId } : current));
    setReader(null);
  }, [lastEvidenceId]);

  function closePanel() {
    setPanel((current) => ({ ...current, open: false }));
    setReader(null);
  }

  function openEvidenceFor(turnId: string) {
    setPanel((current) => {
      if (!current.open) return { open: true, tab: "cited", turnId };
      return current.turnId === turnId ? current : { ...current, turnId };
    });
    // A reader opened from search (no turn) belongs to no turn, so it stays.
    setReader((current) => (current && current.turnId !== null && current.turnId !== turnId ? null : current));
  }

  function togglePanel() {
    if (panel.open) {
      closePanel();
    } else {
      setPanel({ open: true, tab: "cited", turnId: evidenceTurns[evidenceTurns.length - 1]?.id ?? null });
    }
  }

  // --- per-turn actions ----------------------------------------------------
  const [actionErrors, setActionErrors] = useState<Record<string, string>>({});
  const setActionError = useCallback((turnId: string, message: string | null) => {
    setActionErrors((current) => {
      const next = { ...current };
      if (message) next[turnId] = message;
      else delete next[turnId];
      return next;
    });
  }, []);

  async function copy(turn: ChatTurnState) {
    try {
      await navigator.clipboard.writeText(plainText(turn));
      setActionError(turn.id, null);
    } catch {
      setActionError(turn.id, "The answer could not be copied.");
    }
  }

  async function sendFeedback(turn: ChatTurnState, value: FeedbackValue | null) {
    const id = messageIdOf(turn);
    if (!id || !actions.setFeedback) return;
    const previous = turn.feedback ?? null;
    patchTurn(turn.id, { feedback: value });
    const result = await actions.setFeedback(id, value).catch(() => null);
    if (!result || !result.ok) {
      patchTurn(turn.id, { feedback: previous });
      setActionError(turn.id, "Your feedback could not be saved.");
    } else {
      setActionError(turn.id, null);
    }
  }

  async function requestDocument(turn: ChatTurnState) {
    const id = messageIdOf(turn);
    if (!id || !actions.requestDocument) return;
    const result = await actions.requestDocument(id).catch(() => null);
    if (!result || !result.ok) {
      setActionError(turn.id, "The request could not be sent.");
      return;
    }
    patchTurn(turn.id, { documentRequested: true });
    setActionError(turn.id, null);
  }

  // --- approvals -----------------------------------------------------------
  const [busyApprovals, setBusyApprovals] = useState<Set<string>>(new Set());
  const mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);

  const [now, setNow] = useState(() => Date.now());
  const hasPendingApproval = turns.some((turn) => turn.approval?.state === "pending");
  useEffect(() => {
    if (!hasPendingApproval) return;
    const timer = setInterval(() => setNow(Date.now()), 15_000);
    return () => clearInterval(timer);
  }, [hasPendingApproval]);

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
  const echo = [...turns].reverse().find((turn) => turn.assumedPerson)?.assumedPerson;

  const title = turns[0]
    ? (shell.conversations.find((conversation) => conversation.id === chat.conversationId)?.title ??
      deriveConversationTitle(turns[0].question))
    : "";
  const placeholder = echo
    ? `Ask as ${echo.displayName}`
    : turns.length > 0 || chat.pendingQuestion
      ? "Ask a follow-up"
      : "Ask a question";

  if (loadError) {
    return <WorkspaceLoadError message={loadError} />;
  }

  const visibleTurns = turns.filter(
    (turn) => !(chat.pendingQuestion && turn.id === chat.retryingTurnId),
  );

  const readerBody: ReaderDocumentView = reader?.view ?? { ...EMPTY_READER, title: reader?.title ?? "" };

  return (
    <CitationLinkProvider resetKey={panel.open ? `${panelTurn?.id ?? ""}|${reader?.documentId ?? ""}` : null}>
      <ChatWorkspace
        banner={
          echo ? (
            <ViewAsBanner
              department={echo.department ? departmentLabel(echo.department) : "No department"}
              documentCount={echo.readableDocuments}
              name={echo.displayName}
              onExit={onExitViewAs}
            />
          ) : null
        }
        hasTurns={visibleTurns.length > 0}
        onOpenKnowledge={() => router.push("/admin/sources")}
        onStop={cancelAction ? () => void chat.stop() : undefined}
        onSubmit={(value) => void chat.submit(value)}
        panelToggle={evidenceTurns.length > 0 ? { open: panel.open, onToggle: togglePanel } : undefined}
        pendingQuestion={chat.pendingQuestion}
        placeholder={placeholder}
        live={chat.live}
        ready={shell.retrievalReady}
        stopError={chat.stopError}
        startedAt={chat.startedAt}
        stopping={chat.isStopping}
        suggestions={suggestions}
        suggestionsAfterAnswers={suggestionsAfterAnswers}
        title={title}
      >
        {visibleTurns.map((turn) => (
          <MessageScrollerItem
            className="flex flex-col gap-4"
            key={turn.id}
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
              <AssistantTurn
                actionError={actionErrors[turn.id] ?? null}
                approvalBusy={busyApprovals.has(turn.id)}
                className={turn.id.startsWith("turn_") && turn.answer ? "rise" : undefined}
                documentsSearched={turn.assumedPerson?.readableDocuments ?? readable}
                now={now}
                onApprove={() => void decide(turn, "approve")}
                onCopy={() => void copy(turn)}
                onDeny={() => void decide(turn, "reject")}
                onFeedback={(value) => void sendFeedback(turn, value)}
                onOpenTicket={(ticketId) => router.push(`/tickets/${encodeURIComponent(ticketId)}`)}
                onSignIn={() => router.push("/login")}
                onRequestDocument={() => void requestDocument(turn)}
                onRetry={() => void chat.retryTurn(turn.id)}
                reveal={turn.id === chat.freshTurnId}
                stored={messageIdOf(turn) !== null}
                turn={turn}
              />
            </CitationScope>
          </MessageScrollerItem>
        ))}
      </ChatWorkspace>

      <ShellPanel label="Evidence" onClose={closePanel} open={panel.open}>
        <CitationScope turnId={reader ? reader.turnId : (panelTurn?.id ?? null)}>
          {reader ? (
            <DocumentReader
              activeN={reader.activeN}
              doc={readerBody}
              loading={reader.status === "loading"}
              onBack={panelTurn ? () => setReader(null) : undefined}
              onClose={closePanel}
              onOpenInLibrary={() => router.push("/library")}
              unavailable={
                reader.status === "missing"
                  ? "This document isn't available"
                  : reader.status === "failed"
                    ? "The document could not be loaded"
                    : undefined
              }
            />
          ) : (
            <EvidencePanel
              cited={cited}
              generation={panelAnswer?.corpusGenerationId ?? undefined}
              isAdmin={isAdmin}
              onClose={closePanel}
              onOpenDocument={(n) => {
                if (!panelAnswer || !panelTurn) return;
                const documentId = documentIdForCitation(panelAnswer, n);
                if (!documentId) return;
                void openDocument(
                  documentId,
                  n,
                  panelTurn,
                  cited.find((passage) => passage.n === n)?.document ?? "",
                );
              }}
              onTabChange={(tab) => setPanel((current) => ({ ...current, tab }))}
              rerankFloor={RERANK_FLOOR}
              retrieved={retrieved}
              tab={panel.tab}
            />
          )}
        </CitationScope>
      </ShellPanel>
    </CitationLinkProvider>
  );
}
