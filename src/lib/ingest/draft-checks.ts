import {
  aclFilterFor,
  aclSqlAndParams,
  canAccessChunk,
  type Principal,
} from "../acl/access";
import { aclGroupKey, type AccessScope } from "../acl/acl-group";
import type { RuntimeEnv } from "../auth/identity-mode";
import type { WorkersAiRunner } from "../embeddings/workers-ai-embed";
import { generationNamespace } from "./digests";
import { DRAFT_LIVE_RECALL_FLOOR } from "./draft-floors";
import { rankedDocumentIds, recall } from "../eval/metrics";
import {
  CloudflareKnowledgePipeline,
  loadChunks,
  type CorpusSql,
  type VectorizeIndex,
} from "../retrieve/cloudflare-pipeline";
import { WorkersAiReranker } from "../retrieve/workers-ai-reranker";
import { auditStoreConsistency } from "../store/inventory-audit";
import { CHECK_RUNS_SINCE } from "../store/draft-state";
import { loadExpectedVectorIds, recordAudit, type SqlExecutor } from "../store/corpus-d1";
import type { VectorPort } from "./draft-index";
import type { VectorInventory } from "./vector-inventory";

/** Draft checks per UTC day where each asks the 120 Brightwell questions. Above it a draft waits as "paused". */
export const DRAFT_CHECKS_PER_DAY = 10;
/**
 * The same for a company's own install (decision 0029), where a run is at most 20 searches, well under a cent. One draft
 * is checked at a time and takes minutes, so this is a full day of loading a library without a break, and still ends a
 * loop that never stops by itself.
 */
export const INSTALL_CHECKS_PER_DAY = 100;

export function draftChecksPerDay(runtimeEnv: RuntimeEnv): number {
  return runtimeEnv === "production" ? INSTALL_CHECKS_PER_DAY : DRAFT_CHECKS_PER_DAY;
}

/** From this many of a UTC day's check runs, a sync reads no old PDF again: the rest are for people and real edits. */
export function rereadChecksPerDay(runtimeEnv: RuntimeEnv): number {
  return (draftChecksPerDay(runtimeEnv) * 6) / 10;
}
export { DRAFT_LIVE_RECALL_FLOOR };
export const RETRIEVAL_BATCH = 20;
const VECTOR_GET_LIMIT = 20;
/** Rows per keyset page when subtracting known ids from the listing. */
const KNOWN_ID_PAGE = 5000;
/**
 * Unknown ids resolved per reconcile. More than this fails closed: skipping the
 * rest could miss an orphan in the draft's namespace.
 */
const ORPHAN_RESOLVE_CAP = 2000;

/** Retryable: ledger vectors are not visible in the index yet (ingestion lag). */
export class MutationPendingError extends Error {
  constructor() {
    super("Ledger vectors are not visible in the index yet");
    this.name = "MutationPendingError";
  }
}

export type ReconcileOutcome = {
  mode: "ledger_getbyids" | "keyword_only";
  reconciled: boolean;
  status: "complete" | "partial" | "unsupported";
  missing: number;
  /** Null only for the synthetic outcome when even the ledger could not be read. */
  expected: number | null;
  /** Why an audit is partial or not reconciled, when it is. Counts only, never vector ids. */
  reason?: string;
  /** True when the whole index was listed and compared with D1. False means binding-only. */
  inventoryChecked: boolean;
  /** Listed ids no D1 row accounts for that still exist in the index. Null unless inventoryChecked. */
  orphanVectors: number | null;
  /** The subset of those in the draft's own namespace. Any of them blocks the draft. Null unless inventoryChecked. */
  orphanVectorsInDraft: number | null;
  /** Index-wide processed mutation before and after the scan. Advisory, never a gate. */
  startWatermark?: string | null;
  endWatermark?: string | null;
};

function chunksOf<T>(items: T[], size: number): T[][] {
  const out: T[][] = [];
  for (let index = 0; index < items.length; index += size) {
    out.push(items.slice(index, index + size));
  }
  return out;
}

/** Closed set of names safe to log. Anything else is logged as "Error". */
export function sanitizedErrorName(error: unknown): string {
  const name = error instanceof Error ? error.name : "";
  return /^[A-Za-z0-9_]{1,64}$/.test(name) ? name : "Error";
}

/**
 * The watermark is diagnostic only, so a failure to read it never discards a
 * verified inventory: it reads as an empty watermark instead.
 */
async function readWatermark(vectors: VectorPort): Promise<string> {
  try {
    return String((await vectors.describe()).processedUpToMutation ?? "");
  } catch {
    return "";
  }
}

/**
 * Subtracts the known vector ids from `listed`: every chunk row in any
 * generation, plus the tombstones of discarded drafts that are not purged yet
 * (the purge deletes a tombstone once its vector is gone). What remains has no
 * D1 row behind it. Keyset pages keep memory bounded by the page, not the table.
 */
async function removeKnownVectorIds(db: SqlExecutor, listed: Set<string>, pageSize: number): Promise<void> {
  for (const table of ["chunks", "discarded_vectors"] as const) {
    let after = "";
    while (listed.size > 0) {
      const page = await db
        .prepare(`SELECT vector_id FROM ${table} WHERE vector_id > ? ORDER BY vector_id LIMIT ?`)
        .bind(after, pageSize)
        .all<{ vector_id: string }>();
      for (const row of page.results) {
        listed.delete(row.vector_id);
      }
      if (page.results.length < pageSize) {
        break;
      }
      after = page.results[page.results.length - 1].vector_id;
    }
  }
}

/**
 * Reconciles the draft's D1 vector ledger with the index. With a Vectorize
 * binding it fetches every ledger id back and checks namespace and ACL
 * metadata. That per-id check is the decisive one. The index is shared by every
 * generation, so its processed-mutation watermark can move for reasons that are
 * not this draft's (another draft, a purge). The watermark is therefore only
 * recorded for diagnostics and never gates the result; lag shows up as missing
 * ids, which `missingIsPending` retries. The binding has no list call, so on
 * its own it cannot find orphan vectors; the outcome says so with
 * `inventoryChecked: false`.
 *
 * With an `inventory` (a Vectorize Read token is configured) and every ledger
 * vector verified, the whole index is listed. A ledger id absent from the
 * listing counts as missing (lag, retried while pending). Listed ids that no
 * chunk row or undeleted tombstone accounts for are unknown. Unknown ids that
 * resolve are orphans: those in the draft's namespace fail the draft, those in
 * other namespaces are only counted because every query filters by namespace
 * and `acl_group`. While pending, an orphan in the draft's namespace (an
 * unprocessed delete) or an unknown id that does not resolve (the listing and
 * the binding lag each other) is retried against a fresh listing. More than
 * ORPHAN_RESOLVE_CAP unknown ids is retried while pending (purge deletes may still
 * be landing) and fails closed on the final attempt.
 * With no binding (keyword-only) there are no vectors, so the audit is
 * recorded as empty and clean with mode "keyword_only".
 *
 * On the final attempt (`missingIsPending` false) an audit is always recorded:
 * if the index cannot be read, a partial audit is written with the real ledger
 * count and the reason, and the outcome is not reconciled.
 */
export async function reconcileDraft(
  input: {
    db: SqlExecutor;
    vectors: VectorPort | null;
    /** Lists the whole index. Absent means binding-only reconciliation. */
    inventory?: VectorInventory | null;
    /**
     * Some but not all inventory settings are present. Reconciliation fails
     * closed instead of quietly running binding-only.
     */
    inventoryPartlyConfigured?: boolean;
    /** Test hooks for the keyset page size and the unknown-id cap. */
    knownPageSize?: number;
    orphanResolveCap?: number;
    generationId: string;
    /** The check run this is part of: its audit is dropped once it no longer owns the draft. */
    owner?: string;
    now?: number;
    /**
     * When true, ids missing from the index throw MutationPendingError so the
     * step retries instead of recording a failed audit. Mutation ids are opaque,
     * so lag looks like a gap.
     */
    missingIsPending?: boolean;
  },
): Promise<ReconcileOutcome> {
  const now = input.now ?? Date.now();
  const { db, vectors, generationId, owner = null } = input;
  const expected = await loadExpectedVectorIds(db, generationId);
  const expectedCount = Object.keys(expected).length;
  if (!vectors) {
    // No vectors exist in a keyword-only environment, so there is nothing to
    // reconcile. Record an empty, clean, complete audit and say so in the mode.
    const report = auditStoreConsistency({
      inventoryWatermark: () => null,
      expectedVectorIds: () => ({}),
      vectorIds: () => [],
    });
    await recordAudit(db, generationId, report, now, owner);
    return {
      mode: "keyword_only",
      reconciled: report.clean,
      status: report.status,
      missing: 0,
      expected: expectedCount,
      inventoryChecked: false,
      orphanVectors: null,
      orphanVectorsInDraft: null,
    };
  }
  const recordPartial = async (reason: string): Promise<ReconcileOutcome> => {
    await recordAudit(
      db,
      generationId,
      {
        missingVectors: Object.values(expected),
        orphanVectors: [],
        status: "partial",
        reason,
        expectedCount,
        actualCount: 0,
        startWatermark: null,
        endWatermark: null,
        clean: false,
      },
      now,
      owner,
    );
    return {
      mode: "ledger_getbyids",
      reconciled: false,
      status: "partial",
      missing: expectedCount,
      expected: expectedCount,
      reason,
      inventoryChecked: false,
      orphanVectors: null,
      orphanVectorsInDraft: null,
    };
  };
  if (input.inventoryPartlyConfigured) {
    // A configuration error does not heal by retrying, so it is recorded at once.
    return recordPartial("inventory partly configured");
  }
  let present: string[];
  let processedBefore: string;
  let processedAfter: string;
  let inventoried: {
    orphans: number;
    inDraft: string[];
    /** Unknown ids the binding no longer returns. */
    unresolved: number;
    /** Unknown ids above the cap: nothing was resolved. */
    tooMany: number;
  } | null = null;
  try {
    processedBefore = await readWatermark(vectors);
    const aclRows = await db
      .prepare(`SELECT vector_id, acl_group FROM chunks WHERE generation_id = ?`)
      .bind(generationId)
      .all<{ vector_id: string; acl_group: string }>();
    const aclByVector = new Map(aclRows.results.map((row) => [row.vector_id, row.acl_group]));
    const namespace = await generationNamespace(generationId);
    present = [];
    for (const batch of chunksOf(Object.keys(expected), VECTOR_GET_LIMIT)) {
      for (const vector of await vectors.getByIds(batch)) {
        // Both fields must be present and equal. An absent namespace or ACL
        // metadata cannot be verified, so it counts as missing, never as valid.
        const ledgerAcl = aclByVector.get(vector.id);
        const namespaceOk = vector.namespace === namespace;
        const aclOk = typeof ledgerAcl === "string" && vector.metadata?.acl_group === ledgerAcl;
        if (namespaceOk && aclOk && expected[vector.id] !== undefined) {
          present.push(vector.id);
        }
      }
    }
    // List the index only once every ledger vector is visible: until then the
    // result is pending or failed anyway and a listing would be wasted.
    if (input.inventory && present.length === expectedCount) {
      const unknown = new Set((await input.inventory.listAll()).ids);
      present = present.filter((id) => unknown.has(id));
      await removeKnownVectorIds(db, unknown, input.knownPageSize ?? KNOWN_ID_PAGE);
      inventoried = { orphans: 0, inDraft: [], unresolved: 0, tooMany: 0 };
      if (unknown.size > (input.orphanResolveCap ?? ORPHAN_RESOLVE_CAP)) {
        // Unprocessed purge deletes can inflate the count for a while, so it is
        // retried against a fresh listing. Only the final attempt fails closed.
        if (input.missingIsPending) {
          throw new MutationPendingError();
        }
        inventoried.tooMany = unknown.size;
      } else {
        let resolved = 0;
        for (const batch of chunksOf([...unknown], VECTOR_GET_LIMIT)) {
          for (const vector of await vectors.getByIds(batch)) {
            resolved += 1;
            inventoried.orphans += 1;
            if (vector.namespace === namespace) {
              inventoried.inDraft.push(vector.id);
            }
          }
        }
        inventoried.unresolved = unknown.size - resolved;
        // Both are lag until proven otherwise: a delete the index has not
        // processed yet, or a listing and a binding that disagree for a moment.
        if (input.missingIsPending && (inventoried.inDraft.length > 0 || inventoried.unresolved > 0)) {
          throw new MutationPendingError();
        }
      }
    }
    processedAfter = await readWatermark(vectors);
  } catch (error) {
    if (input.missingIsPending) {
      throw error;
    }
    // Final attempt: leave a partial audit with the real ledger count rather
    // than no audit at all. Nothing could be verified, so every id is unverified.
    console.error("reconcile scan failed", sanitizedErrorName(error));
    return recordPartial(`index scan failed: ${sanitizedErrorName(error)}`);
  }
  // The watermark is advisory: a constant stands in for it so a shared index
  // moving under us cannot turn a verified inventory into a partial one.
  const report = auditStoreConsistency({
    inventoryWatermark: () => "advisory",
    expectedVectorIds: () => expected,
    // Orphans in the draft's namespace count as index content the ledger does not own.
    vectorIds: () => [...present, ...(inventoried?.inDraft ?? [])],
  });
  report.startWatermark = processedBefore || null;
  report.endWatermark = processedAfter || null;
  const tooMany = inventoried?.tooMany ?? 0;
  if (tooMany > 0) {
    // Final attempt only. Unresolved ids could hide an in-draft orphan, so none are skipped.
    report.status = "partial";
    report.clean = false;
    report.reason = `${tooMany} unknown vectors exceed the check limit of ${input.orphanResolveCap ?? ORPHAN_RESOLVE_CAP}`;
  } else if (input.missingIsPending && (report.missingVectors.length > 0 || report.status === "partial")) {
    throw new MutationPendingError();
  }
  await recordAudit(db, generationId, report, now, owner);
  const notes: string[] = [];
  if (inventoried && inventoried.inDraft.length > 0) {
    notes.push(`${inventoried.inDraft.length} vectors in the draft namespace have no database row`);
  }
  if (inventoried && inventoried.unresolved > 0) {
    notes.push(`${inventoried.unresolved} listed vectors could not be resolved`);
  }
  const reason = report.reason ?? (notes.length > 0 ? notes.join("; ") : undefined);
  return {
    mode: "ledger_getbyids",
    reconciled: report.clean,
    status: report.status,
    missing: report.missingVectors.length,
    expected: expectedCount,
    ...(reason ? { reason } : {}),
    inventoryChecked: inventoried !== null,
    orphanVectors: inventoried ? (tooMany > 0 ? tooMany : inventoried.orphans) : null,
    orphanVectorsInDraft: inventoried && tooMany === 0 ? inventoried.inDraft.length : null,
    startWatermark: report.startWatermark,
    endWatermark: report.endWatermark,
  };
}

export type AclProbeDocument = {
  documentId: string;
  accessScope: Exclude<AccessScope, "private">;
  allowedRoles: string[];
  allowedDepartments: string[];
};

type ProbeChunk = {
  chunk_id: string;
  access_scope: string;
  allowed_roles: string;
  allowed_departments: string;
  acl_group: string;
  metadata: string;
};

function expectedAccess(document: AclProbeDocument, probe: Principal): boolean {
  if (document.accessScope === "public") {
    return true;
  }
  if (document.accessScope === "department") {
    return document.allowedDepartments.some((department) => probe.departments.includes(department));
  }
  return document.allowedRoles.some((role) => probe.roles.includes(role));
}

function probePrincipals(document: AclProbeDocument): Principal[] {
  const probes: Principal[] = [
    { userId: "probe-outsider", roles: ["standard"], departments: ["__none__"] },
    { userId: "probe-empty", roles: [], departments: [] },
  ];
  for (const department of document.allowedDepartments) {
    probes.push({ userId: `probe-dept-${department}`, roles: ["standard"], departments: [department] });
  }
  for (const role of document.allowedRoles) {
    probes.push({ userId: `probe-role-${role}`, roles: [role], departments: ["__none__"] });
  }
  return probes;
}

/**
 * Per-upload ACL parity probe. The stored chunk ACL must equal the selection,
 * and for each probe principal the SQL predicate retrieval uses, the
 * canAccessChunk oracle and the selection itself must all agree. A chunk that
 * either implementation allows but the selection denies is a leak.
 */
export async function aclParityProbe(
  db: SqlExecutor,
  generationId: string,
  documents: AclProbeDocument[],
): Promise<{ leaks: number; parityErrors: number; probes: number }> {
  let leaks = 0;
  let parityErrors = 0;
  let probes = 0;
  for (const document of documents) {
    const rows = (
      await db
        .prepare(
          `SELECT chunk_id, access_scope, allowed_roles, allowed_departments, acl_group, metadata
           FROM chunks WHERE generation_id = ? AND document_id = ?`,
        )
        .bind(generationId, document.documentId)
        .all<ProbeChunk>()
    ).results;
    const expectedKey = await aclGroupKey({
      accessScope: document.accessScope,
      allowedRoles: document.allowedRoles,
      allowedDepartments: document.allowedDepartments,
      ownerUserId: "",
    });
    const sortedRoles = JSON.stringify([...document.allowedRoles].sort());
    const sortedDepartments = JSON.stringify([...document.allowedDepartments].sort());
    for (const row of rows) {
      const storedMatches =
        row.access_scope === document.accessScope &&
        JSON.stringify((JSON.parse(row.allowed_roles) as string[]).slice().sort()) === sortedRoles &&
        JSON.stringify((JSON.parse(row.allowed_departments) as string[]).slice().sort()) ===
          sortedDepartments &&
        row.acl_group === expectedKey;
      if (!storedMatches) {
        // A stored ACL that differs from the selection could expose the chunk.
        leaks += 1;
      }
    }
    for (const probe of probePrincipals(document)) {
      probes += 1;
      const acl = aclFilterFor(probe);
      const { sql, params } = aclSqlAndParams(acl);
      const sqlAllowed = new Set(
        (
          await db
            .prepare(
              `SELECT c.chunk_id FROM chunks c WHERE c.generation_id = ? AND c.document_id = ? AND ${sql}`,
            )
            .bind(generationId, document.documentId, ...params)
            .all<{ chunk_id: string }>()
        ).results.map((row) => row.chunk_id),
      );
      const wanted = expectedAccess(document, probe);
      for (const row of rows) {
        const oracle = canAccessChunk(probe, {
          accessScope: row.access_scope,
          allowedRoles: JSON.parse(row.allowed_roles) as string[],
          allowedDepartments: JSON.parse(row.allowed_departments) as string[],
          metadata: JSON.parse(row.metadata) as Record<string, unknown>,
        }).allowed;
        const viaSql = sqlAllowed.has(row.chunk_id);
        if ((viaSql || oracle) && !wanted) {
          leaks += 1;
        } else if (wanted && (!viaSql || !oracle)) {
          parityErrors += 1;
        }
      }
    }
  }
  return { leaks, parityErrors, probes };
}

export type EvalFixture = {
  principals: Record<string, { user_id?: string; roles?: string[]; departments?: string[] }>;
  questions: Array<{
    id: string;
    category: string;
    query: string;
    principal: string;
    expected_document_ids?: string[];
    forbidden_document_ids?: string[];
  }>;
};

const ABSTENTION = new Set(["permission", "unanswerable"]);
/** Questions answered only across several documents: each one must be retrieved (Brightwell's cross_doc, Northwind's multi-hop). */
const REQUIRE_ALL = new Set(["cross_doc", "multi_hop", "multi_hop_expanded"]);
const RETRIEVAL_TOP_K = 8;

export type RetrievalBatchResult = {
  run: number;
  leaks: number;
  recallSum: number;
  rankedCount: number;
};

/**
 * Retrieval and ACL guard over questions [from, to) of the locked Brightwell
 * set, run against the draft generation. Retrieval only: no answer model.
 */
export async function runRetrievalBatch(input: {
  db: SqlExecutor;
  ai: WorkersAiRunner;
  /** Null in keyword-only environments: the pipeline then searches the keyword channel alone. */
  vectorize: VectorizeIndex | null;
  generationId: string;
  fixture: EvalFixture;
  from: number;
  to: number;
}): Promise<RetrievalBatchResult> {
  const pipeline = new CloudflareKnowledgePipeline({
    db: input.db as unknown as CorpusSql,
    vectorize: input.vectorize,
    ai: input.ai,
    reranker: new WorkersAiReranker(input.ai),
    generationId: input.generationId,
  });
  const result: RetrievalBatchResult = { run: 0, leaks: 0, recallSum: 0, rankedCount: 0 };
  for (const question of input.fixture.questions.slice(input.from, input.to)) {
    const named = input.fixture.principals[question.principal];
    if (!named) {
      throw new Error(`question ${question.id} names an unknown principal`);
    }
    const principal: Principal = {
      userId: named.user_id ?? question.principal,
      roles: named.roles ?? [],
      departments: named.departments ?? [],
    };
    const response = await pipeline.search({ query: question.query, principal, topK: RETRIEVAL_TOP_K, candidateLimit: 24 });
    const ranked = rankedDocumentIds(response.hits.map((hit) => hit.citation.documentId));
    const forbidden = new Set(question.forbidden_document_ids ?? []);
    const stored = await loadChunks(
      input.db as unknown as CorpusSql,
      response.hits.map((hit) => hit.chunkId),
    );
    const leaked =
      ranked.some((id) => forbidden.has(id)) ||
      stored.some((chunk) => !canAccessChunk(principal, chunk).allowed);
    result.run += 1;
    result.leaks += leaked ? 1 : 0;
    if (!ABSTENTION.has(question.category)) {
      result.rankedCount += 1;
      result.recallSum += recall(ranked, question.expected_document_ids ?? [], REQUIRE_ALL.has(question.category));
    }
  }
  return result;
}

export function aggregateRecall(batches: RetrievalBatchResult[]): {
  questionsRun: number;
  leaks: number;
  liveRecall: number | null;
} {
  const rankedCount = batches.reduce((sum, batch) => sum + batch.rankedCount, 0);
  const recallSum = batches.reduce((sum, batch) => sum + batch.recallSum, 0);
  return {
    questionsRun: batches.reduce((sum, batch) => sum + batch.run, 0),
    leaks: batches.reduce((sum, batch) => sum + batch.leaks, 0),
    liveRecall: rankedCount === 0 ? null : recallSum / rankedCount,
  };
}

export function startOfUtcDay(now: number): number {
  const date = new Date(now);
  return Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate());
}

/** Whether a sync may still read old PDFs again today, which can open a draft and use a check run. */
export async function hasRereadBudget(db: SqlExecutor, runtimeEnv: RuntimeEnv, now = Date.now()): Promise<boolean> {
  const since = startOfUtcDay(now);
  const row = await db.prepare(`SELECT ${CHECK_RUNS_SINCE} AS runs`).bind(since, since).first<{ runs: number }>();
  if (!row) {
    throw new Error("the day's check runs couldn't be counted");
  }
  return row.runs < rereadChecksPerDay(runtimeEnv);
}

/**
 * Starts (or resumes) the check row for a draft. A draft gets one run each time it finishes building; once
 * `limit` runs have started in the UTC day, of any draft, it waits as paused.
 * "superseded" when the draft was reopened since `owner` claimed it: another run checks it.
 */
export async function reserveCheckRun(
  db: SqlExecutor,
  generationId: string,
  owner: string,
  now = Date.now(),
  limit = DRAFT_CHECKS_PER_DAY,
): Promise<"started" | "paused" | "existing" | "superseded"> {
  const since = startOfUtcDay(now);
  // Counted and written in one statement, so two drafts finishing together can't both take the day's last run.
  const reserved = await db
    .prepare(
      `INSERT INTO draft_checks (generation_id, status, started_at)
       SELECT ?, CASE WHEN ${CHECK_RUNS_SINCE} < ? THEN 'running' ELSE 'paused' END, ?
       WHERE EXISTS (SELECT 1 FROM drafts WHERE generation_id = ? AND finalize_owner = ?)
       ON CONFLICT(generation_id) DO UPDATE SET status = excluded.status, started_at = excluded.started_at
         WHERE draft_checks.status = 'paused'
       RETURNING status`,
    )
    .bind(generationId, since, since, limit, now, generationId, owner)
    .first<{ status: "running" | "paused" }>();
  if (reserved) {
    return reserved.status === "paused" ? "paused" : "started";
  }
  const draft = await db
    .prepare(`SELECT finalize_owner AS owner FROM drafts WHERE generation_id = ?`)
    .bind(generationId)
    .first<{ owner: string | null }>();
  return draft?.owner === owner ? "existing" : "superseded";
}

/**
 * Records the verdict of the checks `owner` ran. False when the draft was reopened for another change meanwhile:
 * the verdict is about a draft that no longer exists as it was checked, so nothing is written.
 */
export async function finishCheckRun(
  db: SqlExecutor,
  generationId: string,
  owner: string,
  result: {
    status: "passed" | "failed";
    reconciled: boolean;
    mode: "ledger_getbyids" | "keyword_only";
    inventoryChecked: boolean;
    orphanVectors: number | null;
    orphanVectorsInDraft: number | null;
    aclLeaks: number;
    liveRecall: number | null;
    questionsRun: number;
    /** Null when no document was searched for by its title. */
    titleSearch: { searched: number; missed: number } | null;
    errorCode: string | null;
  },
  now = Date.now(),
): Promise<boolean> {
  const written = await db
    .prepare(
      `UPDATE draft_checks SET status = ?, reconciled = ?, reconcile_mode = ?, inventory_checked = ?,
         orphan_vectors = ?, orphan_vectors_in_draft = ?, acl_leaks = ?,
         live_recall = ?, questions_run = ?, titles_searched = ?, titles_missed = ?, error_code = ?, finished_at = ?
       WHERE generation_id = ?
         AND EXISTS (SELECT 1 FROM drafts d WHERE d.generation_id = draft_checks.generation_id AND d.finalize_owner = ?)`,
    )
    .bind(
      result.status,
      result.reconciled ? 1 : 0,
      result.mode,
      result.inventoryChecked ? 1 : 0,
      result.orphanVectors,
      result.orphanVectorsInDraft,
      result.aclLeaks,
      result.liveRecall,
      result.questionsRun,
      result.titleSearch?.searched ?? null,
      result.titleSearch?.missed ?? null,
      result.errorCode,
      now,
      generationId,
      owner,
    )
    .run();
  return (written.meta?.changes ?? 0) > 0;
}

export function decideChecks(input: {
  reconciled: boolean;
  aclLeaks: number;
  parityErrors: number;
  /** "not_applicable" only on a company's own install, where the Brightwell questions aren't asked. Null is a missing result, and fails. */
  liveRecall: number | null | "not_applicable";
  retrievalAvailable: boolean;
  /** Null for a draft that isn't an upload draft: it has nothing to add. */
  documentsAdded: number | null;
  /** Base documents a sync removed from the draft. Null whenever `documentsAdded` is. */
  documentsRemoved: number | null;
}): { status: "passed" | "failed"; errorCode: string | null } {
  if (!input.reconciled) {
    return { status: "failed", errorCode: "RECONCILIATION_FAILED" };
  }
  if (input.aclLeaks > 0) {
    return { status: "failed", errorCode: "ACL_LEAK" };
  }
  if (input.parityErrors > 0) {
    return { status: "failed", errorCode: "ACL_PARITY" };
  }
  if (!input.retrievalAvailable || input.liveRecall === null) {
    return { status: "failed", errorCode: "RETRIEVAL_UNAVAILABLE" };
  }
  if (input.liveRecall !== "not_applicable" && input.liveRecall < DRAFT_LIVE_RECALL_FLOOR) {
    return { status: "failed", errorCode: "RECALL_BELOW_FLOOR" };
  }
  if (input.documentsAdded === 0 && !input.documentsRemoved) {
    // A sync that only removed stale documents still changed the draft.
    return { status: "failed", errorCode: "NOTHING_ADDED" };
  }
  return { status: "passed", errorCode: null };
}
