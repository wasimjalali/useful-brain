import type { AgentMessage } from "@earendil-works/pi-agent-core";

import type { Principal } from "../acl/access";
import type { DirectoryRecord } from "../auth/principal";
import {
  PROMPT_VERSION,
  answerFromEvidence,
  buildInsufficientEvidenceAnswer,
  structuredAnswerToText,
  type CitedRetrievalResult,
  type GroundedAnswerParagraph,
} from "../answer/contract";
import { IdempotentExecutor, MemoryIdempotencyStore } from "../agent/approvals";
import { besideFile } from "../agent/beside-file";
import { createCallOrder } from "../agent/call-order";
import { awaitWithDeadline, toolDeadlineSignal } from "../agent/deadlines";
import { createCreateTicketTool } from "../connectors/tools";
import type { ChatEvidenceRow, ClosestDocument } from "../contracts/chat";
import type { TurnResponseExtras } from "../contracts/turn";
import { withAiHealth } from "../models/ai-health-wrap";
import { answerConfigVersion, answerModel, answerReasoningEffort, type AnswerModelChoice } from "../models/answer-model";
import { loadChatFileText } from "../store/chat-files";
import { loadApprovalViewForMessage, recordPendingApproval } from "../store/approval-view";
import { loadClosestDocuments } from "../store/closest-documents";
import { evidenceDatesKey, loadEvidenceDates, resolveScopedDocument } from "../store/library-queries";
import { recordTurnSteps } from "../store/turn-steps";
import type { TurnReason } from "../turn-reasons";
import { loadCatalogTitles } from "../store/document-catalog";
import { requireQuestion } from "../store/question-counts";
import { loadReadableSources, readableSources } from "../store/readable-sources";
import { withMemberEvidenceView } from "./member-view";
import { buildTurnSteps, resultStep, type SearchRecord } from "./turn-trace";
import { structuredJsonFromGroundedProse } from "../answer/prose-to-structured";
import { BRAIN_KNOWLEDGE_UNAVAILABLE, BRAIN_MUST_RETRIEVE, BRAIN_NOT_ENOUGH_EVIDENCE, SEARCH_KNOWLEDGE_TOOL } from "../agent/host-grounding";
import {
  LIVE_KNOWLEDGE_SYSTEM_PROMPT,
  runKnowledgeAgent,
  type AgentRuntime,
} from "../agent/run";
import type { TurnStage } from "../cf/turn-progress";
import { createTurnEmitter, type TurnChannel, type TurnEmitter } from "./turn-emitter";
import { countReadableDocuments, withoutPrivate } from "../acl/access";
import { writeOperationalLog } from "../cf/operational-log";
import {
  markFailedTurn,
  WorkerBusyError,
  WorkerCancelledError,
  WorkerFileGoneError,
  WorkerForbiddenError,
  WorkerNotFoundError,
  WorkerUnavailableError,
  WorkerValidationError,
} from "../cf/worker-errors";
import { EMBEDDING_DIMENSIONS, EMBEDDING_MODEL } from "../embeddings/instructions";
import type { WorkersAiRunner } from "../embeddings/workers-ai-embed";
import { createWorkersAiChatStream } from "../models/workers-ai-chat";
import { withStreamedChat } from "../models/streamed-chat";
import {
  createWorkersAiCitationRepair,
  createWorkersAiCoveragePass,
} from "../models/workers-ai-citation-repair";
import { CHAT_MODEL_ID, type ReasoningEffort } from "../models/selection";
import { createFileQuotePass, type FileQuotePass } from "../models/workers-ai-file-quotes";
import type { EarlyParagraphsMode } from "../agent/early-paragraphs";
import { firstSearchVersion, type FirstSearchMode } from "../agent/first-search";
import type { ChatBackendConfig } from "../models/chat-backend";
import { TokenMeter, watchedRunner } from "../models/token-usage";
import { VERTEX_GATEWAY_READING } from "../models/vertex-gateway-chat-model";
import type { GroundedAnswerResponse } from "../rag/grounded-answer";
import { CloudflareKnowledgePipeline, type CorpusSql, type VectorizeIndex } from "../retrieve/cloudflare-pipeline";
import { REAL_STACK_FINGERPRINT, fingerprintId } from "../retrieve/fingerprint";
import { FakeReranker } from "../retrieve/rerank";
import { WorkersAiReranker } from "../retrieve/workers-ai-reranker";
import type { KnowledgePipeline } from "../retrieve/pipeline";
import { activeGenerationId, type SqlExecutor } from "../store/corpus-d1";
import {
  completeTurn,
  ConversationStoreError,
  createPendingTurn,
  failTurn,
  isFirstQuestion,
  loadBoundedHistory,
  loadOwnedTurnHandleByRequestId,
  loadReplay,
  persistThenRelease,
  recordStoppedTurnUsage,
  type OperationsDatabase,
  type StoredHistoryTurn,
} from "../store/conversations";

type ConversationLockStub = {
  acquire(runId: string): Promise<{ ok: boolean; status?: number; runId?: string }>;
  cancelled(): Promise<boolean>;
  release(runId: string): Promise<{ ok: boolean }>;
  /**
   * Optional turn-progress write into the lock. Progress is best-effort: a
   * lock without stage support simply skips reporting, and the write carries
   * a stage enum only, never model output or evidence.
   */
  setStage?(runId: string, stage: TurnStage, count?: number): Promise<unknown>;
};

/** The agent loop's model, and the pass that reads a person's own file. */
export type TurnRuntime = AgentRuntime & { quoteFile?: FileQuotePass };

export type ExecuteTurnInput = {
  operations: OperationsDatabase;
  corpus?: CorpusSql;
  vectorize?: VectorizeIndex;
  ai?: WorkersAiRunner;
  /** A meter the caller reads after the turn, answered or thrown: an eval asks a turn again on the service's failures, or on a failed search. */
  meter?: TokenMeter;
  lockFor(conversationId: string): ConversationLockStub;
  /**
   * The live-steps channel of this turn, named by its request id (the Brain
   * route scopes it to the asker). Optional: evals and tests run without one.
   */
  eventsFor?(requestId: string): TurnChannel;
  principal: DirectoryRecord;
  /**
   * Loopback-only retrieval principal override for ACL demos and evals.
   * Scopes retrieval authorization only; storage ownership and tool policy
   * stay with the authenticated operator principal. The Brain route fails
   * closed on this field outside loopback identity mode.
   */
  assumedPrincipal?: Principal;
  /**
   * Loopback-only chat-model override for the eval bake-off. Parsed and
   * allowlisted by the Brain route; never changes the locked production
   * selection.
   */
  evalModelOverride?: string;
  /** Loopback-only reasoning effort of the production model for evals. Parsed by the Brain route like the override above. */
  evalReasoningEffort?: ReasoningEffort;
  /**
   * Loopback-only: who makes the first search of an unsaved eval turn, which `firstSearch` never changes. Parsed by the
   * Brain route like the overrides above.
   */
  evalFirstSearch?: FirstSearchMode;
  /** Where the answer model runs (Brain's CHAT_BACKEND). Unset is Workers AI. */
  chatBackend?: ChatBackendConfig;
  /**
   * Who makes the first search of a conversation's first question (Brain's
   * FIRST_SEARCH). Unset is the model. "host" applies only to a stored turn
   * whose conversation holds no earlier question; every other turn, View as
   * included, keeps the model's search.
   */
  firstSearch?: FirstSearchMode;
  /**
   * Whether the asker's live channel gets each paragraph as soon as it passes
   * the answer's checks (Brain's EARLY_PARAGRAPHS). Unset is off. View as
   * never passes it: its answer waits for the audit row.
   */
  earlyParagraphs?: EarlyParagraphsMode;
  /**
   * Injection seam for tests: replaces the live Workers AI chat runtime. Never
   * set from a request.
   */
  runtime?: TurnRuntime;
  /**
   * The asker's own file to read beside the company's documents (decision 0028). Checked and tied to the chat where the
   * question is saved. Never for View as or an unsaved turn.
   */
  chatFileId?: string;
  /**
   * Restrict retrieval to one document. Resolved against the retrieval
   * principal before anything is stored; an unreadable id is NOT_FOUND.
   */
  scopeDocumentId?: string;
  question: string;
  conversationId?: string;
  /**
   * Retry of a failed turn: the id of the saved user message to answer again.
   * The Brain route resolves it server-side (owner checked); the new assistant
   * message points at this same user message and no second user row is made.
   */
  reuseUserMessageId?: string;
  /**
   * The earlier user message this turn's question asks again, resolved by the Brain route (owner and conversation
   * checked). Stored with the new question and bound to the request id.
   */
  repeatOfUserMessageId?: string;
  /**
   * Read the turn against the turns before this user message, not the newest ones: the question a repeat asks again, or
   * a retried turn's own. Resolved by the Brain route like the ids above; it isn't part of the request id's binding.
   */
  historyBeforeUserMessageId?: string;
  requestId: string;
  persistConversation?: boolean;
  /**
   * Set where no daily question limit holds (the demo, which has no model, and a local run) and by an eval run, which
   * counts its own. Every other turn counts as the principal's question before any model call.
   */
  uncounted?: boolean;
  now?: number;
};

export async function executeTurn(
  input: ExecuteTurnInput,
): Promise<GroundedAnswerResponse & TurnResponseExtras> {
  const response = await executeTurnFull(input);
  const closest = await closestToRefusal(input, response);
  return withMemberEvidenceView(closest ? { ...response, closestDocuments: closest } : response, input.principal);
}

/**
 * A refused turn's closest documents, as a later read of the chat lists them. A turn asked as someone else (View as)
 * names only what both people can read. When they can't be read in time, the refusal goes out without them.
 */
async function closestToRefusal(
  input: ExecuteTurnInput,
  { structuredAnswer, retrieval }: GroundedAnswerResponse,
): Promise<ClosestDocument[] | undefined> {
  if (structuredAnswer.answerType !== "insufficient_evidence" || !input.corpus || retrieval.results.length === 0) {
    return undefined;
  }
  const { id: userId, roles, departments } = input.principal;
  const readers = [{ userId, roles, departments }, ...(input.assumedPrincipal ? [input.assumedPrincipal] : [])];
  const loading = loadClosestDocuments(input.corpus as unknown as SqlExecutor, readers, [
    { id: input.requestId, passages: retrieval.results },
  ]);
  return (await inTime(loading, null, "closest_documents_load_slow"))?.get(input.requestId);
}

async function executeTurnFull(
  input: ExecuteTurnInput,
): Promise<GroundedAnswerResponse & TurnResponseExtras> {
  const now = input.now ?? Date.now();
  const turnStartedAt = Date.now();
  const persist = input.persistConversation !== false;
  const retrievalPrincipal: Principal = input.assumedPrincipal ?? {
    userId: input.principal.id,
    roles: input.principal.roles,
    departments: input.principal.departments,
  };
  const policyPrincipal = { id: input.principal.id };
  if (input.chatFileId !== undefined && (!persist || input.assumedPrincipal)) {
    throw new WorkerValidationError();
  }
  // Resolved once per turn: the corpus state row does not move during a turn
  // (promotion is an explicit separate request), so both the pipeline and the
  // completion record read the same value without a second query. The
  // nullable value drives the empty-pipeline decision; "none" is only the
  // storage stamp for turns without a corpus, so a corpus with no active
  // generation still builds an empty pipeline rather than a real one bound
  // to a sentinel id.
  const generationIdValue = await knowledgeGenerationId(input);
  const corpusGenerationId = generationIdValue ?? "none";
  if (input.scopeDocumentId !== undefined) {
    if (!input.corpus || !generationIdValue) {
      throw new WorkerNotFoundError();
    }
    await resolveScopedDocument(
      input.corpus as unknown as SqlExecutor,
      generationIdValue,
      retrievalPrincipal,
      input.scopeDocumentId,
    );
  }
  // Every Workers AI call of the turn (chat, embedding, rerank) records its
  // outcome as a throttled health event.
  const ai = input.ai ? withAiHealth(input.operations, withStreamedChat(input.ai)) : undefined;
  // Passages in the first search of the run: what "reading" reports and what
  // is stored as passages_retrieved. Captured at the pipeline seam so no
  // agent internals are touched.
  let firstSearchPassages: number | undefined;
  const corpusForTitles = input.corpus as unknown as SqlExecutor | undefined;
  const events = createTurnEmitter(
    input.eventsFor?.(input.requestId),
    corpusForTitles && generationIdValue
      ? (documentIds) => loadCatalogTitles(corpusForTitles, generationIdValue, documentIds)
      : undefined,
  );
  // Only a caller that asked for the count has the search's embedding and rerank calls watched.
  const basePipeline = knowledgePipelineFor(input, generationIdValue, ai && input.meter ? watchedRunner(ai, input.meter) : ai);
  const searches: SearchRecord[] = [];
  // Searches of one model message run at the same time; they are recorded in
  // the message's call order, so the trace, the passage count and the live
  // sources match a one-at-a-time run.
  const inCallOrder = createCallOrder();
  // "Reading" is said once, when no search is running, so no search's sources
  // come after it. The searches of one message all start before any finishes.
  let searchesInFlight = 0;
  let readingSent = false;
  /** Set by a stored turn, which also writes the polled "reading" stage. */
  const polled: { reading?: (passages: number) => void } = {};
  const sendReading = (): void => {
    if (readingSent || searchesInFlight > 0) {
      return;
    }
    readingSent = true;
    const passages = firstSearchPassages ?? 0;
    events.emit({ kind: "reading", passages });
    polled.reading?.(passages);
  };
  const pipeline: Pick<KnowledgePipeline, "search"> = {
    search: async (args) => {
      const searchStartedAt = Date.now();
      searchesInFlight += 1;
      const running = basePipeline
        .search(input.scopeDocumentId === undefined ? args : { ...args, documentId: input.scopeDocumentId })
        .then((result) => ({ result, endedAt: Date.now() }));
      // The deadline covers this search only, so one that hangs gives up its place in line when its own time is up.
      const search = args.signal ? awaitWithDeadline(running, args.signal) : running;
      void inCallOrder(search.catch(() => null), (found) => {
        searchesInFlight -= 1;
        // A Stop aborts with AbortError and records nothing, as in the ledger. A deadline (TimeoutError) doesn't stop
        // the turn, and one that ends while a finished search waits its turn takes nothing from it.
        if (args.signal?.aborted && args.signal.reason?.name !== "TimeoutError") {
          return;
        }
        if (found) {
          searches.push({
            query: args.query,
            startedAt: searchStartedAt,
            endedAt: found.endedAt,
            hits: found.result.hits.length,
            trace: found.result.trace,
          });
          firstSearchPassages ??= found.result.hits.length;
          events.noteSearch(found.result.hits);
        }
        sendReading();
      });
      // The tool gets its result, or the failure, without the wait for earlier searches: its deadline is still running.
      return (await search).result;
    },
  };
  // Every chat call of the turn reports its tokens here; stored with the answer.
  const tokenMeter = input.meter ?? new TokenMeter();
  const baseRuntime =
    input.runtime ??
    liveRuntime(ai, input, tokenMeter, input.operations, input.earlyParagraphs === "on" && input.chatFileId === undefined);
  /** What was shown early and when, for an eval's timing. */
  const shownEarly: NonNullable<GroundedAnswerResponse["earlyParagraphs"]> = [];
  const onParagraph =
    // With a file the answer opens with the file's words, so the company's part waits for the whole.
    input.earlyParagraphs === "on" && input.chatFileId === undefined
      ? ({ text, citations }: GroundedAnswerParagraph, index: number) => {
          shownEarly.push({ text, citations, afterMs: Date.now() - turnStartedAt });
          events.emit({ kind: "paragraph", index, text, citations });
        }
      : undefined;

  if (!persist) {
    if (!input.uncounted) {
      await requireQuestion(input.operations, { principalId: input.principal.id, now });
    }
    // View as streams its steps like a stored turn; an eval has no channel.
    events.emit({ kind: "started" });
    try {
      if (input.eventsFor) {
        const readableDocuments = await readableDocumentCount(input, generationIdValue, retrievalPrincipal);
        if (readableDocuments !== null) {
          events.emit({ kind: "searching", documents: readableDocuments });
        }
      }
      let searched = false;
      // An ephemeral turn (View as, an unsaved eval turn) has no stored
      // conversation to show it is a first question, so the model searches,
      // unless a local eval, whose questions all stand alone, says otherwise.
      const evalFirstSearch = input.evalFirstSearch ?? "model";
      const result = await runKnowledgeAgent({
        question: input.question,
        pipeline,
        principal: retrievalPrincipal,
        policyPrincipal,
        conversationId: input.conversationId ?? "eval-ephemeral",
        runtime: baseRuntime && withWritingSignal(baseRuntime, () => searched, events),
        captureMessages: false,
        onFirstSearchComplete: () => {
          sendReading();
          searched = true;
        },
        onCheckingCitations: () => events.emit({ kind: "checking" }),
        firstSearch: evalFirstSearch,
        onParagraph,
      });
      // No caller can cancel an ephemeral turn, so an aborted run is a model
      // error or an exhausted wall-time budget. Like a failed search, it is
      // unavailable, never an insufficient-evidence answer.
      if (result.aborted || result.finalResponse === BRAIN_KNOWLEDGE_UNAVAILABLE) {
        // Nothing is stored, so the log is the only record of why.
        console.warn(`turn_unavailable:${failureReason(result)}`);
        throw unavailable(result, tokenMeter);
      }
      // Nothing is stored, so no later read of the conversation can name the documents: the response does.
      // `inForce` was for the model: like a stored answer, this one doesn't carry it.
      const shown = result.evidence.map((item) => ({ ...item, inForce: undefined }));
      const evidence = (await documentNamer(corpusForTitles, generationIdValue, retrievalPrincipal, shown))(shown);
      const answered = responseFromAgent(
        input.question,
        result,
        evidence,
        answerConfigVersion(input) + firstSearchVersion(evalFirstSearch),
        input.scopeDocumentId !== undefined,
      );
      const response = withTurnDiagnostics(
        answered,
        {
          ...result,
          failedModelCalls: tokenMeter.failedCalls,
          turnReason: answerReason(answered.structuredAnswer.answerType, result),
        },
        input.assumedPrincipal,
      );
      events.emit({ kind: "done" });
      return onParagraph ? { ...response, earlyParagraphs: shownEarly } : response;
    } catch (error) {
      events.emit({ kind: "failed" });
      throw error;
    } finally {
      await events.flush();
    }
  }

  // The asker's readable-document count reads the corpus only, so it runs beside
  // the turn's creation and lock instead of after them. It never rejects.
  const readableDocumentsRead = readableDocumentCount(input, generationIdValue, retrievalPrincipal);
  // The trace is for admins, so it counts without the asker's private documents. Read here, it adds no wait.
  const sharedDocumentsRead = readableDocumentCount(input, generationIdValue, withoutPrivate(retrievalPrincipal));
  let pending: { conversationId: string; assistantMessageId: string; duplicate: boolean };
  try {
    pending = await createPendingTurn(input.operations, {
      ownerPrincipalId: input.principal.id,
      conversationId: input.conversationId,
      requestId: input.requestId,
      question: input.question,
      scopeDocumentId: input.scopeDocumentId,
      reuseUserMessageId: input.reuseUserMessageId,
      repeatOfUserMessageId: input.repeatOfUserMessageId,
      chatFileId: input.chatFileId,
      uncounted: input.uncounted,
      now,
    });
  } catch (error) {
    throw mapStoreError(error);
  }

  if (pending.duplicate) {
    const completed = await loadReplay(input.operations, pending.assistantMessageId, input.principal.id);
    if (completed) {
      // A replayed turn never echoes assumedPrincipal: the stored answer may
      // have been produced under a different retrieval scope, and a caller
      // that requires the confirmation must treat the missing echo as
      // unconfirmed identity.
      const approval = await loadApprovalViewForMessage(
        input.operations,
        pending.assistantMessageId,
        { id: input.principal.id },
      ).catch(() => null);
      const stored = replayToResponse(completed);
      const generationId = stored.corpusGenerationId ?? generationIdValue;
      const readable = await loadReadableSources(
        corpusForTitles,
        retrievalPrincipal,
        stored.retrieval.results.flatMap(({ documentId }) => (generationId && documentId ? [{ generationId, documentId }] : [])),
      );
      const results = readableSources(
        stored.retrieval.results,
        stored.structuredAnswer.paragraphs,
        readable && ((documentId) => generationId !== null && readable.has(evidenceDatesKey(generationId, documentId))),
      );
      const response = { ...stored, retrieval: { ...stored.retrieval, results } };
      // Named as a later read of the chat names it, so a source never shows as a file name first.
      const name = await namerWithin(
        documentNamer(
          corpusForTitles,
          generationId,
          retrievalPrincipal,
          results,
        ),
      );
      return { ...named(response, name), ...(approval ? { approval } : {}), ...(completed.file ? { file: completed.file } : {}) };
    }
    throw new WorkerBusyError();
  }

  // From here on the turn is stored (possibly in a conversation this request
  // created), so every failure names it: the client retries in place instead
  // of starting a second conversation.
  const storedTurnFailure = <T>(error: T): T =>
    markFailedTurn(error, {
      conversationId: pending.conversationId,
      assistantMessageId: pending.assistantMessageId,
    });

  const lock = input.lockFor(pending.conversationId);
  const acquired = await lock.acquire(pending.assistantMessageId);
  if (!acquired.ok) {
    await failTurn(input.operations, {
      assistantMessageId: pending.assistantMessageId,
      ownerPrincipalId: input.principal.id,
      errorCode: "RATE_LIMITED",
      now,
    }).catch(() => undefined);
    await recordFailedTurnStep(input.operations, pending.assistantMessageId, "busy");
    throw storedTurnFailure(new WorkerBusyError());
  }

  // Both reads follow the lock. The status read catches a Stop that landed before
  // the lock (it marks the stored turn failed), and history then includes the
  // answer of the run that held the lock last. A turn scoped to an assumed
  // principal never receives prior answers in its model context: earlier turns
  // may have been retrieved under a different principal's ACL scope.
  const historyRead: Promise<StoredHistoryTurn[]> = input.assumedPrincipal
    ? Promise.resolve([])
    : loadBoundedHistory(
        input.operations,
        pending.conversationId,
        input.principal.id,
        input.historyBeforeUserMessageId,
      );
  // A history failure surfaces where it is awaited, inside the turn below; this
  // handler only keeps a refused turn from leaving it unobserved.
  historyRead.catch(() => undefined);
  // Host mode searches the question as asked, which only a conversation's first
  // question can stand on. That is read from the stored conversation: the model
  // history above is also empty for an assumed principal's turn and for a
  // follow-up whose earlier turns all failed.
  // With a file only the model can word it: "does this fit our policy?" names nothing to search for.
  const firstSearchRead: Promise<FirstSearchMode> =
    input.firstSearch === "host" && input.chatFileId === undefined
      ? isFirstQuestion(input.operations, pending.conversationId, input.principal.id).then((first) =>
          first ? "host" : "model",
        )
      : Promise.resolve("model");
  firstSearchRead.catch(() => undefined);
  const claimedTurn = await loadOwnedTurnHandleByRequestId(
    input.operations,
    input.requestId,
    input.principal.id,
  );
  if (!claimedTurn || claimedTurn.status !== "pending") {
    await lock.release(pending.assistantMessageId).catch(() => undefined);
    await recordFailedTurnStep(input.operations, pending.assistantMessageId, "stopped");
    throw storedTurnFailure(new WorkerCancelledError());
  }

  const runAbort = new AbortController();
  const cancellationWatchStop = new AbortController();
  let cancellationWatchError: unknown;
  const cancellationWatch = watchCancellation(
    lock,
    runAbort,
    cancellationWatchStop.signal,
  ).catch((error) => {
    cancellationWatchError = error;
    runAbort.abort();
  });

  // Turn progress reports host-controlled stages and integer counts to the
  // conversation lock so a poller can see where the run is without ever
  // seeing unvalidated model output. Stages: "searching" with the asker's
  // readable-document count, "reading" with the passages of the first search
  // (fired by the first completed search) and "writing" once the follow-up
  // model call starts. Writes queue in call order and the turn never waits on
  // one; a failed write is logged and never fails the turn. The queue drains
  // before the lock is released, so every write still lands while the run
  // holds the lock.
  let stageWrites: Promise<void> = Promise.resolve();
  const markStage = (stage: TurnStage, count?: number): void => {
    if (!lock.setStage) {
      return;
    }
    stageWrites = stageWrites.then(async () => {
      const startedAt = Date.now();
      let failed: boolean;
      try {
        const result = await lock.setStage!(pending.assistantMessageId, stage, count);
        failed = (result as { ok?: unknown } | undefined)?.ok === false;
      } catch {
        failed = true;
      }
      if (failed) {
        writeOperationalLog({
          requestId: input.requestId,
          principalKind: input.principal.kind,
          operation: "turn-stage",
          status: "error",
          durationMs: Date.now() - startedAt,
          errorCode: "STAGE_WRITE_FAILED",
        });
      }
    });
  };
  polled.reading = (passages) => markStage("reading", passages);
  let readingMarked = false;
  const runtime: TurnRuntime | undefined = baseRuntime && withWritingSignal(
    {
      ...baseRuntime,
      stream: (...args: Parameters<AgentRuntime["stream"]>) => {
        if (readingMarked) {
          markStage("writing");
        }
        return baseRuntime.stream(...args);
      },
    },
    () => readingMarked,
    events,
  );
  events.emit({ kind: "started", conversationId: pending.conversationId });

  // Why the turn below failed, for its trace; anything not named here is the app's own error.
  let failedBecause: TurnReason | undefined;
  let searchCapped = false;
  try {
    const generateStartedAt = Date.now();
    const readableDocuments = await readableDocumentsRead;
    const sendSearching = (): void => {
      if (readableDocuments === null) return;
      events.emit({ kind: "searching", documents: readableDocuments });
      markStage("searching", readableDocuments);
    };
    // The file is read before the first search, and the line says so.
    if (input.chatFileId === undefined) sendSearching();
    else events.emit({ kind: "file" });
    const history = await historyRead;
    const firstSearch = await firstSearchRead;
    let file: { id: string; quotes: string[] } | undefined;
    if (input.chatFileId !== undefined) {
      const text = await loadChatFileText(input.operations, {
        id: input.chatFileId,
        ownerId: input.principal.id,
        conversationId: pending.conversationId,
        now: Date.now(),
      });
      if (text === null) {
        failedBecause = "file_gone";
        throw new WorkerFileGoneError();
      }
      try {
        file = { id: input.chatFileId, quotes: await quotesOf(runtime, text, input.question, history, runAbort.signal) };
      } catch {
        if (runAbort.signal.aborted) throw cancellationWatchError ?? new WorkerCancelledError();
        // The error's own words stay out of the log: they can hold the model's reply.
        console.error("file_pass_failed");
        failedBecause = "model_error";
        throw new WorkerUnavailableError();
      }
      sendSearching();
    }
    // The file's part of the prompt is added here and nowhere else, so a question without a file runs exactly as before.
    const beside = file && besideFile(runtime?.systemPrompt, input.question, file.quotes);
    const result = await runKnowledgeAgent({
      question: input.question,
      ...(beside ? { userMessage: beside.userMessage } : {}),
      pipeline,
      principal: retrievalPrincipal,
      policyPrincipal,
      conversationId: pending.conversationId,
      priorMessages: historyToAgentMessages(history, resultModelId(runtime)),
      abort: runAbort,
      // The follow-up passes read the bare question, which says too little without the file, so they stay off with one.
      runtime:
        beside && runtime
          ? { ...runtime, systemPrompt: beside.systemPrompt, repairGroundedAnswer: undefined, coverAnswerParts: undefined }
          : runtime,
      captureMessages: false,
      // The ticket tool can only propose: the policy gateway turns every call
      // into a pending approval before execute() runs, and the executor below
      // refuses to create anything on its own. With a file there's no tool that
      // writes at all: a planted line can't even propose an action.
      extraTools: file
        ? []
        : [
            createCreateTicketTool({
              principal: policyPrincipal,
              conversationId: pending.conversationId,
              executor: new IdempotentExecutor(new MemoryIdempotencyStore()),
              createTicket: async () => {
                throw new Error("create_ticket runs only after an approval");
              },
            }),
          ],
      onFirstSearchComplete: () => {
        sendReading();
        readingMarked = true;
      },
      onCheckingCitations: () => events.emit({ kind: "checking" }),
      firstSearch,
      onParagraph,
    });
    searchCapped = result.searchCapped;
    if (cancellationWatchError) {
      throw cancellationWatchError;
    }
    if (runAbort.signal.aborted || (await lock.cancelled())) {
      throw new WorkerCancelledError();
    }
    // Only the member's own stop (checked above) is a cancellation. An
    // internal abort (model error, exhausted budget or wall time) and a
    // failed search that left no cited fact have no validated answer: the turn fails as
    // unavailable, so the member sees a retryable failure instead of a
    // quiet "stopped" turn or an insufficient-evidence answer.
    if (result.aborted || result.finalResponse === BRAIN_KNOWLEDGE_UNAVAILABLE) {
      failedBecause = failureReason(result);
      throw unavailable(result, tokenMeter);
    }
    markStage("writing");
    let rawModelJson = structuredJsonFromGroundedProse(result.finalResponse, result.evidence);
    let storedEvidence = result.evidence;
    let approvalRecorded = false;
    let actionNote = false;
    let approvalFailed = false;
    if (result.pendingApproval) {
      // Second guard behind the run's policy barrier: a proposal is recorded
      // only when this turn's search produced evidence.
      approvalRecorded =
        result.evidence.length > 0 &&
        (await recordApprovalOrRefuse(input.operations, {
          assistantMessageId: pending.assistantMessageId,
          conversationId: pending.conversationId,
          principalId: input.principal.id,
          corpusGenerationId,
          result,
        }));
      actionNote = approvalRecorded;
      if (!approvalRecorded && result.earlyParagraphs > 0) {
        // The refusal below would take back paragraphs the asker has read. The turn fails instead, and can be retried.
        failedBecause = "approval_not_recorded";
        throw new WorkerUnavailableError();
      }
      if (!approvalRecorded) {
        approvalFailed = true;
        // A proposal that could not be recorded is a refusal: no card, no
        // half-recorded run, and no cited text the model wrote around it.
        rawModelJson = JSON.stringify(buildInsufficientEvidenceAnswer());
        storedEvidence = [];
      }
    }
    // The approval card reads rows recorded above, so it loads beside the completion.
    const approvalView = approvalRecorded
      ? loadApprovalViewForMessage(input.operations, pending.assistantMessageId, {
          id: input.principal.id,
        }).catch(() => {
          console.error("approval_view_load_failed");
          return null;
        })
      : Promise.resolve(null);
    // The response names its documents as a later read of the chat does, so a source never shows as a file name
    // first. Read beside the completion, so it costs no round trip, and neither the completion nor the lock waits.
    const naming = documentNamer(corpusForTitles, generationIdValue, retrievalPrincipal, storedEvidence);
    const completed = await persistThenRelease({
      persist: async () => {
        const [stored] = await Promise.all([
          completeTurn(input.operations, {
            ownerPrincipalId: input.principal.id,
            assistantMessageId: pending.assistantMessageId,
            requestId: input.requestId,
            rawModelJson,
            actionNote,
            workedOut: result.workedOut,
            missingPart: result.missingPart,
            ticketDetails: result.ticketDetails,
            file,
            scopeDocumentId: input.scopeDocumentId,
            evidence: storedEvidence,
            answerModel: result.model,
            embeddingModel: EMBEDDING_MODEL,
            embeddingDimensions: EMBEDDING_DIMENSIONS,
            promptVersion: beside?.promptVersion ?? (result.promptVersion || PROMPT_VERSION),
            retrievalConfigVersion: answerConfigVersion(input) + firstSearchVersion(firstSearch),
            corpusGenerationId,
            latencyMs: Date.now() - turnStartedAt,
            passagesRetrieved: firstSearchPassages ?? 0,
            tokenUsage: tokenMeter.totals(),
            now: Date.now(),
          }),
          stageWrites,
        ]);
        return stored;
      },
      release: () => lock.release(pending.assistantMessageId),
      // The turn's steps need the stored answer, not the lock.
      besideRelease: async (stored) =>
        recordTurnSideData(input, {
          assistantMessageId: pending.assistantMessageId,
          generationId: generationIdValue,
          sharedDocuments: await sharedDocumentsRead,
          searches,
          result,
          citationCount: new Set(stored.structuredAnswer.paragraphs.flatMap((p) => p.citations)).size,
          approvalRecorded,
          usedFile: file !== undefined,
          answerType: stored.structuredAnswer.answerType,
          reason: answerReason(stored.structuredAnswer.answerType, result, approvalFailed),
          generateMs: Date.now() - generateStartedAt,
        }),
    });
    const approval = await approvalView;
    // Done only once the answer, its evidence and its steps are stored: a
    // reader that reloads the conversation on Done finds all of them.
    events.emit({ kind: "done" });
    await events.flush();
    const name = await namerWithin(naming);
    return {
      ...withTurnDiagnostics(
        named(replayToResponse(completed), name),
        { ...result, failedModelCalls: tokenMeter.failedCalls },
        input.assumedPrincipal,
      ),
      ...(approval ? { approval } : {}),
      ...(completed.file ? { file: completed.file } : {}),
    };
  } catch (error) {
    const cancelled = await lock.cancelled().catch(() => false);
    const failure = cancelled ? new WorkerCancelledError() : error;
    events.emit({ kind: failure instanceof WorkerCancelledError ? "cancelled" : "failed" });
    const modelRun = tokenMeter.ran
      ? { answerModel: resultModelId(runtime), tokenUsage: tokenMeter.totals() }
      : undefined;
    await Promise.all([
      failTurn(input.operations, {
        assistantMessageId: pending.assistantMessageId,
        ownerPrincipalId: input.principal.id,
        errorCode:
          failure instanceof WorkerCancelledError
            ? "CANCELLED"
            : failure instanceof WorkerUnavailableError
              ? "PROVIDER_TEMPORARY"
              : failure instanceof WorkerFileGoneError
                ? "FILE_GONE"
                : "INTERNAL_ERROR",
        now: Date.now(),
        modelRun,
      }).catch(async () => {
        // Stop marks the turn failed at once, so this turn's own write is refused and only its tokens are left to store.
        if (!modelRun) {
          return;
        }
        await recordStoppedTurnUsage(input.operations, {
          assistantMessageId: pending.assistantMessageId,
          ownerPrincipalId: input.principal.id,
          modelRun,
        }).catch(() => console.error("stopped_turn_usage_write_failed"));
      }),
      recordFailedTurnStep(
        input.operations,
        pending.assistantMessageId,
        failure instanceof WorkerCancelledError ? "stopped" : (failedBecause ?? "internal_error"),
        searchCapped,
      ),
      stageWrites,
    ]);
    await lock.release(pending.assistantMessageId).catch(() => undefined);
    await events.flush();
    throw storedTurnFailure(mapStoreError(failure));
  } finally {
    cancellationWatchStop.abort();
    await cancellationWatch;
  }
}

/** How long the file pass may take. The run's own time starts after it. */
const FILE_PASS_MS = 30_000;
/** Enough to know what "and the second one?" is about. */
const EARLIER_QUESTIONS = 3;

/** What the file says about the question, in its own words. */
function quotesOf(
  runtime: TurnRuntime | undefined,
  text: string,
  question: string,
  history: StoredHistoryTurn[],
  signal: AbortSignal,
): Promise<string[]> {
  if (!runtime?.quoteFile) throw new Error("no model reads files here");
  return runtime.quoteFile({
    text,
    question,
    earlierQuestions: history.slice(-EARLIER_QUESTIONS).map((turn) => turn.question),
    signal: toolDeadlineSignal(FILE_PASS_MS, signal),
  });
}

/** Why a run with no answer to store failed. */
function failureReason(result: RunForSideData): TurnReason {
  if (result.budgetStop) return result.budgetStop;
  if (result.aborted) return "model_error";
  // Only a search that ran and threw sets `searchFailed`; otherwise the model's call never reached one.
  return result.searchFailed ? "search_failed" : "invalid_search_call";
}

/** Why a stored or returned answer is a refusal. Another answer has a reason only when a budget cut the run short. */
function answerReason(answerType: string, result: RunForSideData, approvalFailed = false): TurnReason | undefined {
  if (answerType === "grounded") return undefined;
  if (answerType !== "insufficient_evidence") return result.budgetStop;
  if (approvalFailed) return "approval_not_recorded";
  if (result.budgetStop) return result.budgetStop;
  if (result.ticketDetails) return "ticket_details_missing";
  // Before `refusalReason`: a model that refuses without searching reads as a search that found nothing.
  if (!result.toolCalls.some((call) => call.tool === SEARCH_KNOWLEDGE_TOOL)) return "no_search";
  if (result.refusalReason) return result.refusalReason;
  // The host's own rejections are stored as refusals too, and aren't the model saying it found nothing.
  const final = result.finalResponse.trim();
  if (final === BRAIN_MUST_RETRIEVE) return "no_search";
  if (final !== BRAIN_NOT_ENOUGH_EVIDENCE) return "invalid_draft";
  return result.evidence.length > 0 ? "model_abstained_with_evidence" : "model_abstained";
}

/** The one-step trace of a turn that failed. Best-effort, like every trace write. */
async function recordFailedTurnStep(
  db: OperationsDatabase,
  assistantMessageId: string,
  reason: TurnReason,
  capped = false,
): Promise<void> {
  try {
    await recordTurnSteps(db, assistantMessageId, [resultStep("unavailable", reason, capped)]);
  } catch {
    console.error("turn_steps_write_failed");
  }
}

/** The error of a turn with no answer. The error is the same whatever the cause, so a failed search is noted on the meter. */
function unavailable(result: RunForSideData, meter: TokenMeter): WorkerUnavailableError {
  // An aborted run ended on a model error or an exhausted budget, whatever its searches did.
  meter.endedByFailedSearch = result.searchFailed && !result.aborted;
  return new WorkerUnavailableError();
}

/**
 * Wraps a runtime so the first model call after the first search says Writing
 * on the turn's live channel (later calls repeat it, which the emitter drops).
 */
function withWritingSignal(
  runtime: TurnRuntime,
  searched: () => boolean,
  events: TurnEmitter,
): TurnRuntime {
  return {
    ...runtime,
    stream: (...args: Parameters<AgentRuntime["stream"]>) => {
      if (searched()) {
        events.emit({ kind: "writing" });
      }
      return runtime.stream(...args);
    },
  };
}

async function watchCancellation(
  lock: ConversationLockStub,
  runAbort: AbortController,
  stop: AbortSignal,
): Promise<void> {
  while (!stop.aborted && !runAbort.signal.aborted) {
    if (await lock.cancelled()) {
      runAbort.abort();
      return;
    }
    await waitForCancellationPoll(stop);
  }
}

function waitForCancellationPoll(stop: AbortSignal): Promise<void> {
  return new Promise((resolve) => {
    const timer = setTimeout(finish, 250);
    stop.addEventListener("abort", finish, { once: true });
    function finish() {
      clearTimeout(timer);
      stop.removeEventListener("abort", finish);
      resolve();
    }
  });
}

/**
 * How many documents the turn searches: the one it's about, or every one the asker can read in the active
 * generation, through the same ACL predicate as retrieval. Null when it cannot be computed (no corpus, or a
 * read failure), in which case the progress route computes it on demand.
 */
async function readableDocumentCount(
  input: ExecuteTurnInput,
  generationId: string | null,
  principal: Principal,
): Promise<number | null> {
  if (!input.corpus || !generationId) {
    return 0;
  }
  if (input.scopeDocumentId !== undefined) {
    // Checked as readable before the turn started.
    return 1;
  }
  try {
    return await countReadableDocuments(
      input.corpus as unknown as SqlExecutor,
      generationId,
      principal,
    );
  } catch {
    return null;
  }
}

function knowledgeGenerationId(input: ExecuteTurnInput): Promise<string | null> {
  if (!input.corpus) {
    return Promise.resolve(null);
  }
  return activeGenerationId(input.corpus as unknown as SqlExecutor);
}

/** Adds each document's catalog title and dates to evidence rows. */
type DocumentNamer = (rows: CitedRetrievalResult[]) => CitedRetrievalResult[];

/**
 * A namer for the documents of this evidence, as a stored conversation returns them. Every row came from the turn's
 * authorized search, so the reader may see its document's title. A failed lookup leaves the file names.
 */
async function documentNamer(
  corpus: SqlExecutor | undefined,
  generationId: string | null,
  principal: Principal,
  evidence: CitedRetrievalResult[],
): Promise<DocumentNamer> {
  const ids = [...new Set(evidence.flatMap((item) => (item.documentId ? [item.documentId] : [])))];
  if (!corpus || !generationId || ids.length === 0) {
    return (rows) => rows;
  }
  try {
    const [titles, dates] = await Promise.all([
      loadCatalogTitles(corpus, generationId, ids),
      loadEvidenceDates(corpus, principal, ids.map((documentId) => ({ generationId, documentId }))),
    ]);
    return (rows) =>
      rows.map((item): ChatEvidenceRow => ({
        ...item,
        documentTitle: titles.get(item.documentId ?? "") ?? null,
        ...(item.documentId ? dates.get(evidenceDatesKey(generationId, item.documentId)) : undefined),
      }));
  } catch {
    console.error("evidence_titles_load_failed");
    return (rows) => rows;
  }
}

/** How long a finished answer waits for its documents' titles before it goes out without them. */
const TITLE_WAIT_MS = 1000;

async function inTime<T>(loading: Promise<T>, otherwise: T, slowCode: string): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const late = new Promise<T>((resolve) => {
    timer = setTimeout(() => {
      console.error(slowCode);
      resolve(otherwise);
    }, TITLE_WAIT_MS);
  });
  try {
    return await Promise.race([loading, late]);
  } finally {
    clearTimeout(timer);
  }
}

/** A late namer leaves the file names. */
const namerWithin = (naming: Promise<DocumentNamer>): Promise<DocumentNamer> =>
  inTime(naming, (rows) => rows, "evidence_titles_load_slow");

function named(response: GroundedAnswerResponse, name: DocumentNamer): GroundedAnswerResponse {
  return { ...response, retrieval: { ...response.retrieval, results: name(response.retrieval.results) } };
}

type ScopableSearch = {
  search(
    args: Parameters<KnowledgePipeline["search"]>[0] & { documentId?: string },
  ): ReturnType<KnowledgePipeline["search"]>;
};

function knowledgePipelineFor(
  input: ExecuteTurnInput,
  generationId: string | null,
  ai: WorkersAiRunner | undefined,
): ScopableSearch {
  if (!input.corpus || !generationId) {
    return emptyPipeline();
  }
  return new CloudflareKnowledgePipeline({
    db: input.corpus,
    vectorize: input.vectorize ?? null,
    ai: ai ?? { run: async () => ({ data: [] }) },
    reranker: ai ? new WorkersAiReranker(ai) : new FakeReranker(),
    generationId,
    fingerprint: REAL_STACK_FINGERPRINT,
  });
}

function emptyPipeline(): ScopableSearch {
  return {
    search: async ({ query }) => ({
      hits: [],
      trace: {
        query,
        finalChunkIds: [],
        vectorScores: {},
        keywordScores: {},
        fusedScores: {},
        rerankScores: {},
        fingerprint: fingerprintId(REAL_STACK_FINGERPRINT),
      },
    }),
  };
}

/**
 * The turn's chat runtime. The agent loop, citation repair and coverage share
 * one model and one runner, so a turn never mixes models. An eval override
 * always runs its Workers AI candidate.
 */
export function liveRuntime(
  ai: WorkersAiRunner | undefined,
  choice: AnswerModelChoice = {},
  meter?: TokenMeter,
  /** When given, every AI Gateway call records its outcome as an ai_gateway health event. */
  operations?: OperationsDatabase,
  /** Stream the agent loop's text. `ai` must read `onText` (`withStreamedChat`). */
  streamText = false,
): TurnRuntime | undefined {
  if (!ai) {
    return undefined;
  }
  const { model, runner, onVertex } = answerModel({ ...choice, ai, meter, operations });
  return {
    model,
    stream: createWorkersAiChatStream(
      runner,
      onVertex ? VERTEX_GATEWAY_READING : undefined,
      streamText,
      answerReasoningEffort(choice),
    ),
    repairGroundedAnswer: createWorkersAiCitationRepair(runner, model.id),
    coverAnswerParts: createWorkersAiCoveragePass(runner, model.id),
    quoteFile: createFileQuotePass(runner, model.id),
    systemPrompt: LIVE_KNOWLEDGE_SYSTEM_PROMPT,
  };
}

function resultModelId(runtime: AgentRuntime | undefined): string {
  return runtime?.model.id ?? CHAT_MODEL_ID;
}

function historyToAgentMessages(history: StoredHistoryTurn[], modelId: string): AgentMessage[] {
  const messages: AgentMessage[] = [];
  for (const turn of history) {
    messages.push({ role: "user", content: turn.question, timestamp: Date.now() });
    messages.push({
      role: "assistant",
      content: [{ type: "text", text: turn.answer }],
      api: "openai-completions",
      provider: "cloudflare-workers-ai",
      model: modelId,
      usage: {
        input: 0,
        output: 0,
        cacheRead: 0,
        cacheWrite: 0,
        totalTokens: 0,
        cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 },
      },
      stopReason: "stop",
      timestamp: Date.now(),
    });
  }
  return messages;
}

function withTurnDiagnostics(
  response: GroundedAnswerResponse,
  result: {
    vectorDegradedCount: number;
    extractionTruncatedCount?: number;
    failedModelCalls: number;
    searchFailed: boolean;
    refusalReason?: string;
    turnReason?: TurnReason;
    searchCapped: boolean;
  },
  assumedPrincipal: Principal | undefined,
): GroundedAnswerResponse {
  return {
    ...response,
    ...(result.vectorDegradedCount > 0
      ? { vectorDegradedCount: result.vectorDegradedCount }
      : {}),
    ...(result.extractionTruncatedCount
      ? { extractionTruncatedCount: result.extractionTruncatedCount }
      : {}),
    ...(result.failedModelCalls > 0 ? { failedModelCalls: result.failedModelCalls } : {}),
    ...(result.searchFailed ? { searchFailed: true as const } : {}),
    ...(result.refusalReason ? { refusalReason: result.refusalReason } : {}),
    ...(result.turnReason ? { turnReason: result.turnReason } : {}),
    ...(result.searchCapped ? { searchCapped: true as const } : {}),
    ...(assumedPrincipal
      ? {
          assumedPrincipal: {
            userId: assumedPrincipal.userId,
            roles: [...assumedPrincipal.roles],
            departments: [...assumedPrincipal.departments],
          },
        }
      : {}),
  };
}

function responseFromAgent(
  question: string,
  { finalResponse, model, workedOut, missingPart }: Pick<RunForSideData, "finalResponse" | "model" | "workedOut" | "missingPart">,
  evidence: GroundedAnswerResponse["retrieval"]["results"],
  configVersion: string,
  oneDocument: boolean,
): GroundedAnswerResponse {
  const raw = structuredJsonFromGroundedProse(finalResponse, evidence);
  const structured = answerFromEvidence(raw, evidence, { workedOut, missingPart, oneDocument });
  return {
    question,
    answer: structuredAnswerToText(structured),
    answerModel: model,
    structuredAnswer: structured,
    retrieval: {
      embeddingModel: EMBEDDING_MODEL,
      embeddingDimensions: EMBEDDING_DIMENSIONS,
      results: evidence,
    },
    // The ephemeral eval path pins the answer-pipeline build so a resumed
    // eval can refuse to mix rows produced by different Brain builds.
    promptVersion: PROMPT_VERSION,
    retrievalConfigVersion: configVersion,
  };
}

function replayToResponse(replay: {
  conversationId: string;
  assistantMessageId: string;
  question: string;
  answer: string;
  answerModel: string;
  structuredAnswer: GroundedAnswerResponse["structuredAnswer"];
  retrieval: GroundedAnswerResponse["retrieval"];
  corpusGenerationId?: string | null;
  retrievalConfigVersion?: string | null;
  promptVersion?: string | null;
}): GroundedAnswerResponse {
  return {
    question: replay.question,
    answer: replay.answer,
    answerModel: replay.answerModel,
    structuredAnswer: replay.structuredAnswer,
    retrieval: replay.retrieval,
    conversationId: replay.conversationId,
    assistantMessageId: replay.assistantMessageId,
    corpusGenerationId: replay.corpusGenerationId,
    retrievalConfigVersion: replay.retrievalConfigVersion,
    ...(replay.promptVersion ? { promptVersion: replay.promptVersion } : {}),
  };
}

function mapStoreError(error: unknown): unknown {
  if (error instanceof ConversationStoreError && error.message === "FORBIDDEN") {
    return new WorkerForbiddenError();
  }
  if (error instanceof ConversationStoreError && error.message === "FILE_GONE") {
    return new WorkerFileGoneError();
  }
  if (error instanceof ConversationStoreError) {
    return new WorkerValidationError();
  }
  return error;
}

type RunForSideData = Awaited<ReturnType<typeof runKnowledgeAgent>>;

/**
 * Records the pending approval of a proposed write. Returns false (and leaves no
 * approval row behind) when it cannot be recorded, so the caller refuses.
 */
async function recordApprovalOrRefuse(
  db: OperationsDatabase,
  input: {
    assistantMessageId: string;
    conversationId: string;
    principalId: string;
    corpusGenerationId: string;
    result: RunForSideData;
  },
): Promise<boolean> {
  const binding = input.result.pendingApprovalBinding;
  if (!binding) {
    console.error("approval_binding_missing");
    return false;
  }
  try {
    await recordPendingApproval(db, {
      assistantMessageId: input.assistantMessageId,
      conversationId: input.conversationId,
      principalId: input.principalId,
      model: input.result.model,
      promptVersion: input.result.promptVersion || PROMPT_VERSION,
      corpusGenerationId: input.corpusGenerationId,
      toolCalls: input.result.toolCalls,
      binding,
      now: Date.now(),
    });
    return true;
  } catch {
    console.error("approval_record_failed");
    // A run created before the failure must not stay open.
    await db
      .prepare(
        `UPDATE agent_runs SET status = 'failed', updated_at = ?
         WHERE id = ? AND status IN ('running', 'pending_approval')
           AND NOT EXISTS (SELECT 1 FROM approvals WHERE run_id = agent_runs.id)`,
      )
      .bind(Date.now(), `run-approval-${input.assistantMessageId}`)
      .run()
      .catch(() => undefined);
    return false;
  }
}

/**
 * Trace and admin data of a completed turn. Every write is best-effort: a
 * failure is logged with a fixed code and never fails or changes the turn.
 */
async function recordTurnSideData(
  input: ExecuteTurnInput,
  turn: {
    assistantMessageId: string;
    generationId: string | null;
    sharedDocuments: number | null;
    searches: SearchRecord[];
    result: RunForSideData;
    citationCount: number;
    approvalRecorded: boolean;
    usedFile: boolean;
    answerType: string;
    reason?: TurnReason;
    generateMs: number;
  },
): Promise<void> {
  const toolProposals = turn.result.toolCalls
    .filter((call) => call.tool !== "search_knowledge")
    .map((call) => call.tool);
  try {
    await recordTurnSteps(
      input.operations,
      turn.assistantMessageId,
      buildTurnSteps({
        generationId: turn.generationId,
        sharedDocuments: turn.sharedDocuments,
        searches: turn.searches,
        relevanceFloor: REAL_STACK_FINGERPRINT.relevanceFloor,
        model: turn.result.model,
        citationCount: turn.citationCount,
        toolProposals,
        usedFile: turn.usedFile,
        question: input.question,
        approvalState: turn.approvalRecorded ? "pending" : null,
        answerType: turn.answerType,
        reason: turn.reason,
        capped: turn.result.searchCapped,
        generateMs: turn.generateMs,
      }),
    );
  } catch {
    console.error("turn_steps_write_failed");
  }
  if (turn.answerType !== "insufficient_evidence" || !input.corpus || !turn.generationId) {
    return;
  }
  try {
    const best = turn.searches
      .flatMap((search) => (search.trace.bestBelowFloor ? [search.trace.bestBelowFloor] : []))
      .sort((left, right) => right.score - left.score)[0];
    if (!best) {
      return;
    }
    const row = await input.corpus
      .prepare(
        `SELECT department FROM document_catalog
         WHERE generation_id = ? AND document_id = ? AND access_scope <> 'private'`,
      )
      .bind(turn.generationId, best.documentId)
      .first<{ department: string | null }>();
    if (!row?.department) {
      return;
    }
    await input.operations
      .prepare(
        `UPDATE messages SET best_candidate_department = ? WHERE id = ? AND role = 'assistant'`,
      )
      .bind(row.department, turn.assistantMessageId)
      .run();
  } catch {
    console.error("best_candidate_department_write_failed");
  }
}
