import { AccessJwtUnavailable, AccessJwtVerifier } from "../../../src/lib/auth/access-jwt";
import type { DirectoryRecord } from "../../../src/lib/auth/principal";
import {
  AssumedPrincipalForbidden,
  AssumedPrincipalInvalid,
  authenticateWorkerRequest,
  parseAssumedPrincipal,
  parseAssumePrincipalId,
} from "../../../src/lib/auth/worker-identity";
import { hasOperatorAccess, isAdminPrincipal, requireAdmin } from "../../../src/lib/auth/admin";
import { runViewAsTurn } from "../../../src/lib/brain/view-as-turn";
import { EarlyParagraphsConfigError, resolveEarlyParagraphs } from "../../../src/lib/agent/early-paragraphs";
import { FirstSearchConfigError, resolveFirstSearch } from "../../../src/lib/agent/first-search";
import { parseBoundedId } from "../../../src/lib/cf/bounded-id";
import { writeOperationalLog, errorCause } from "../../../src/lib/cf/operational-log";
import { resolveRequestId, withRequestId } from "../../../src/lib/cf/request-id";
import { VERSION_HEADER } from "../../../src/lib/cf/version-header";
import { turnFailureCode, type TurnProgress, type TurnProgressReply } from "../../../src/lib/cf/turn-progress";
import { turnChannelName } from "../../../src/lib/cf/turn-events";
import { assertWorkerStartup } from "../../../src/lib/cf/startup";
import { toPublicWorkerError, WorkerForbiddenError, WorkerValidationError, workerErrorResponse } from "../../../src/lib/cf/worker-errors";
import { isWorkflowAlreadyExists, workflowInstanceId } from "../../../src/lib/ingest/workflow-id";
import {
  clientApprovalMatchesServer,
  loadAgentReplay,
  serverOwnedApprovalBinding,
  upsertApproval,
} from "../../../src/lib/store/agent-runs";
import {
  assertConversationOwner,
  ConversationStoreError,
  failTurn,
  loadOwnedTurnHandleByRequestId,
  loadOwnedTurnProgressByRequestId,
  type OperationsDatabase,
} from "../../../src/lib/store/conversations";
import {
  LOAD_PRINCIPAL_SQL,
  type PrincipalDirectoryRow,
} from "../../../src/lib/store/principal-directory";
import { evaluateToolPolicy, type ApprovalBinding } from "../../../src/lib/agent/policy";
import { SUPPORT_DESK_CONNECTOR_ID, type BrainConfig } from "../../../src/lib/contracts/brain-config";
import { CHAT_FILES_ID } from "../../../src/lib/contracts/chat-files";
import { CONNECTED_APPS_ID } from "../../../src/lib/contracts/connected-apps";
import {
  EvalModelOverrideForbidden,
  EvalModelOverrideInvalid,
  parseEvalModelOverride,
  parseEvalFirstSearch,
  parseEvalReasoningEffort,
} from "../../../src/lib/models/eval-override";
import { handleChangePassword, handlePublicAuthRoute, isPublicAuthPath } from "../../../src/lib/auth/session-routes";
import {
  createDemoVisitor,
  pruneLoginAttempts,
  resolveSessionPrincipal,
} from "../../../src/lib/auth/session-account";
import {
  assertDemoConfiguration,
  DEMO_READ_ONLY_MESSAGE,
  demoRequestAllowed,
  isDemoMode,
} from "../../../src/lib/demo/demo-mode";
import { cleanupDemoVisitors } from "../../../src/lib/demo/demo-cleanup";
import { createDemoRuntime, DEMO_MODEL_ID } from "../../../src/lib/demo/demo-runtime";
import { executeTurn } from "../../../src/lib/brain/execute-turn";
import {
  EVAL_STEP_DELAY_SECONDS,
  advanceEvalRun,
  parseEvalRunMessage,
  type EvalRunMessage,
} from "../../../src/lib/brain/eval-run";
import {
  ensureLoopbackPrincipal,
  LOOPBACK_DEPARTMENTS,
  LOOPBACK_ROLES,
} from "../../../src/lib/store/loopback-principal";
import {
  deleteConversation,
  listRecentConversations,
  loadConversationForUi,
} from "../../../src/lib/store/conversation-queries";
import { loadCorpusStatus, loadKnowledgeInventory } from "../../../src/lib/store/knowledge-inventory";
import type { CorpusStatus, ShellResponse, WorkspaceIdentity } from "../../../src/lib/contracts/shell";
import type { EmbeddingStorageStatus } from "../../../src/lib/rag/storage-records";
import { loadWorkspaceBranding } from "../../../src/lib/store/workspace-settings";
import { seedDocumentOwnerId, stampPrivateOwner } from "../../../src/lib/store/owned-seed";
import { mayPromoteGeneration } from "../../../src/lib/store/promote-auth";
import {
  latestReadyOrActiveGenerationId,
  loadSeedDocumentsFromGeneration,
  mergeSeedDocuments,
  seedCorpusDocuments,
  type SeedDocumentInput,
} from "../../../src/lib/store/corpus-seed";
import { limitsHold, pruneQuestionCounts } from "../../../src/lib/store/question-counts";
import { deleteQuietChats, loadChatRetention, loadChatRetentionView } from "../../../src/lib/store/chat-retention";
import { finishErases } from "../../../src/lib/store/erase-person";
import { pruneEndedInvites } from "../../../src/lib/store/invites";
import { pruneQuestionWords } from "../../../src/lib/store/to-fix";
import { sweepChatFiles } from "../../../src/lib/store/chat-files";
import { interruptStaleEvalRuns } from "../../../src/lib/store/eval-runs";
import { getGithubConnector } from "../../../src/lib/store/connectors";
import { listDriveFolders } from "../../../src/lib/store/drive-folders";
import { connectorStatus } from "../../../src/lib/store/connector-states";
import { activeGenerationId, getGeneration, promoteGeneration, type SqlExecutor } from "../../../src/lib/store/corpus-d1";
import type { WorkersAiRunner } from "../../../src/lib/embeddings/workers-ai-embed";
import type { CorpusSql, VectorizeIndex } from "../../../src/lib/retrieve/cloudflare-pipeline";
import { countReadableActiveDocuments } from "../../../src/lib/acl/access";
import { backfillDocumentCatalog } from "../../../src/lib/store/document-catalog";
import { answerConfigVersion } from "../../../src/lib/models/answer-model";
import { chatModelFor, SELECTED_MODELS } from "../../../src/lib/models/selection";
import {
  ChatBackendConfigError,
  resolveChatBackend,
  type ChatBackendEnv,
} from "../../../src/lib/models/chat-backend";
import { REAL_STACK_FINGERPRINT } from "../../../src/lib/retrieve/fingerprint";
import { ConversationRunLock } from "./conversation-lock";
import { latestUnseenOutcomeAt } from "../../../src/lib/store/document-requests";
import { chatFilesCanRun, chatFilesOn, handleChatFilesRoute } from "./routes/chat-files";
import { handleChatRoute, pendingTurnProgress, resolveTurnRepeat, resolveTurnRetry } from "./routes/chat";
import type { TurnRequestBody } from "../../../src/lib/contracts/chat";
import { handleTurnEventsRoute } from "./routes/turn-events";
import { handleAdminChangesRoute } from "./routes/admin-changes";
import { handleAdminConnectorsRoute } from "./routes/admin-connectors";
import { handleConnectedAppsRoute, ownConnectedApps } from "./routes/connected-apps";
import { connectedAppsRuntime, type ConnectedAppsEnv } from "./connected-apps/config";
import { handleConnectedAppsProtocol } from "./connected-apps/oauth";
import { handleAdminDriveRoute, runDriveMaintenance, type DriveEnv } from "./routes/admin-drive";
import { handleAdminGithubRoute } from "./routes/admin-github";
import { handleAdminPeopleRoute } from "./routes/admin-people";
import { handleAdminWorkspaceRoute, handleChatRetentionRoute, handleWorkspaceRoute } from "./routes/workspace";
import { handleAdminMetricsRoute } from "./routes/admin-metrics";
import { handleAdminFixesRoute } from "./routes/admin-fixes";
import { handleAdminToFixRoute } from "./routes/admin-to-fix";
import { handleDeepHealthRoute } from "./routes/health-deep";
import { handleDictationModelRoute } from "./routes/dictation-model";
import { handleLibraryRoute } from "./routes/documents";
import { handleTicketRoute } from "./routes/tickets";
import { handleAdminSourcesRoute, runSourcesMaintenance, type SourcesEnv } from "./routes/admin-sources";
import { ApprovalWorkflow } from "./approval-workflow";
import {
  DURABLE_RESUME_TOOLS,
  enqueueRecoverableApprovalResumes,
  parseApprovalResumeMessage,
  resumeApprovedAgentRun,
} from "./approval-resume";

export { ConversationRunLock, ApprovalWorkflow };

export type BrainEnv = ChatBackendEnv & Pick<ConnectedAppsEnv, "PUBLIC_ORIGIN" | "OAUTH_KV"> & {
  /** Who makes the first search of a conversation's first question: model (unset) or host. */
  FIRST_SEARCH?: string;
  /** Whether the asker sees each paragraph once it is checked: off or on. */
  EARLY_PARAGRAPHS?: string;
  /** This version's own details. Its tag is the commit CI deployed; unbound in development. */
  CF_VERSION_METADATA?: { tag: string };
  RUNTIME_ENV?: string;
  IDENTITY_MODE?: string;
  RESOURCES_PROVISIONED?: string;
  WRANGLER_ACCESS_DEV?: string;
  LOOPBACK_RUNTIME?: string;
  ACCESS_TEAM_DOMAIN?: string;
  ACCESS_AUD?: string;
  LOOPBACK_SUBJECT?: string;
  DEMO_MODE?: string;
  /** The connector public key (a JWK). Brain can seal a token but never open one. */
  CONNECTOR_TOKEN_PUBLIC_KEY?: string;
  /** The secret that opens GET /health/deep. Unset: the check answers 404. */
  HEALTH_CHECK_TOKEN?: string;
  OPERATIONS_DB: {
    prepare(query: string): {
      bind(...values: unknown[]): {
        first<T>(): Promise<T | null>;
        run(): Promise<{ meta?: { changes?: number } }>;
        all<T>(): Promise<{ results: T[] }>;
      };
      first<T>(): Promise<T | null>;
      run(): Promise<{ meta?: { changes?: number } }>;
      all<T>(): Promise<{ results: T[] }>;
    };
    batch(statements: unknown[]): Promise<unknown>;
  };
  CONVERSATION: {
    idFromName(name: string): unknown;
    get(id: unknown): ConversationRunLock;
    getByName(name: string): ConversationRunLock;
  };
  APPROVAL_WORKFLOW?: {
    create(options: {
      id?: string;
      params: { runId: string; binding: ApprovalBinding };
      retention: { successRetention: "1 day"; errorRetention: "1 day" };
    }): Promise<{ id: string }>;
    get(id: string): Promise<{
      sendEvent(event: { type: string; payload: unknown }): Promise<void>;
    }>;
  };
  /** Approval resumes, and eval run steps (POST /admin/evals/runs). */
  APPROVAL_RESUME_QUEUE?: Queue<{ runId: string; idempotencyKey: string } | EvalRunMessage>;
  CORPUS_DB?: OperationsDatabase;
  VECTORIZE?: VectorizeIndex;
  AI?: WorkersAiRunner;
};

let accessVerifier: AccessJwtVerifier | undefined;

function parseJsonList(value: string | string[]): string[] {
  if (Array.isArray(value)) {
    return value;
  }
  return JSON.parse(value) as string[];
}

async function loadDirectory(
  env: BrainEnv,
  subject: string,
  kind: "user" | "service_token",
) {
  const row = await env.OPERATIONS_DB.prepare(LOAD_PRINCIPAL_SQL)
    .bind(subject, kind)
    .first<PrincipalDirectoryRow>();
  if (!row) {
    return null;
  }
  return {
    id: row.id,
    subject: row.subject,
    kind: row.kind,
    roles: parseJsonList(row.roles),
    departments: parseJsonList(row.departments),
  };
}

function verifyAccess(env: BrainEnv, token: string) {
  if (!env.ACCESS_TEAM_DOMAIN || !env.ACCESS_AUD) {
    return Promise.reject(new AccessJwtUnavailable("Access is not configured"));
  }
  accessVerifier ??= new AccessJwtVerifier({
    teamDomain: env.ACCESS_TEAM_DOMAIN,
    audience: env.ACCESS_AUD,
  });
  return accessVerifier.verify(token);
}

function json(body: unknown, requestId: string, status = 200): Response {
  return Response.json(body, {
    status,
    headers: withRequestId(new Headers(), requestId),
  });
}

async function requireConversationOwner(
  env: BrainEnv,
  conversationId: string,
  principalId: string,
): Promise<void> {
  try {
    await assertConversationOwner(
      env.OPERATIONS_DB as OperationsDatabase,
      conversationId,
      principalId,
    );
  } catch (error) {
    if (error instanceof ConversationStoreError && error.message === "FORBIDDEN") {
      throw new WorkerForbiddenError();
    }
    throw error;
  }
}

function requireOperator(roles: string[]): void {
  if (!hasOperatorAccess(roles)) {
    throw new WorkerForbiddenError();
  }
}

function turnDeps(env: BrainEnv, principal: DirectoryRecord) {
  return {
    operations: env.OPERATIONS_DB as OperationsDatabase,
    corpus: env.CORPUS_DB as CorpusSql | undefined,
    vectorize: env.VECTORIZE,
    ai: env.AI,
    chatBackend: resolveChatBackend(env),
    // The demo's scripted runtime makes its own searches.
    firstSearch: isDemoMode(env) ? "model" : resolveFirstSearch(env),
    earlyParagraphs: isDemoMode(env) ? "off" : resolveEarlyParagraphs(env),
    // The demo has no model binding: the scripted runtime answers instead.
    runtime: isDemoMode(env) ? createDemoRuntime() : undefined,
    lockFor: (conversationId: string) => env.CONVERSATION.getByName(conversationId),
    // One live channel per turn, named by the asker: no one else can open it.
    eventsFor: (turnRequestId: string) => env.CONVERSATION.getByName(turnChannelName(principal.id, turnRequestId)),
    principal,
    uncounted: !limitsHold(env),
  };
}

/** The demo's public sign-in: a new visitor with full read grants and a session. */
async function demoVisitorResponse(env: BrainEnv, requestId: string): Promise<Response> {
  const db = env.OPERATIONS_DB as OperationsDatabase;
  await db.prepare("PRAGMA foreign_keys = ON").run();
  const result = await createDemoVisitor(db, {
    roles: LOOPBACK_ROLES,
    departments: LOOPBACK_DEPARTMENTS,
  });
  // A hard hourly ceiling behind the web Worker's per-address rate limit: a
  // flood fills this, not the database.
  if (!result) {
    return json(
      { code: "UNAVAILABLE", message: "The demo is busy. Try again in a few minutes." },
      requestId,
      503,
    );
  }
  return json({ user: result.user, sessionToken: result.sessionToken }, requestId, 201);
}

/** What `/knowledge` and `/shell` report when no corpus database is bound. */
const NO_CORPUS_STATUS: EmbeddingStorageStatus = {
  storedDocuments: 0,
  storedChunks: 0,
  embeddedChunks: 0,
  lastRunStatus: "not_started",
  lastRunMessage: null,
  lastEmbeddedAt: null,
  activeVersionId: null,
  readyVersionId: null,
  corpusStatus: "not_started",
};

/** The `/whoami` body: the readable count (one statement, the active generation joined in) and the account's name run beside each other. */
async function identityBody(env: BrainEnv, principal: DirectoryRecord): Promise<WorkspaceIdentity> {
  const corpus = env.CORPUS_DB as SqlExecutor | undefined;
  const [readableDocumentCount, account] = await Promise.all([
    corpus
      ? countReadableActiveDocuments(corpus, {
          userId: principal.id,
          roles: principal.roles,
          departments: principal.departments,
        })
      : 0,
    // Only session accounts have a name and email; loopback and service tokens get null.
    principal.kind === "user" && env.OPERATIONS_DB
      ? (env.OPERATIONS_DB as OperationsDatabase)
          .prepare(`SELECT name, email FROM auth_users WHERE id = ?`)
          .bind(principal.id)
          .first<{ name: string; email: string }>()
      : null,
  ]);
  return {
    id: principal.id,
    kind: principal.kind,
    subject: principal.subject,
    name: account?.name ?? null,
    email: account?.email ?? null,
    roles: principal.roles,
    departments: principal.departments,
    isAdmin: isAdminPrincipal(principal),
    department: principal.departments[0] ?? null,
    readableDocumentCount,
  };
}

const SERVICE_HEALTH_RETENTION_MS = 24 * 60 * 60 * 1000;

const brainWorker = {
  async fetch(request: Request, env: BrainEnv, _ctx?: unknown): Promise<Response> {
    const started = Date.now();
    const requestId = resolveRequestId(request.headers);
    let operation = "fetch";
    try {
      const { identityMode } = assertWorkerStartup(env);
      assertDemoConfiguration(env);
      // A chat backend that can't run fails every request, health included.
      const chatBackend = resolveChatBackend(env);
      // So does an unknown FIRST_SEARCH or EARLY_PARAGRAPHS.
      resolveFirstSearch(env);
      resolveEarlyParagraphs(env);
      const demo = isDemoMode(env);
      const path = new URL(request.url).pathname;
      const publicHealth = request.method === "GET" && path === "/health";
      if (publicHealth) {
        operation = "health";
        writeOperationalLog({
          requestId,
          operation,
          status: "ok",
          durationMs: Date.now() - started,
        });
        const headers = new Headers({ [VERSION_HEADER]: env.CF_VERSION_METADATA?.tag ?? "" });
        return new Response("ok", { headers: withRequestId(headers, requestId) });
      }

      // Before identity: the scheduled check carries its own token.
      const deepHealthResponse = await handleDeepHealthRoute({ request, path, env, requestId });
      if (deepHealthResponse) {
        return deepHealthResponse;
      }

      const workspaceResponse = await handleWorkspaceRoute({ request, path, env, requestId, started });
      if (workspaceResponse) {
        return workspaceResponse;
      }

      // Before identity: apps carry their own tokens here, and a session cookie counts for nothing.
      const connectedApps = connectedAppsRuntime(env);
      const protocolResponse = await handleConnectedAppsProtocol({ request, path, runtime: connectedApps, requestId, started });
      if (protocolResponse) {
        return protocolResponse;
      }

      if (path === "/auth/demo" && request.method === "POST") {
        operation = "auth-demo";
        if (!demo) {
          throw new WorkerForbiddenError();
        }
        const response = await demoVisitorResponse(env, requestId);
        writeOperationalLog({
          requestId,
          operation,
          status: response.ok ? "ok" : "error",
          durationMs: Date.now() - started,
        });
        return response;
      }

      // Demo visitors are signed in by /auth/demo only: password sign-in,
      // invite accept and reset links are closed. Sign out stays open.
      if (demo && isPublicAuthPath(request.method, path) && path !== "/auth/logout") {
        writeOperationalLog({
          requestId,
          operation: "demo-read-only",
          status: "error",
          durationMs: Date.now() - started,
          errorCode: "FORBIDDEN",
        });
        return json({ code: "FORBIDDEN", message: DEMO_READ_ONLY_MESSAGE }, requestId, 403);
      }

      const authResponse = await handlePublicAuthRoute({
        request,
        path,
        identityMode,
        db: env.OPERATIONS_DB as OperationsDatabase,
        requestId,
      });
      if (authResponse) {
        operation = path.slice(1);
        writeOperationalLog({
          requestId,
          operation,
          status: authResponse.ok ? "ok" : "error",
          durationMs: Date.now() - started,
        });
        return authResponse;
      }

      if (identityMode === "loopback") {
        await ensureLoopbackPrincipal(
          env.OPERATIONS_DB as OperationsDatabase,
          env.LOOPBACK_SUBJECT ?? "dev@localhost",
        );
      }
      // No PRAGMA foreign_keys here: D1 enforces foreign keys on every query and a query can't turn that off
      // (developers.cloudflare.com/d1/sql-api/foreign-keys), so it was a wasted round trip on every request.
      const principal = await authenticateWorkerRequest({
        identityMode,
        headers: request.headers,
        loopbackSubject: env.LOOPBACK_SUBJECT,
        requirePrincipal: true,
        verifyAccess: (token) => verifyAccess(env, token),
        loadDirectory: (subject, kind) => loadDirectory(env, subject, kind),
        loadSession: (token) =>
          resolveSessionPrincipal(env.OPERATIONS_DB as OperationsDatabase, token),
      });
      if (!principal) {
        throw new AccessJwtUnavailable("Access is not configured");
      }

      // One gate for every /admin/ route, before any handler. Fails closed:
      // a handler added later cannot forget it.
      if (path === "/admin" || path.startsWith("/admin/")) {
        requireAdmin(principal);
      }

      // The demo is read-only for shared data: a visitor may read everything
      // and write only their own chats. A write route added later is refused
      // until it joins the allowlist.
      if (demo && !demoRequestAllowed(request.method, path)) {
        operation = "demo-read-only";
        writeOperationalLog({
          requestId,
          principalKind: principal.kind,
          operation,
          status: "error",
          durationMs: Date.now() - started,
          errorCode: "FORBIDDEN",
        });
        return json({ code: "FORBIDDEN", message: DEMO_READ_ONLY_MESSAGE }, requestId, 403);
      }

      if (path === "/account/password" && request.method === "POST") {
        operation = "account-password";
        const response = await handleChangePassword({
          request,
          userId: principal.id,
          db: env.OPERATIONS_DB as OperationsDatabase,
          requestId,
        });
        writeOperationalLog({
          requestId,
          principalKind: principal.kind,
          operation,
          status: "ok",
          durationMs: Date.now() - started,
        });
        return response;
      }

      if (path === "/admin/catalog/backfill" && request.method === "POST") {
        operation = "catalog-backfill";
        if (!env.CORPUS_DB) {
          throw new WorkerValidationError();
        }
        const corpus = env.CORPUS_DB as SqlExecutor;
        const activeId = await activeGenerationId(corpus);
        const added = activeId ? await backfillDocumentCatalog(corpus, activeId) : 0;
        writeOperationalLog({
          requestId,
          principalKind: principal.kind,
          operation,
          status: "ok",
          durationMs: Date.now() - started,
        });
        return json({ generationId: activeId, added }, requestId);
      }

      const adminMetricsResponse = await handleAdminMetricsRoute({
        request,
        path,
        env,
        principal,
        requestId,
        started,
      });
      if (adminMetricsResponse) {
        return adminMetricsResponse;
      }

      const dictationModelResponse = await handleDictationModelRoute({
        request,
        path,
        env,
        principal,
        requestId,
        started,
      });
      if (dictationModelResponse) {
        return dictationModelResponse;
      }

      // So a failed read's log line says what was being read.
      const read = /^\/(library|search|documents)(\/|$)/.exec(path)?.[1];
      if (read) {
        operation = read;
      }
      const libraryResponse = await handleLibraryRoute({
        request,
        path,
        env,
        principal,
        requestId,
        started,
      });
      if (libraryResponse) {
        return libraryResponse;
      }

      const connectedAppsResponse = await handleConnectedAppsRoute({
        request,
        path,
        env,
        runtime: connectedApps,
        principal,
        requestId,
        started,
      });
      if (connectedAppsResponse) {
        return connectedAppsResponse;
      }

      const ticketResponse = await handleTicketRoute({
        request,
        path,
        env,
        principal,
        requestId,
        started,
      });
      if (ticketResponse) {
        return ticketResponse;
      }

      if (path === "/config" && request.method === "GET") {
        operation = "config";
        requireAdmin(principal);
        const ticketPolicy = evaluateToolPolicy({
          tool: "create_ticket",
          principal: { id: principal.id },
          conversationId: "config",
          args: {},
          idempotencyKey: "config",
          now: started,
        });
        // Wired only when policy allows it and the durable approval-resume dispatcher can execute it. The demo binds
        // no approval workflow, so Support desk isn't connected there.
        const deskWired = !demo && ticketPolicy.action !== "deny" && DURABLE_RESUME_TOOLS.has("create_ticket");
        const [activeId, github, driveFolders, deskState, filesState, appsState, chats] = await Promise.all([
          env.CORPUS_DB ? activeGenerationId(env.CORPUS_DB as SqlExecutor) : null,
          // GitHub is wired through the admin GitHub routes, which the demo doesn't serve.
          env.CORPUS_DB && !demo ? getGithubConnector(env.CORPUS_DB as SqlExecutor) : null,
          env.CORPUS_DB && !demo ? listDriveFolders(env.CORPUS_DB as SqlExecutor) : [],
          deskWired ? connectorStatus(env.OPERATIONS_DB as OperationsDatabase, SUPPORT_DESK_CONNECTOR_ID) : null,
          chatFilesCanRun(env) ? connectorStatus(env.OPERATIONS_DB as OperationsDatabase, CHAT_FILES_ID) : null,
          connectedApps ? connectorStatus(env.OPERATIONS_DB as OperationsDatabase, CONNECTED_APPS_ID) : null,
          // The demo removes its visitors, chats and all, after a day.
          demo ? null : loadChatRetentionView(env.OPERATIONS_DB as OperationsDatabase, started),
        ]);
        // Exactly the rows Settings shows, in its order.
        const connectors: BrainConfig["connectors"] = [
          { id: "uploads", kind: "upload", status: "active" },
          {
            id: SUPPORT_DESK_CONNECTOR_ID,
            kind: "action",
            approval: ticketPolicy.action === "pending_approval",
            status: deskState === null ? "not_connected" : deskState === "active" ? "connected" : "revoked",
          },
          {
            id: "github",
            kind: "github",
            status: github?.status === "connected" || github?.status === "needs_token" ? github.status : "not_connected",
            connectable: Boolean(env.CORPUS_DB) && !demo,
          },
          {
            id: "google-drive",
            kind: "google-drive",
            status: driveFolders.some((folder) => folder.state !== "disconnected") ? "connected" : "not_connected",
            connectable: Boolean(env.CORPUS_DB) && !demo,
          },
          // No row where files can't be read: the demo.
          ...(filesState === null
            ? []
            : [{ id: CHAT_FILES_ID, kind: "chat-files", status: filesState === "active" ? "on" : "off" } as const]),
          // No row where it can't run: the demo, and an environment with no token store yet.
          ...(appsState === null
            ? []
            : [{ id: CONNECTED_APPS_ID, kind: "apps", status: appsState === "active" ? "on" : "off" } as const]),
        ];
        writeOperationalLog({
          requestId,
          principalKind: principal.kind,
          operation,
          status: "ok",
          durationMs: Date.now() - started,
        });
        return json(
          {
            // The demo runs no model: Settings says so instead of naming the live stack.
            models: demo
              ? { answer: DEMO_MODEL_ID, embedding: "none", reranker: "none" }
              : {
                  answer: chatModelFor(chatBackend.backend).id,
                  embedding: SELECTED_MODELS.embedding.id,
                  reranker: SELECTED_MODELS.rerank.id,
                },
            retrieval: {
              mode: env.VECTORIZE ? "hybrid" : "keyword",
              passages: REAL_STACK_FINGERPRINT.topK,
              rerankFloor: REAL_STACK_FINGERPRINT.relevanceFloor,
              configVersion: answerConfigVersion({ chatBackend }),
            },
            activeGenerationId: activeId,
            connectors,
            chats,
          } satisfies BrainConfig,
          requestId,
        );
      }

      if (path === "/whoami") {
        operation = "whoami";
        const identity = await identityBody(env, principal);
        writeOperationalLog({
          requestId,
          principalKind: principal.kind,
          operation,
          status: "ok",
          durationMs: Date.now() - started,
        });
        return json(identity, requestId);
      }

      if (path === "/shell" && request.method === "GET") {
        operation = "shell";
        // One sign-in check for the whole app shell; every read below runs side by side.
        const retrievalMode: CorpusStatus["retrievalMode"] = env.VECTORIZE ? "hybrid" : "keyword";
        const [identity, conversations, workspace, corpus, unseenOutcomeAt, chatFiles, keepChats, apps] = await Promise.all([
          identityBody(env, principal),
          listRecentConversations(env.OPERATIONS_DB as OperationsDatabase, principal.id),
          loadWorkspaceBranding(env.OPERATIONS_DB as OperationsDatabase, env),
          // Admins only: the setup notice and the home redirect. Members never get corpus state.
          !isAdminPrincipal(principal)
            ? null
            : env.CORPUS_DB
              ? loadCorpusStatus(env.CORPUS_DB as SqlExecutor, retrievalMode)
              : { embeddingStorageStatus: NO_CORPUS_STATUS, retrievalMode },
          latestUnseenOutcomeAt(env.OPERATIONS_DB as OperationsDatabase, principal.id),
          chatFilesOn(env, principal),
          loadChatRetention(env.OPERATIONS_DB as OperationsDatabase),
          ownConnectedApps(env.OPERATIONS_DB as OperationsDatabase, connectedApps, principal),
        ]);
        writeOperationalLog({
          requestId,
          principalKind: principal.kind,
          operation,
          status: "ok",
          durationMs: Date.now() - started,
        });
        return json(
          {
            identity,
            conversations,
            workspace,
            corpus,
            unseenOutcomeAt,
            chatFiles,
            keepChats,
            connectedApps: apps && apps.map(({ name }) => name),
            // The demo refuses every invite.
            canInvite: isAdminPrincipal(principal) && !demo,
          } satisfies ShellResponse,
          requestId,
        );
      }

      if (path === "/approvals/start" && request.method === "POST") {
        operation = "approval-start";
        if (!env.APPROVAL_WORKFLOW) {
          throw new WorkerValidationError();
        }
        let body: { runId?: string; binding?: ApprovalBinding };
        try {
          body = (await request.json()) as { runId?: string; binding?: ApprovalBinding };
        } catch {
          throw new WorkerValidationError();
        }
        const runId = parseBoundedId(body.runId, "run id");
        const run = await loadAgentReplay(env.OPERATIONS_DB as OperationsDatabase, runId);
        if (!run || run.principalId !== principal.id) {
          throw new WorkerForbiddenError();
        }
        await requireConversationOwner(env, run.conversationId, principal.id);
        const now = Date.now();
        let proposedBinding: ApprovalBinding;
        try {
          proposedBinding = await serverOwnedApprovalBinding(run, now);
        } catch {
          throw new WorkerValidationError();
        }
        if (!clientApprovalMatchesServer(body.binding, proposedBinding)) {
          throw new WorkerValidationError();
        }
        let serverBinding: ApprovalBinding;
        try {
          serverBinding = await upsertApproval(
            env.OPERATIONS_DB as OperationsDatabase,
            runId,
            proposedBinding,
            "pending",
            now,
          );
        } catch {
          throw new WorkerValidationError();
        }
        const workflowId = workflowInstanceId(serverBinding.idempotencyKey);
        try {
          await env.APPROVAL_WORKFLOW.create({
            id: workflowId,
            params: { runId, binding: serverBinding },
            // The binding holds the ticket's words, and D1 has all that's read later: a finished one is only for debugging.
            retention: { successRetention: "1 day", errorRetention: "1 day" },
          });
        } catch (error) {
          if (!isWorkflowAlreadyExists(error)) {
            throw error;
          }
        }
        writeOperationalLog({
          requestId,
          principalKind: principal.kind,
          operation,
          status: "ok",
          durationMs: Date.now() - started,
        });
        return json({ pendingApproval: true, workflowId, binding: serverBinding }, requestId, 202);
      }

      if (path === "/approvals/event" && request.method === "POST") {
        operation = "approval-event";
        if (!env.APPROVAL_WORKFLOW) {
          throw new WorkerValidationError();
        }
        let body: { workflowId?: string; decision?: string; binding?: ApprovalBinding };
        try {
          body = (await request.json()) as {
            workflowId?: string;
            decision?: string;
            binding?: ApprovalBinding;
          };
        } catch {
          throw new WorkerValidationError();
        }
        const workflowId = parseBoundedId(body.workflowId, "workflow id");
        if ((body.decision !== "approve" && body.decision !== "reject") || !body.binding) {
          throw new WorkerValidationError();
        }
        if (
          body.binding.principalId !== principal.id ||
          workflowId !== workflowInstanceId(body.binding.idempotencyKey)
        ) {
          throw new WorkerForbiddenError();
        }
        await requireConversationOwner(env, body.binding.conversationId, principal.id);
        const instance = await env.APPROVAL_WORKFLOW.get(workflowId);
        await instance.sendEvent({
          type: "approval",
          payload: { decision: body.decision, binding: body.binding },
        });
        writeOperationalLog({
          requestId,
          principalKind: principal.kind,
          operation,
          status: "ok",
          durationMs: Date.now() - started,
        });
        return json({ ok: true, workflowId }, requestId);
      }

      if (path === "/cancel" && request.method === "POST") {
        operation = "cancel";
        let body: { conversationId?: string; requestId?: string; runId?: string };
        try {
          body = (await request.json()) as typeof body;
        } catch {
          throw new WorkerValidationError();
        }
        let conversationId: string;
        let runId: string;
        let cancellationClaimed = false;
        if (body.requestId) {
          const handle = await loadOwnedTurnHandleByRequestId(
            env.OPERATIONS_DB as OperationsDatabase,
            body.requestId,
            principal.id,
          );
          if (!handle) {
            throw new WorkerForbiddenError();
          }
          if (handle.status !== "pending") {
            throw new WorkerValidationError("The answer is no longer in progress.");
          }
          conversationId = handle.conversationId;
          runId = handle.runId;
          try {
            await failTurn(env.OPERATIONS_DB as OperationsDatabase, {
              assistantMessageId: runId,
              ownerPrincipalId: principal.id,
              errorCode: "CANCELLED",
              now: Date.now(),
            });
            cancellationClaimed = true;
          } catch (error) {
            if (error instanceof ConversationStoreError) {
              throw new WorkerValidationError("The answer is no longer in progress.");
            }
            throw error;
          }
        } else {
          conversationId = parseBoundedId(body.conversationId, "conversation id");
          runId = parseBoundedId(body.runId, "run id");
          await requireConversationOwner(env, conversationId, principal.id);
        }
        const stub = env.CONVERSATION.getByName(conversationId);
        const durableResult = await stub.cancel(runId).catch(() => ({ ok: false as const, status: 409 as const }));
        const result = cancellationClaimed ? { ok: true as const, runId } : durableResult;
        writeOperationalLog({
          requestId,
          principalKind: principal.kind,
          operation,
          status: result.ok ? "ok" : "error",
          durationMs: Date.now() - started,
          errorCode: result.ok ? undefined : "VALIDATION_FAILED",
        });
        return json(
          { ...result, conversationId },
          requestId,
          result.ok ? 200 : result.status,
        );
      }

      if (path === "/turns" && request.method === "POST") {
        operation = "turns";
        // The app's fields, unchecked until each is parsed below, and the ones only evals send.
        let body: { [Field in keyof TurnRequestBody]?: unknown } & {
          persistConversation?: boolean;
          evalModel?: unknown;
          evalReasoningEffort?: unknown;
          evalFirstSearch?: unknown;
        };
        try {
          body = (await request.json()) as typeof body;
        } catch {
          throw new WorkerValidationError();
        }
        // A retry re-runs the saved user message of the caller's failed turn;
        // any question or conversation id sent with it is ignored.
        const retry =
          body.retryOfMessageId === undefined
            ? null
            : await resolveTurnRetry(env, principal, body.retryOfMessageId, body.requestId);
        if (retry && body.repeatOfMessageId !== undefined) {
          throw new WorkerValidationError();
        }
        // Asking an answered question again: a new turn, read where the saved
        // question stands. Any question text sent with it is ignored.
        const repeat =
          body.repeatOfMessageId === undefined
            ? null
            : await resolveTurnRepeat(env, principal, body.repeatOfMessageId, body.conversationId, body.requestId);
        const saved = retry ?? repeat;
        const question = saved
          ? saved.question
          : typeof body.question === "string"
            ? body.question.trim()
            : "";
        // eslint-disable-next-line no-control-regex
        if (!question || question.length > 2000 || /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/.test(question)) {
          throw new WorkerValidationError();
        }
        // The document belongs to the question: a saved question keeps its own, and any sent with it is ignored.
        let scopeDocumentId = saved?.scopeDocumentId;
        if (!saved && body.scopeDocumentId !== undefined && body.scopeDocumentId !== null) {
          scopeDocumentId = parseBoundedId(body.scopeDocumentId, "document id");
        }
        // The person's own file belongs to the question in the same way.
        let chatFileId = saved?.chatFileId;
        if (!saved && body.chatFileId !== undefined && body.chatFileId !== null) {
          chatFileId = parseBoundedId(body.chatFileId, "file id");
        }
        let assumePrincipalId: string | undefined;
        try {
          assumePrincipalId = parseAssumePrincipalId(identityMode, body.assumePrincipalId);
        } catch (error) {
          if (error instanceof AssumedPrincipalForbidden) {
            throw new WorkerForbiddenError();
          }
          if (error instanceof AssumedPrincipalInvalid) {
            throw new WorkerValidationError();
          }
          throw error;
        }
        if (assumePrincipalId !== undefined) {
          // View as another person: admin only, checked before the id is looked
          // up so a non-admin cannot probe which ids exist. Grants always come
          // from the directory; a client grant list next to the id is refused
          // in loopback mode and ignored in session mode.
          requireAdmin(principal);
          if (
            saved ||
            chatFileId !== undefined ||
            body.evalModel !== undefined ||
            body.evalReasoningEffort !== undefined ||
            body.evalFirstSearch !== undefined ||
            body.persistConversation === true
          ) {
            throw new WorkerValidationError();
          }
          if (identityMode === "loopback" && body.assumePrincipal !== undefined) {
            throw new WorkerValidationError();
          }
          const viewAsAnswer = await runViewAsTurn({
            ...turnDeps(env, principal),
            admin: principal,
            assumePrincipalId,
            question,
            requestId: parseBoundedId(body.requestId ?? requestId, "request id"),
            scopeDocumentId,
          });
          writeOperationalLog({
            requestId,
            principalKind: principal.kind,
            operation,
            status: "ok",
            durationMs: Date.now() - started,
          });
          return json(viewAsAnswer, requestId);
        }
        let assumedPrincipal;
        try {
          assumedPrincipal = parseAssumedPrincipal(identityMode, body.assumePrincipal);
        } catch (error) {
          if (error instanceof AssumedPrincipalForbidden) {
            throw new WorkerForbiddenError();
          }
          if (error instanceof AssumedPrincipalInvalid) {
            throw new WorkerValidationError();
          }
          throw error;
        }
        let evalModelOverride;
        let evalReasoningEffort;
        let evalFirstSearch;
        try {
          evalModelOverride = parseEvalModelOverride(identityMode, body.evalModel);
          const answerModelId = evalModelOverride ?? chatModelFor(chatBackend.backend).id;
          evalReasoningEffort = parseEvalReasoningEffort(
            identityMode,
            body.evalReasoningEffort,
            answerModelId,
          );
          evalFirstSearch = parseEvalFirstSearch(identityMode, body.evalFirstSearch, answerModelId);
        } catch (error) {
          if (error instanceof EvalModelOverrideForbidden) {
            throw new WorkerForbiddenError();
          }
          if (error instanceof EvalModelOverrideInvalid) {
            throw new WorkerValidationError();
          }
          throw error;
        }
        // A stored turn follows FIRST_SEARCH; the eval field is for unsaved turns.
        if (evalFirstSearch && (saved || body.persistConversation !== false)) {
          throw new WorkerValidationError();
        }
        const turnRequestId = parseBoundedId(body.requestId ?? requestId, "request id");
        const conversationId = saved
          ? saved.conversationId
          : body.conversationId
            ? parseBoundedId(body.conversationId, "conversation id")
            : undefined;
        const answer = await executeTurn({
          ...turnDeps(env, principal),
          assumedPrincipal,
          evalModelOverride,
          evalReasoningEffort,
          evalFirstSearch,
          scopeDocumentId,
          chatFileId,
          question,
          conversationId,
          reuseUserMessageId: retry?.userMessageId,
          repeatOfUserMessageId: saved?.repeatOfUserMessageId,
          // Both are read where the saved question stands; a failed repeat keeps the original's place.
          historyBeforeUserMessageId: saved?.repeatOfUserMessageId ?? retry?.userMessageId,
          requestId: turnRequestId,
          persistConversation: saved ? true : body.persistConversation,
        });
        writeOperationalLog({
          requestId,
          principalKind: principal.kind,
          operation,
          status: "ok",
          durationMs: Date.now() - started,
        });
        return json(answer, requestId);
      }

      const turnEventsResponse = await handleTurnEventsRoute({ request, path, env, principal, requestId, started });
      if (turnEventsResponse) {
        return turnEventsResponse;
      }

      const turnProgressMatch = path.match(/^\/turns\/([^/]+)\/progress$/);
      if (turnProgressMatch && request.method === "GET") {
        operation = "turn-progress";
        const turnRequestId = parseBoundedId(turnProgressMatch[1], "request id");
        // Ownership resolves through operations D1 alone; a request id owned
        // by another principal is indistinguishable from an unknown one.
        const handle = await loadOwnedTurnProgressByRequestId(
          env.OPERATIONS_DB as OperationsDatabase,
          turnRequestId,
          principal.id,
        );
        if (!handle) {
          return new Response("not found", {
            status: 404,
            headers: withRequestId(
              new Headers({ "cache-control": "no-store" }),
              requestId,
            ),
          });
        }
        let progress: TurnProgress;
        if (handle.status === "completed") {
          progress = { stage: "done" };
        } else if (handle.status === "failed") {
          progress = { stage: "failed", errorCode: turnFailureCode(handle.errorCode) };
        } else {
          // A pending turn reads the stage from the conversation lock only
          // when the lock still belongs to this run; a missing or stale lock
          // reports the earliest stage rather than another run's position.
          progress = await pendingTurnProgress(env, principal, handle);
        }
        writeOperationalLog({
          requestId,
          principalKind: principal.kind,
          operation,
          status: "ok",
          durationMs: Date.now() - started,
        });
        const reply: TurnProgressReply = { ...progress, conversationId: handle.conversationId };
        const response = json(reply, requestId);
        response.headers.set("cache-control", "no-store");
        return response;
      }

      const conversationMatch = path.match(/^\/conversations\/([^/]+)$/);
      if (conversationMatch && request.method === "GET") {
        operation = "conversation-get";
        const conversationId = parseBoundedId(conversationMatch[1], "conversation id");
        const conversation = await loadConversationForUi(
          env.OPERATIONS_DB as OperationsDatabase,
          conversationId,
          principal.id,
          env.CORPUS_DB as SqlExecutor | undefined,
          {
            diagnostics: isAdminPrincipal(principal),
            reader: { userId: principal.id, roles: principal.roles, departments: principal.departments },
          },
        );
        writeOperationalLog({
          requestId,
          principalKind: principal.kind,
          operation,
          status: "ok",
          durationMs: Date.now() - started,
        });
        return json(conversation, requestId);
      }
      if (conversationMatch && request.method === "DELETE") {
        operation = "conversation-delete";
        const conversationId = parseBoundedId(conversationMatch[1], "conversation id");
        await deleteConversation(
          env.OPERATIONS_DB as OperationsDatabase,
          conversationId,
          principal.id,
        );
        writeOperationalLog({
          requestId,
          principalKind: principal.kind,
          operation,
          status: "ok",
          durationMs: Date.now() - started,
        });
        return json({ ok: true }, requestId);
      }

      if (path === "/knowledge" && request.method === "GET") {
        operation = "knowledge";
        if (!env.CORPUS_DB) {
          return json(
            {
              documents: [],
              chunks: [],
              embeddingStorageStatus: NO_CORPUS_STATUS,
              retrievalMode: env.VECTORIZE ? "hybrid" : "keyword",
            },
            requestId,
          );
        }
        const inventory = await loadKnowledgeInventory(
          env.CORPUS_DB as SqlExecutor,
          env.VECTORIZE ? "hybrid" : "keyword",
          { userId: principal.id, roles: principal.roles, departments: principal.departments },
        );
        writeOperationalLog({
          requestId,
          principalKind: principal.kind,
          operation,
          status: "ok",
          durationMs: Date.now() - started,
        });
        return json(inventory, requestId);
      }

      if (path === "/knowledge/seed" && request.method === "POST") {
        operation = "knowledge-seed";
        let body: { documents?: SeedDocumentInput[]; merge?: boolean };
        try {
          body = (await request.json()) as { documents?: SeedDocumentInput[]; merge?: boolean };
        } catch {
          throw new WorkerValidationError();
        }
        if (body.merge !== true) {
          requireOperator(principal.roles);
        }
        if (!env.CORPUS_DB) {
          throw new WorkerValidationError();
        }
        const incoming = Array.isArray(body.documents) ? body.documents : [];
        let ownedIncoming = incoming;
        if (!hasOperatorAccess(principal.roles)) {
          ownedIncoming = incoming.map((document) => stampPrivateOwner(principal.id, document));
        }
        let documents = ownedIncoming;
        if (body.merge === true) {
          const generationId = await latestReadyOrActiveGenerationId(env.CORPUS_DB as SqlExecutor);
          const existing = generationId
            ? await loadSeedDocumentsFromGeneration(env.CORPUS_DB as SqlExecutor, generationId)
            : [];
          for (const document of ownedIncoming) {
            const current = existing.find((row) => row.documentId === document.documentId);
            if (current && seedDocumentOwnerId(current) && seedDocumentOwnerId(current) !== principal.id) {
              throw new WorkerForbiddenError();
            }
          }
          documents = mergeSeedDocuments(existing, ownedIncoming);
        }
        if (documents.length === 0) {
          throw new WorkerValidationError();
        }
        const seeded = await seedCorpusDocuments({
          db: env.CORPUS_DB as SqlExecutor,
          documents,
          ai: env.AI,
          vectorize: env.VECTORIZE,
        });
        writeOperationalLog({
          requestId,
          principalKind: principal.kind,
          operation,
          status: "ok",
          durationMs: Date.now() - started,
        });
        return json(seeded, requestId);
      }

      if (path === "/knowledge/reindex" && request.method === "POST") {
        operation = "knowledge-reindex";
        requireOperator(principal.roles);
        if (!env.CORPUS_DB) {
          throw new WorkerValidationError();
        }
        const sourceGenerationId = await latestReadyOrActiveGenerationId(
          env.CORPUS_DB as SqlExecutor,
        );
        if (!sourceGenerationId) {
          throw new WorkerValidationError();
        }
        const documents = await loadSeedDocumentsFromGeneration(
          env.CORPUS_DB as SqlExecutor,
          sourceGenerationId,
        );
        if (documents.length === 0) {
          throw new WorkerValidationError();
        }
        const reindexed = await seedCorpusDocuments({
          db: env.CORPUS_DB as SqlExecutor,
          documents,
          ai: env.AI,
          vectorize: env.VECTORIZE,
        });
        writeOperationalLog({
          requestId,
          principalKind: principal.kind,
          operation,
          status: "ok",
          durationMs: Date.now() - started,
        });
        return json(reindexed, requestId);
      }

      if (path === "/knowledge/promote" && request.method === "POST") {
        operation = "knowledge-promote";
        if (!env.CORPUS_DB) {
          throw new WorkerValidationError();
        }
        let body: { generationId?: string };
        try {
          body = (await request.json()) as { generationId?: string };
        } catch {
          throw new WorkerValidationError();
        }
        const generationId = parseBoundedId(body.generationId, "generation id");
        if (!hasOperatorAccess(principal.roles)) {
          const generation = await getGeneration(env.CORPUS_DB as SqlExecutor, generationId);
          if (!generation || generation.state !== "ready") {
            throw new WorkerValidationError();
          }
          const generationDocuments = await loadSeedDocumentsFromGeneration(
            env.CORPUS_DB as SqlExecutor,
            generationId,
          );
          if (
            !mayPromoteGeneration(generationDocuments, {
              id: principal.id,
              roles: principal.roles,
            })
          ) {
            throw new WorkerForbiddenError();
          }
        }
        await backfillDocumentCatalog(env.CORPUS_DB as SqlExecutor, generationId);
        await promoteGeneration(
          env.CORPUS_DB as SqlExecutor,
          generationId,
          Date.now(),
          // The log is of admins' changes: a service or a person promoting their own upload isn't one.
          isAdminPrincipal(principal) ? { adminPrincipalId: principal.id, requestId } : null,
        );
        writeOperationalLog({
          requestId,
          principalKind: principal.kind,
          operation,
          status: "ok",
          durationMs: Date.now() - started,
        });
        return json({ ok: true, generationId }, requestId);
      }

      const peopleResponse = await handleAdminPeopleRoute({
        request,
        path,
        env,
        principal,
        requestId,
        started,
      });
      if (peopleResponse) {
        return peopleResponse;
      }

      const toFixResponse = await handleAdminToFixRoute({ request, path, env, principal, requestId, started });
      if (toFixResponse) {
        return toFixResponse;
      }

      const fixesResponse = await handleAdminFixesRoute({ request, path, env, principal, requestId, started });
      if (fixesResponse) {
        return fixesResponse;
      }

      const changesResponse = await handleAdminChangesRoute({ request, path, env, principal, requestId, started });
      if (changesResponse) {
        return changesResponse;
      }

      const connectorsResponse = await handleAdminConnectorsRoute({ request, path, env, principal, requestId, started });
      if (connectorsResponse) {
        return connectorsResponse;
      }

      const workspaceAdminResponse = await handleAdminWorkspaceRoute({ request, path, env, principal, requestId, started });
      if (workspaceAdminResponse) {
        return workspaceAdminResponse;
      }

      const chatRetentionResponse = await handleChatRetentionRoute({ request, path, env, principal, requestId, started });
      if (chatRetentionResponse) {
        return chatRetentionResponse;
      }

      const githubResponse = await handleAdminGithubRoute({ request, path, env, demo, principal, requestId, started });
      if (githubResponse) {
        return githubResponse;
      }

      const driveResponse = await handleAdminDriveRoute({ request, path, env, demo, principal, requestId, started });
      if (driveResponse) {
        return driveResponse;
      }

      const sourcesResponse = await handleAdminSourcesRoute({ request, path, env, principal, requestId, started });
      if (sourcesResponse) {
        return sourcesResponse;
      }

      const chatFilesResponse = await handleChatFilesRoute({ request, path, env, principal, requestId, started });
      if (chatFilesResponse) {
        return chatFilesResponse;
      }

      const chatResponse = await handleChatRoute({ request, path, env, principal, requestId, started });
      if (chatResponse) {
        return chatResponse;
      }

      return new Response("not found", {
        status: 404,
        headers: withRequestId(new Headers(), requestId),
      });
    } catch (error) {
      const mapped =
        error instanceof ConversationStoreError && error.message === "FORBIDDEN"
          ? new WorkerForbiddenError()
          : error;
      const publicError = toPublicWorkerError(mapped, requestId);
      if (error instanceof ChatBackendConfigError) {
        // Names the missing or invalid settings, never their values.
        console.error(JSON.stringify({ event: "chat_backend_misconfigured", requestId, detail: error.message }));
      }
      if (error instanceof FirstSearchConfigError) {
        console.error(JSON.stringify({ event: "first_search_misconfigured", requestId, detail: error.message }));
      }
      if (error instanceof EarlyParagraphsConfigError) {
        console.error(JSON.stringify({ event: "early_paragraphs_misconfigured", requestId, detail: error.message }));
      }
      writeOperationalLog({
        requestId,
        operation,
        status: "error",
        durationMs: Date.now() - started,
        errorCode: publicError.code,
        ...(publicError.code === "INTERNAL_ERROR" ? { cause: errorCause(error) } : {}),
      });
      return workerErrorResponse(mapped, requestId);
    }
  },
  async queue(
    batch: {
      messages: { body: unknown; attempts: number; ack(): void; retry(options?: { delaySeconds: number }): void }[];
    },
    env: BrainEnv,
  ): Promise<void> {
    assertWorkerStartup(env);
    for (const message of batch.messages) {
      try {
        const evalStep = parseEvalRunMessage(message.body);
        if (evalStep) {
          if (!env.APPROVAL_RESUME_QUEUE || !env.CORPUS_DB) {
            throw new Error("eval runs need the Brain queue and corpus bindings");
          }
          const outcome = await advanceEvalRun({
            operations: env.OPERATIONS_DB as OperationsDatabase,
            corpus: env.CORPUS_DB as SqlExecutor,
            runId: evalStep.runId,
            index: evalStep.index,
            attempt: message.attempts,
            queue: env.APPROVAL_RESUME_QUEUE,
            turn: {
              corpus: env.CORPUS_DB as CorpusSql | undefined,
              vectorize: env.VECTORIZE,
              ai: env.AI,
              // Eval steps answer on the same backend as live turns.
              chatBackend: resolveChatBackend(env),
              firstSearch: resolveFirstSearch(env),
              earlyParagraphs: resolveEarlyParagraphs(env),
              lockFor: (conversationId: string) => env.CONVERSATION.getByName(conversationId),
            },
          });
          if (outcome === "ask_again") {
            message.retry({ delaySeconds: EVAL_STEP_DELAY_SECONDS });
          } else {
            message.ack();
          }
          continue;
        }
        const payload = parseApprovalResumeMessage(message.body);
        await resumeApprovedAgentRun(
          env.OPERATIONS_DB as OperationsDatabase,
          payload,
        );
        message.ack();
      } catch {
        message.retry();
      }
    }
  },
  async scheduled(_controller: unknown, env: BrainEnv): Promise<void> {
    assertWorkerStartup(env);
    try {
      await env.OPERATIONS_DB
        .prepare(`DELETE FROM service_health_events WHERE at < ?`)
        .bind(Date.now() - SERVICE_HEALTH_RETENTION_MS)
        .run();
    } catch {
      console.error("service_health_prune_failed");
    }
    try {
      await interruptStaleEvalRuns(env.OPERATIONS_DB as OperationsDatabase, Date.now());
    } catch {
      console.error("eval_run_stale_check_failed");
    }
    try {
      await sweepChatFiles(env.OPERATIONS_DB as OperationsDatabase, Date.now());
    } catch {
      console.error("chat_files_sweep_failed");
    }
    try {
      await pruneQuestionCounts(env.OPERATIONS_DB as OperationsDatabase, Date.now());
    } catch {
      console.error("question_counts_prune_failed");
    }
    try {
      await pruneLoginAttempts(env.OPERATIONS_DB as OperationsDatabase, Date.now());
    } catch {
      console.error("login_attempts_prune_failed");
    }
    await pruneEndedInvites(env.OPERATIONS_DB as OperationsDatabase, Date.now()).catch((error: unknown) => console.error("invites_prune_failed", String(error)));
    await pruneQuestionWords(env.OPERATIONS_DB as OperationsDatabase, Date.now()).catch((error: unknown) => console.error("question_words_prune_failed", String(error)));
    // Erases first: what a person was promised goes before what's only old.
    if (!isDemoMode(env)) {
      try {
        await finishErases(env.OPERATIONS_DB as OperationsDatabase, Date.now());
      } catch (error) {
        console.error("erase_finish_failed", error instanceof Error ? error.message : String(error));
      }
      try {
        await deleteQuietChats(env.OPERATIONS_DB as OperationsDatabase, Date.now());
      } catch (error) {
        console.error("chat_retention_failed", error instanceof Error ? error.message : String(error));
      }
    }
    if (isDemoMode(env)) {
      try {
        assertDemoConfiguration(env);
        await cleanupDemoVisitors(env.OPERATIONS_DB as OperationsDatabase);
      } catch (error) {
        console.error("demo_visitor_cleanup_failed", error instanceof Error ? error.message : String(error));
      }
    }
    // Self-heal legacy active generations that predate the document catalog.
    // Idempotent and paged; never on a request path (see plan D19).
    if (env.CORPUS_DB) {
      try {
        const corpus = env.CORPUS_DB as SqlExecutor;
        const activeId = await activeGenerationId(corpus);
        if (activeId) {
          await backfillDocumentCatalog(corpus, activeId);
        }
      } catch {
        console.error("catalog_backfill_failed");
      }
      // Republish lost upload job intents and empty discarded drafts without waiting for a request.
      try {
        await runSourcesMaintenance(env as unknown as SourcesEnv);
      } catch {
        console.error("sources_maintenance_failed");
      }
      // The demo connects no Drive folder and has no Ingestion Worker to sync one.
      if (!isDemoMode(env)) {
        try {
          await runDriveMaintenance(env as unknown as DriveEnv);
        } catch {
          console.error("drive_maintenance_failed");
        }
      }
    }
    if (!env.APPROVAL_RESUME_QUEUE) {
      return;
    }
    await enqueueRecoverableApprovalResumes(
      env.OPERATIONS_DB as OperationsDatabase,
      env.APPROVAL_RESUME_QUEUE,
    );
  },
};

export default brainWorker;
