import type { DirectoryRecord } from "../../../../src/lib/auth/principal";
import { requireAdmin } from "../../../../src/lib/auth/admin";
import { parseBoundedId } from "../../../../src/lib/cf/bounded-id";
import { writeOperationalLog } from "../../../../src/lib/cf/operational-log";
import { withRequestId } from "../../../../src/lib/cf/request-id";
import { WorkerValidationError } from "../../../../src/lib/cf/worker-errors";
import {
  OPEN_REQUESTS_MAX,
  REQUEST_OUTCOMES,
  REQUEST_WORDING_MAX_CHARS,
} from "../../../../src/lib/contracts/document-requests";
import type {
  CloseQuestionBody,
  CloseQuestionResponse,
  DraftCheckResponse,
  ToFixResponse,
  ToFixSummaryResponse,
} from "../../../../src/lib/contracts/to-fix";
import { isDemoMode } from "../../../../src/lib/demo/demo-mode";
import type { OperationsDatabase } from "../../../../src/lib/store/conversations";
import type { SqlExecutor } from "../../../../src/lib/store/corpus-d1";
import { draftIsOpen, normalizeRequestQuestion, resolveRequests } from "../../../../src/lib/store/document-requests";
import { checkViewOf, draftTarget, latestConflictScan } from "../../../../src/lib/store/conflicts";
import { dismissQuestion, loadConflictItems, loadToFix, pageOfToFix, summarizeToFix } from "../../../../src/lib/store/to-fix";

type ToFixEnv = { OPERATIONS_DB: unknown; CORPUS_DB?: unknown; DEMO_MODE?: string };

function json(body: unknown, requestId: string): Response {
  const response = Response.json(body, { headers: withRequestId(new Headers(), requestId) });
  response.headers.set("cache-control", "no-store");
  return response;
}

async function parseClose(request: Request): Promise<CloseQuestionBody> {
  const body = (await request.json().catch(() => null)) as Record<string, unknown> | null;
  const { question, requestIds, outcome, through } = body ?? {};
  if (
    typeof question !== "string" ||
    question.length > REQUEST_WORDING_MAX_CHARS ||
    !normalizeRequestQuestion(question) ||
    !Array.isArray(requestIds) ||
    requestIds.length > OPEN_REQUESTS_MAX ||
    typeof through !== "number" ||
    !Number.isSafeInteger(through) ||
    through <= 0 ||
    // People who sent a request hear what came of it, so it's never just put aside.
    (outcome === "dismissed" ? requestIds.length > 0 : !(REQUEST_OUTCOMES as readonly unknown[]).includes(outcome) || requestIds.length === 0)
  ) {
    throw new WorkerValidationError();
  }
  return {
    question,
    requestIds: requestIds.map((id) => parseBoundedId(id, "document request id")),
    outcome: outcome as CloseQuestionBody["outcome"],
    through,
  };
}

/**
 * The admin's To fix list and what closes a question. Admin only (the /admin gate runs first; this checks again), and
 * the demo refuses the write before it gets here. Returns null for paths it does not own.
 */
export async function handleAdminToFixRoute(input: {
  request: Request;
  path: string;
  env: ToFixEnv;
  principal: DirectoryRecord;
  requestId: string;
  started: number;
}): Promise<Response | null> {
  const { request, path, env, principal, requestId, started } = input;
  const list = path === "/admin/to-fix" && request.method === "GET";
  const summary = path === "/admin/to-fix/summary" && request.method === "GET";
  const close = path === "/admin/to-fix/close" && request.method === "POST";
  const draftCheck = path === "/admin/to-fix/draft-check" && request.method === "GET";
  if (!list && !summary && !close && !draftCheck) {
    return null;
  }
  requireAdmin(principal);
  const operations = env.OPERATIONS_DB as OperationsDatabase;
  const now = Date.now();
  const done = (operation: string) =>
    writeOperationalLog({
      requestId,
      principalKind: principal.kind,
      operation,
      status: "ok",
      durationMs: Date.now() - started,
    });

  if (close) {
    const { question, requestIds, outcome, through } = await parseClose(request);
    if (outcome !== "dismissed") {
      const resolved = await resolveRequests(operations, {
        ids: requestIds,
        outcome,
        adminPrincipalId: principal.id,
        requestId,
        now,
      });
      if (resolved === 0) {
        return json({ closed: false } satisfies CloseQuestionResponse, requestId);
      }
    }
    // What was asked without a request goes with it. A later ask is a new problem, so never past now.
    await dismissQuestion(operations, {
      question,
      through: Math.min(through, now),
      by: { adminPrincipalId: principal.id, requestId },
      now,
    });
    done("admin-to-fix-close");
    return json({ closed: true } satisfies CloseQuestionResponse, requestId);
  }

  if (!env.CORPUS_DB) {
    throw new Error("CORPUS_DB is not bound");
  }
  const corpus = env.CORPUS_DB as SqlExecutor;
  const reader = { userId: principal.id, roles: principal.roles, departments: principal.departments };
  if (draftCheck) {
    const draftId = parseBoundedId(new URL(request.url).searchParams.get("draft"), "draft id");
    const target = await draftTarget(corpus, draftId);
    const [scan, conflicts] = target
      ? await Promise.all([
          latestConflictScan(corpus, { target, userId: principal.id, now }),
          loadConflictItems({ operations, corpus, principal: reader, generationId: draftId }),
        ])
      : [null, []];
    done("admin-to-fix-draft-check");
    return json(
      {
        check: scan ? checkViewOf(scan) : null,
        // What was there before the draft is To fix's to show.
        conflicts: conflicts.filter(({ a, b }) => a.document.inDraft || b.document.inDraft),
      } satisfies DraftCheckResponse,
      requestId,
    );
  }

  const demo = isDemoMode(env);
  const [items, draftOpen, scan] = await Promise.all([
    loadToFix({
      operations,
      corpus,
      principal: reader,
      // Demo visitors are all admins: each sees only their own questions.
      owner: demo ? principal.id : null,
      now,
    }),
    list ? draftIsOpen(corpus) : false,
    list ? latestConflictScan(corpus, { target: { scope: "library" }, userId: principal.id, now }) : null,
  ]);
  if (summary) {
    done("admin-to-fix-summary");
    return json(summarizeToFix(items) satisfies ToFixSummaryResponse, requestId);
  }
  done("admin-to-fix");
  return json(
    {
      generatedAt: now,
      items: pageOfToFix(items),
      draftOpen,
      canAct: !demo,
      check: scan ? checkViewOf(scan) : null,
    } satisfies ToFixResponse,
    requestId,
  );
}
