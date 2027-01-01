import { env } from "cloudflare:workers";
import { beforeAll, describe, expect, it } from "vitest";

import {
  HEALTH_DETAIL_CODES,
  STALE_AUDIT_MS,
  type HealthResponse,
  type HealthRow,
} from "../../../src/lib/contracts/admin-metrics";
import { recordedAiRun } from "../../../src/lib/models/ai-health";
import { MODELS } from "../../../src/lib/models/models";
import { createOpenRouterRunner } from "../../../src/lib/models/openrouter";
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
    expect(row(rows, "openrouter")).toMatchObject({ status: "warning", detail: "no_calls_yet" });
  });

  it("reports only services it checks: no always-ok Brain row, one row for the models", async () => {
    const services = (await health()).map((item) => item.service);
    expect(services).not.toContain("brain");
    expect(services.filter((service) => service === "openrouter")).toHaveLength(1);
  });

  it("says what OpenRouter refused, from the call itself", async () => {
    for (const [status, code] of [[401, "key_refused"], [402, "credits_used_up"], [403, "request_refused"], [429, "rate_limited"]] as const) {
      const refused = createOpenRouterRunner({ apiKey: "a-made-up-key", fetch: async () => Response.json({ error: { code: status, message: "no" } }, { status }) });
      await expect(recordedAiRun(env.OPERATIONS_DB, () => refused.run(MODELS.rerank.id, { query: "q", documents: ["d"] }), () => 5_000)).rejects.toThrow();
      expect(row(await health(), "openrouter")).toMatchObject({ status: "error", detail: code, at: 5_000 });
    }
    await env.OPERATIONS_DB.prepare(`DELETE FROM service_health_events`).run();
  });

  it("reports when the active generation went live", async () => {
    const active = await env.CORPUS_DB.prepare(`SELECT updated_at FROM corpus_generations WHERE id = ?`)
      .bind(generationId)
      .first<{ updated_at: number }>();
    const rows = await health();
    expect(row(rows, "index")).toMatchObject({ status: "ok", detail: "active", generationId, at: active!.updated_at });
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

  it("says when an open draft waits for an admin, and stays quiet while it's still being checked", async () => {
    const at = Date.now() + 1000;
    await env.CORPUS_DB.prepare(`INSERT INTO corpus_generations (id, state, created_at, updated_at) VALUES ('gen-open', 'reconciling', ?, ?)`)
      .bind(at, at)
      .run();
    const checks = async (state: string, status: string | null) => {
      await env.CORPUS_DB.batch([
        env.CORPUS_DB.prepare(`UPDATE corpus_generations SET state = ? WHERE id = 'gen-open'`).bind(state),
        env.CORPUS_DB.prepare(`DELETE FROM draft_checks WHERE generation_id = 'gen-open'`),
      ]);
      if (status) {
        await env.CORPUS_DB.prepare(`INSERT INTO draft_checks (generation_id, status, started_at) VALUES ('gen-open', ?, 1)`).bind(status).run();
      }
      return row(await health(), "index");
    };
    try {
      expect(await checks("reconciling", null)).toMatchObject({ status: "ok", detail: "draft_in_progress" });
      expect(await checks("reconciling", "running")).toMatchObject({ status: "ok", detail: "draft_in_progress" });
      expect(await checks("reconciling", "failed")).toMatchObject({ status: "warning", detail: "draft_checks_failed", at });
      expect(await checks("reconciling", "paused")).toMatchObject({ status: "warning", detail: "draft_checks_paused" });
      expect(await checks("ready", "passed")).toMatchObject({ status: "warning", detail: "draft_ready" });
      // Files were added after a check that failed: it's being built again.
      expect(await checks("indexing", "failed")).toMatchObject({ status: "ok", detail: "draft_in_progress" });
    } finally {
      await env.CORPUS_DB.batch([
        env.CORPUS_DB.prepare(`DELETE FROM draft_checks WHERE generation_id = 'gen-open'`),
        env.CORPUS_DB.prepare(`DELETE FROM corpus_generations WHERE id = 'gen-open'`),
      ]);
    }
  });

  it("warns about an open draft nothing has moved for hours", async () => {
    const HOUR = 60 * 60 * 1000;
    const base = await env.CORPUS_DB.prepare(`SELECT updated_at FROM corpus_generations WHERE id = ?`).bind(generationId).first<{ updated_at: number }>();
    const moved = async (at: number) => {
      await env.CORPUS_DB.batch([
        env.CORPUS_DB.prepare(`UPDATE corpus_generations SET updated_at = ? WHERE id = ?`).bind(at - 1, generationId),
        env.CORPUS_DB.prepare(`UPDATE corpus_generations SET updated_at = ? WHERE id = 'gen-left'`).bind(at),
      ]);
      return row(await health(), "index");
    };
    await env.CORPUS_DB.batch([
      env.CORPUS_DB.prepare(`INSERT INTO corpus_generations (id, state, created_at, updated_at) VALUES ('gen-left', 'indexing', 1, 1)`),
      env.CORPUS_DB.prepare(`INSERT INTO drafts (generation_id, kind, created_by, created_at) VALUES ('gen-left', 'upload', 'member-jordan', 1)`),
    ]);
    try {
      expect(await moved(Date.now() - 2 * HOUR)).toMatchObject({ status: "ok", detail: "draft_in_progress" });
      expect(await moved(Date.now() - 4 * HOUR)).toMatchObject({ status: "warning", detail: "draft_stuck" });
    } finally {
      await env.CORPUS_DB.batch([
        env.CORPUS_DB.prepare(`DELETE FROM drafts WHERE generation_id = 'gen-left'`),
        env.CORPUS_DB.prepare(`DELETE FROM corpus_generations WHERE id = 'gen-left'`),
        env.CORPUS_DB.prepare(`UPDATE corpus_generations SET updated_at = ? WHERE id = ?`).bind(base!.updated_at, generationId),
      ]);
    }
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

  it("says that the library needs a Re-index when another model made its vectors", async () => {
    const relabel = (model: string) => env.CORPUS_DB.prepare(`UPDATE corpus_generations SET embedding_model = ? WHERE id = ?`).bind(model, generationId).run();
    await relabel("some/older-model");
    try {
      expect(row(await health(), "vector_index")).toMatchObject({ status: "warning", detail: "needs_reindex" });
    } finally {
      await relabel(MODELS.embedding.id);
    }
    expect(row(await health(), "vector_index")).toMatchObject({ detail: "synced" });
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

  it("takes the models from the latest health event", async () => {
    await recordServiceHealth(env.OPERATIONS_DB, { service: "openrouter", status: "ok", code: "last_call_ok", at: 1000 });
    expect(row(await health(), "openrouter")).toMatchObject({ status: "ok", detail: "last_call_ok", at: 1000 });
    await recordServiceHealth(env.OPERATIONS_DB, { service: "openrouter", status: "error", code: "timeout", at: 2000 });
    expect(row(await health(), "openrouter")).toMatchObject({ status: "error", detail: "timeout" });
  });

  it("only ever returns closed detail codes", async () => {
    await env.OPERATIONS_DB
      .prepare(
        `INSERT INTO service_health_events (service, status, code, at) VALUES ('openrouter', 'error', 'raw provider message: secret', 3000)`,
      )
      .run();
    for (const item of await health()) {
      expect(HEALTH_DETAIL_CODES as readonly string[]).toContain(item.detail);
    }
    expect(row(await health(), "openrouter").detail).toBe("last_call_failed");
  });
});

describe("recordedAiRun", () => {
  it("records ok and returns the value", async () => {
    const value = await recordedAiRun(env.OPERATIONS_DB, async () => 42, () => 5000);
    expect(value).toBe(42);
    expect(row(await health(), "openrouter")).toMatchObject({ status: "ok", at: 5000 });
  });

  it("records the failure code and rethrows the original error", async () => {
    const boom = new Error("request timed out");
    await expect(
      recordedAiRun(env.OPERATIONS_DB, async () => Promise.reject(boom), () => 6000),
    ).rejects.toBe(boom);
    expect(row(await health(), "openrouter")).toMatchObject({ status: "error", detail: "timeout", at: 6000 });
  });

  it("records a timeout when the call rejects with AbortError after a TimeoutError signal fired", async () => {
    const signal = AbortSignal.timeout(1);
    await aborted(signal);
    const abortError = new DOMException("aborted", "AbortError");
    await expect(
      recordedAiRun(env.OPERATIONS_DB, async () => Promise.reject(abortError), () => 7000, { signal }),
    ).rejects.toBe(abortError);
    expect(row(await health(), "openrouter")).toMatchObject({ status: "error", detail: "timeout", at: 7000 });
  });

  it("does not hide the model result when the health write fails", async () => {
    const broken = { prepare: () => { throw new Error("db down"); } } as never;
    await expect(recordedAiRun(broken, async () => "fine")).resolves.toBe("fine");
  });
});
