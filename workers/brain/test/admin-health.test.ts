import { env } from "cloudflare:workers";
import { beforeAll, describe, expect, it } from "vitest";

import {
  HEALTH_DETAIL_CODES,
  STALE_AUDIT_MS,
  type HealthResponse,
  type HealthRow,
} from "../../../src/lib/contracts/admin-metrics";
import { recordedAiRun } from "../../../src/lib/models/ai-health";
import { recordAudit } from "../../../src/lib/store/corpus-d1";
import { recordServiceHealth } from "../../../src/lib/store/service-health";
import { aborted } from "./aborted";
import { call, personaCookies } from "./admin-helpers";
import { seedCorpus } from "./seed";

let cookies: Awaited<ReturnType<typeof personaCookies>>;
let generationId: string;

async function health(overrides: Record<string, string> = {}): Promise<HealthRow[]> {
  const response = await call("/admin/health", cookies["member-jordan"], overrides);
  expect(response.status).toBe(200);
  return ((await response.json()) as HealthResponse).services;
}

function row(rows: HealthRow[], service: string): HealthRow {
  const found = rows.find((item) => item.service === service);
  expect(found, service).toBeDefined();
  return found!;
}

beforeAll(async () => {
  cookies = await personaCookies();
  generationId = (await seedCorpus()).generationId;
});

describe("GET /admin/health", () => {
  it("needs a session", async () => {
    expect((await call("/admin/health")).status).toBe(401);
  });

  it("refuses a member", async () => {
    expect((await call("/admin/health", cookies["member-maya"])).status).toBe(403);
  });

  it("warns when the active generation has no reconciliation audit and no AI call yet", async () => {
    await env.CORPUS_DB.prepare(`DELETE FROM reconciliation_audits`).run();
    const rows = await health();
    expect(row(rows, "corpus_db")).toMatchObject({ status: "ok", detail: "ok" });
    expect(row(rows, "vector_index")).toMatchObject({ status: "warning", detail: "no_audit", generationId });
    expect(row(rows, "workers_ai")).toMatchObject({ status: "warning", detail: "no_calls_yet" });
  });

  it("reports only services it checks: no always-ok Brain row and no AI Gateway row", async () => {
    const services = (await health()).map((item) => item.service);
    expect(services).not.toContain("brain");
    expect(services).not.toContain("ai_gateway");
  });

  it("adds an AI Gateway row when the answer model runs through it, fed by its own calls", async () => {
    const gateway = {
      CHAT_BACKEND: "vertex-gateway",
      CLOUDFLARE_ACCOUNT_ID: "0123456789abcdef0123456789abcdef",
      AI_GATEWAY_ID: "useful-brain",
      AI_GATEWAY_TOKEN: "gateway-run-token",
      VERTEX_PROJECT_ID: "brightwell-brain",
    };
    await env.OPERATIONS_DB.prepare(`DELETE FROM service_health_events`).run();
    expect(row(await health(gateway), "ai_gateway")).toMatchObject({ status: "warning", detail: "no_calls_yet" });
    const db = env.OPERATIONS_DB as never;
    await expect(
      recordedAiRun(db, async () => Promise.reject(new Error("HTTP 429 Too Many Requests")), () => 5_000, { service: "ai_gateway" }),
    ).rejects.toThrow();
    const rows = await health(gateway);
    expect(row(rows, "ai_gateway")).toMatchObject({ status: "error", detail: "rate_limited", at: 5_000 });
    expect(row(rows, "workers_ai")).toMatchObject({ status: "warning", detail: "no_calls_yet" });
    await env.OPERATIONS_DB.prepare(`DELETE FROM service_health_events`).run();
  });

  it("reports when the active generation went live, and no sync row before any connector synced", async () => {
    const active = await env.CORPUS_DB.prepare(`SELECT updated_at FROM corpus_generations WHERE id = ?`)
      .bind(generationId)
      .first<{ updated_at: number }>();
    const rows = await health();
    expect(row(rows, "index")).toMatchObject({ status: "ok", detail: "active", generationId, at: active!.updated_at });
    expect(rows.map((item) => item.service)).not.toContain("connector_sync");
  });

  it("flags a draft that failed after the active generation, but not one an admin discarded", async () => {
    const insert = (id: string, state: string, errorCode: string | null) =>
      env.CORPUS_DB.prepare(
        `INSERT INTO corpus_generations (id, state, error_code, created_at, updated_at) VALUES (?, ?, ?, ?, ?)`,
      )
        .bind(id, state, errorCode, Date.now(), Date.now() + 1000)
        .run();
    await insert("gen-discarded", "failed", "DISCARDED");
    expect(row(await health(), "index")).toMatchObject({ status: "ok", detail: "active" });
    await insert("gen-building", "indexing", null);
    expect(row(await health(), "index")).toMatchObject({ status: "ok", detail: "draft_in_progress" });
    await env.CORPUS_DB.prepare(`UPDATE corpus_generations SET state = 'failed', error_code = 'EMBED_FAILED', updated_at = ? WHERE id = 'gen-building'`)
      .bind(Date.now() + 2000)
      .run();
    expect(row(await health(), "index")).toMatchObject({ status: "warning", detail: "draft_failed" });
    await env.CORPUS_DB.prepare(`DELETE FROM corpus_generations WHERE id IN ('gen-discarded', 'gen-building')`).run();
  });

  it("reports the latest connector sync, and a failed one as a warning", async () => {
    await env.CORPUS_DB.prepare(
      "INSERT INTO sources (id, kind, display_name, config_json, created_at) VALUES ('src-health', 'github', 'brightwell-synthetic/handbook', '{}', 1)",
    ).run();
    await env.CORPUS_DB.prepare(
      `INSERT INTO connectors (id, kind, source_id, owner, repo, branch, path_prefix, access_scope, status,
         token_ciphertext, token_iv, token_wrapped_key, token_key_id, created_by, updated_by, created_at, updated_at)
       VALUES ('conn-health', 'github', 'src-health', 'brightwell-synthetic', 'handbook', 'main', 'docs', 'public', 'connected',
         'c', 'i', 'w', 'k', 'member-jordan', 'member-jordan', 1, 1)`,
    ).run();
    const sync = (id: string, status: string, errorCode: string | null, at: number) =>
      env.CORPUS_DB.prepare(
        `INSERT INTO connector_syncs (id, connector_id, idempotency_key, status, owner, repo, branch, path_prefix, access_scope,
           generation_id, error_code, requested_by, deadline_at, created_at, updated_at, finished_at)
         VALUES (?, 'conn-health', ?, ?, 'brightwell-synthetic', 'handbook', 'main', 'docs', 'public', NULL, ?, 'member-jordan', ?, ?, ?, ?)`,
      )
        .bind(id, id, status, errorCode, at + 1000, at, at, status === "queued" ? null : at + 10)
        .run();
    await sync("sync-ok", "succeeded", null, 1000);
    expect(row(await health(), "connector_sync")).toMatchObject({ status: "ok", detail: "sync_ok", at: 1010 });
    await sync("sync-bad", "failed", "GITHUB_UNAVAILABLE", 2000);
    expect(row(await health(), "connector_sync")).toMatchObject({ status: "warning", detail: "sync_failed", at: 2010 });
    // A sync an admin discarded with its draft is not a failure: the one before it stands.
    await sync("sync-discarded", "failed", "DISCARDED", 3000);
    expect(row(await health(), "connector_sync")).toMatchObject({ detail: "sync_failed", at: 2010 });
    await sync("sync-queued", "queued", null, 4000);
    expect(row(await health(), "connector_sync")).toMatchObject({ status: "ok", detail: "sync_running", at: 4000 });
  });

  it("reports a partial audit as a warning and drift as an error", async () => {
    await recordAudit(
      env.CORPUS_DB,
      generationId,
      { status: "partial", missingVectors: [], orphanVectors: [] } as never,
    );
    expect(row(await health(), "vector_index")).toMatchObject({ status: "warning", detail: "audit_partial" });
    await recordAudit(
      env.CORPUS_DB,
      generationId,
      { status: "complete", missingVectors: ["v1"], orphanVectors: [] } as never,
    );
    expect(row(await health(), "vector_index")).toMatchObject({ status: "error", detail: "drift" });
  });

  it("reports a clean complete audit as synced", async () => {
    await recordAudit(
      env.CORPUS_DB,
      generationId,
      { status: "complete", missingVectors: [], orphanVectors: [] } as never,
    );
    expect(row(await health(), "vector_index")).toMatchObject({
      status: "ok",
      detail: "synced",
      generationId,
    });
  });

  it("reports a clean audit older than the threshold as stale", async () => {
    const now = Date.now();
    await recordAudit(
      env.CORPUS_DB,
      generationId,
      { status: "complete", missingVectors: [], orphanVectors: [] } as never,
      now - STALE_AUDIT_MS - 60_000,
    );
    await env.CORPUS_DB.prepare(`DELETE FROM reconciliation_audits WHERE created_at > ?`).bind(now - STALE_AUDIT_MS).run();
    expect(row(await health(), "vector_index")).toMatchObject({ status: "warning", detail: "stale_audit" });
    await recordAudit(
      env.CORPUS_DB,
      generationId,
      { status: "complete", missingVectors: [], orphanVectors: [] } as never,
      now - STALE_AUDIT_MS + 60_000,
    );
    expect(row(await health(), "vector_index")).toMatchObject({ status: "ok", detail: "synced" });
  });

  it("still answers, with an unreachable vector index, when the audit query itself fails", async () => {
    await env.CORPUS_DB.prepare(`ALTER TABLE reconciliation_audits RENAME TO reconciliation_audits_hidden`).run();
    try {
      const rows = await health();
      expect(row(rows, "corpus_db")).toMatchObject({ status: "ok" });
      expect(row(rows, "vector_index")).toMatchObject({ status: "error", detail: "unreachable" });
    } finally {
      await env.CORPUS_DB.prepare(`ALTER TABLE reconciliation_audits_hidden RENAME TO reconciliation_audits`).run();
    }
  });

  it("takes Workers AI from the latest health event", async () => {
    await recordServiceHealth(env.OPERATIONS_DB, { service: "workers_ai", status: "ok", code: "last_call_ok", at: 1000 });
    expect(row(await health(), "workers_ai")).toMatchObject({ status: "ok", detail: "last_call_ok", at: 1000 });
    await recordServiceHealth(env.OPERATIONS_DB, { service: "workers_ai", status: "error", code: "timeout", at: 2000 });
    expect(row(await health(), "workers_ai")).toMatchObject({ status: "error", detail: "timeout" });
  });

  it("only ever returns closed detail codes", async () => {
    await env.OPERATIONS_DB
      .prepare(
        `INSERT INTO service_health_events (service, status, code, at) VALUES ('workers_ai', 'error', 'raw provider message: secret', 3000)`,
      )
      .run();
    for (const item of await health()) {
      expect(HEALTH_DETAIL_CODES as readonly string[]).toContain(item.detail);
    }
    expect(row(await health(), "workers_ai").detail).toBe("last_call_failed");
  });
});

describe("recordedAiRun", () => {
  it("records ok and returns the value", async () => {
    const value = await recordedAiRun(env.OPERATIONS_DB, async () => 42, () => 5000);
    expect(value).toBe(42);
    expect(row(await health(), "workers_ai")).toMatchObject({ status: "ok", at: 5000 });
  });

  it("records the failure code and rethrows the original error", async () => {
    const boom = new Error("request timed out");
    await expect(
      recordedAiRun(env.OPERATIONS_DB, async () => Promise.reject(boom), () => 6000),
    ).rejects.toBe(boom);
    expect(row(await health(), "workers_ai")).toMatchObject({ status: "error", detail: "timeout", at: 6000 });
  });

  it("records a timeout when the call rejects with AbortError after a TimeoutError signal fired", async () => {
    const signal = AbortSignal.timeout(1);
    await aborted(signal);
    const abortError = new DOMException("aborted", "AbortError");
    await expect(
      recordedAiRun(env.OPERATIONS_DB, async () => Promise.reject(abortError), () => 7000, { signal }),
    ).rejects.toBe(abortError);
    expect(row(await health(), "workers_ai")).toMatchObject({ status: "error", detail: "timeout", at: 7000 });
  });

  it("does not hide the model result when the health write fails", async () => {
    const broken = { prepare: () => { throw new Error("db down"); } } as never;
    await expect(recordedAiRun(broken, async () => "fine")).resolves.toBe("fine");
  });
});
