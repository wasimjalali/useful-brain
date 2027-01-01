import { env } from "cloudflare:workers";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { resultStep } from "../../../src/lib/brain/turn-trace";
import type { TurnReason } from "../../../src/lib/turn-reasons";
import { recordTurnSteps } from "../../../src/lib/store/turn-steps";
import worker from "../src";
import { seedTurn } from "./admin-helpers";
import { seedPersonas, seedPrincipals } from "./seed";

const TOKEN = "test-health-token";
const HOUR = 60 * 60 * 1000;
const now = Date.now();
const LONG_AGO = now - 4 * HOUR;

const corpus = env.CORPUS_DB;
const operations = env.OPERATIONS_DB;

async function ask(
  authorization: string | null = `Bearer ${TOKEN}`,
  overrides: Record<string, unknown> = {},
): Promise<{ status: number; body: unknown }> {
  const response = await worker.fetch(
    new Request("https://brain.internal/health/deep", { headers: authorization === null ? {} : { authorization } }),
    { ...env, VECTORIZE: {}, HEALTH_CHECK_TOKEN: TOKEN, ...overrides } as never,
  );
  const text = await response.text();
  return { status: response.status, body: response.headers.get("content-type")?.includes("json") ? JSON.parse(text) : text };
}

const healthy = { status: 200, body: { ok: true, codes: [] } };
const failing = (...codes: string[]) => ({ status: 503, body: { ok: false, codes } });

/** A database that fails every query, or answers with another size. */
const brokenDb = {
  prepare: () => {
    throw new Error("D1_ERROR: brightwell-secret-table is overloaded");
  },
};
const sizedDb = (db: D1Database, size: number) => ({
  prepare: (sql: string) => ({
    bind: (...values: unknown[]) => ({
      all: async () => {
        const result = await db.prepare(sql).bind(...values).all();
        return { ...result, meta: { ...result.meta, size_after: size } };
      },
    }),
  }),
});

async function generation(id: string, state: string, at: number): Promise<void> {
  await corpus
    .prepare(`INSERT INTO corpus_generations (id, state, created_at, updated_at) VALUES (?, ?, ?, ?)`)
    .bind(id, state, at, at)
    .run();
}

async function draft(state: string, at: number): Promise<void> {
  await generation("gen-draft", state, at);
  await corpus.prepare(`INSERT INTO drafts (generation_id, kind, created_by, created_at) VALUES ('gen-draft', 'upload', 'member-jordan', ?)`).bind(at).run();
}

async function upload(stage: string, at: number): Promise<void> {
  await corpus
    .prepare(`INSERT INTO upload_batches (id, generation_id, created_by, access_scope, idempotency_key, created_at) VALUES ('ub-1', 'gen-draft', 'member-jordan', 'public', 'k1', ?)`)
    .bind(at)
    .run();
  await corpus
    .prepare(`INSERT INTO upload_files (id, batch_id, file_name, byte_size, document_id, stage, created_at, updated_at) VALUES ('uf-1', 'ub-1', 'leave.md', 1, 'doc-1', ?, ?, ?)`)
    .bind(stage, at, at)
    .run();
}

async function check(status: string, at: number): Promise<void> {
  await corpus
    .prepare(`INSERT INTO draft_checks (generation_id, status, started_at, finished_at) VALUES ('gen-draft', ?, ?, ?)`)
    .bind(status, at, status === "passed" || status === "failed" ? at : null)
    .run();
}

async function aiCalls(service: string, statuses: string[], at = now - 60_000): Promise<void> {
  for (const [index, status] of statuses.entries()) {
    await operations
      .prepare(`INSERT INTO service_health_events (service, status, code, at) VALUES (?, ?, 'x', ?)`)
      .bind(service, status, at + index)
      .run();
  }
}

async function search(id: string, mode: string, at: number): Promise<void> {
  await seedTurn({ id, question: "How long is leave?", at });
  await operations
    .prepare(`INSERT INTO turn_steps (message_id, seq, step, detail_json) VALUES (?, 1, 'retrieve', ?)`)
    .bind(id, JSON.stringify({ mode }))
    .run();
}

/** Finished questions, oldest first: how each ended, and why. */
async function questions(...endings: [answerType: string, reason?: TurnReason][]): Promise<void> {
  for (const [answerType, reason] of endings) {
    const id = `q-${asked++}`;
    await seedTurn({ id, question: "How long is leave?", at: now - 60_000 + asked });
    await recordTurnSteps(operations as never, id, [resultStep(answerType, reason)]);
  }
}
let asked = 0;

beforeEach(async () => {
  await corpus.batch(
    ["draft_checks", "draft_actions", "upload_files", "upload_batches", "connector_syncs", "connectors", "drive_syncs", "drive_folders", "drafts", "chunks", "corpus_state", "corpus_generations", "sources"].map((table) =>
      corpus.prepare(`DELETE FROM ${table}`),
    ),
  );
  await operations.batch(
    ["service_health_events", "turn_steps", "approvals", "agent_runs", "messages", "conversations", "chat_retention"].map((table) =>
      operations.prepare(`DELETE FROM ${table}`),
    ),
  );
  await seedPrincipals();
  await seedPersonas();
});

describe("GET /health/deep: who may ask", () => {
  it.each([
    ["no secret is set", `Bearer ${TOKEN}`, { HEALTH_CHECK_TOKEN: undefined }],
    ["the secret is empty", "Bearer ", { HEALTH_CHECK_TOKEN: "" }],
    ["no token is sent", null, {}],
    ["the token is wrong", "Bearer nope", {}],
    ["the token has no scheme", TOKEN, {}],
  ])("answers 404 and reads no database when %s", async (_name, authorization, overrides) => {
    const prepare = vi.fn();
    const answer = await ask(authorization, { ...overrides, CORPUS_DB: { prepare }, OPERATIONS_DB: { prepare } });
    expect(answer.status).toBe(404);
    expect(prepare).not.toHaveBeenCalled();
  });
});

describe("GET /health/deep: what it finds", () => {
  it("is healthy on a new install where nothing was ever published", async () => {
    expect(await ask()).toEqual(healthy);
  });

  it("names each database that fails, and nothing of the error", async () => {
    expect(await ask(undefined, { CORPUS_DB: brokenDb })).toEqual(failing("CORPUS_DB_DOWN"));
    expect(await ask(undefined, { OPERATIONS_DB: brokenDb })).toEqual(failing("OPERATIONS_DB_DOWN"));
  });

  it("flags a database from 80% of 10 GB", async () => {
    expect(await ask(undefined, { CORPUS_DB: sizedDb(corpus, 7_999_999_999), OPERATIONS_DB: sizedDb(operations, 7_999_999_999) })).toEqual(healthy);
    expect(await ask(undefined, { CORPUS_DB: sizedDb(corpus, 8_000_000_000), OPERATIONS_DB: sizedDb(operations, 8_000_000_000) })).toEqual(
      failing("CORPUS_DB_NEARLY_FULL", "OPERATIONS_DB_NEARLY_FULL"),
    );
  });

  it("flags a missing live generation only once something was published", async () => {
    await generation("gen-old", "archived", LONG_AGO);
    expect(await ask()).toEqual(failing("NO_LIVE_DOCUMENTS"));
    await generation("gen-live", "active", LONG_AGO);
    await corpus.prepare(`INSERT INTO corpus_state (singleton, active_generation_id) VALUES (1, 'gen-live')`).run();
    expect(await ask()).toEqual(healthy);
  });

  it("flags an unfinished file nothing has touched for hours, and its draft", async () => {
    await draft("indexing", LONG_AGO);
    await upload("embedding", LONG_AGO);
    expect(await ask()).toEqual(failing("UPLOAD_STUCK", "DRAFT_STUCK"));
    await corpus.prepare(`UPDATE upload_files SET updated_at = ?`).bind(now).run();
    expect(await ask()).toEqual(healthy);
  });

  it("doesn't call a draft stuck while it still writes passages", async () => {
    await draft("indexing", LONG_AGO);
    expect(await ask()).toEqual(failing("DRAFT_STUCK"));
    await corpus
      .prepare(
        `INSERT INTO chunks (chunk_id, document_id, document_version_id, generation_id, heading, chunk_index, content, start_offset, end_offset, content_digest, vector_id, acl_group, access_scope, created_at)
         VALUES ('c1', 'doc-1', 'v1', 'gen-draft', 'h', 0, 't', 0, 1, 'd', 'vec-1', ?, 'public', ?)`,
      )
      .bind("a".repeat(32), now)
      .run();
    expect(await ask()).toEqual(healthy);
  });

  it.each([
    ["ready and waiting for a person", "ready", "passed", LONG_AGO, healthy],
    ["ready, and still not published after 2 days", "ready", "passed", now - 49 * HOUR, failing("DRAFT_WAITING")],
    ["whose checks just failed", "reconciling", "failed", now - 2 * HOUR, healthy],
    ["with failed checks nobody looked at for hours", "reconciling", "failed", LONG_AGO, failing("DRAFT_WAITING")],
    ["paused until tomorrow's checks", "reconciling", "paused", now - 23 * HOUR, healthy],
    ["paused, and never tried again", "reconciling", "paused", now - 28 * HOUR, failing("DRAFT_STUCK")],
    ["whose checks never ended", "reconciling", "running", LONG_AGO, failing("DRAFT_STUCK")],
  ])("reads a draft %s", async (_name, state, status, at, expected) => {
    await draft(state, now - 48 * HOUR);
    await check(status, at);
    expect(await ask()).toEqual(expected);
  });

  it("doesn't call a draft stuck while an admin's re-run of its checks is new", async () => {
    await draft("reconciling", LONG_AGO);
    await check("running", LONG_AGO);
    await corpus
      .prepare(`INSERT INTO draft_actions (id, generation_id, kind, status, requested_by, created_at) VALUES ('da-1', 'gen-draft', 'recheck', 'pending', 'member-jordan', ?)`)
      .bind(now)
      .run();
    expect(await ask()).toEqual(healthy);
    await corpus.prepare(`UPDATE draft_actions SET created_at = ?`).bind(LONG_AGO).run();
    expect(await ask()).toEqual(failing("DRAFT_STUCK"));
  });

  it("flags a GitHub sync still open an hour after its deadline", async () => {
    await corpus.prepare(`INSERT INTO sources (id, kind, display_name, config_json, created_at) VALUES ('src-g', 'github', 'Handbook', '{}', 1)`).run();
    await corpus
      .prepare(
        `INSERT INTO connectors (id, kind, source_id, owner, repo, branch, access_scope, status, created_by, updated_by, created_at, updated_at)
         VALUES ('conn-1', 'github', 'src-g', 'brightwell-synthetic', 'handbook', 'main', 'public', 'needs_token', 'member-jordan', 'member-jordan', 1, 1)`,
      )
      .run();
    await corpus
      .prepare(
        `INSERT INTO connector_syncs (id, connector_id, idempotency_key, status, owner, repo, branch, path_prefix, access_scope, requested_by, deadline_at, created_at, updated_at)
         VALUES ('cs-1', 'conn-1', 'k', 'queued', 'brightwell-synthetic', 'handbook', 'main', '', 'public', 'member-jordan', ?, 1, 1)`,
      )
      .bind(now - 2 * HOUR)
      .run();
    expect(await ask()).toEqual(failing("SYNC_STUCK"));
  });

  it("flags a Drive sync still open an hour after its deadline", async () => {
    await corpus.prepare(`INSERT INTO sources (id, kind, display_name, config_json, created_at) VALUES ('src-d', 'http', 'Handbook', '{}', 1)`).run();
    await corpus
      .prepare(
        `INSERT INTO drive_folders (id, source_id, folder_id, name, access_scope, state, next_sync_at, created_by, updated_by, created_at, updated_at)
         VALUES ('df-1', 'src-d', 'folder', 'Handbook', 'public', 'connected', ?, 'member-jordan', 'member-jordan', 1, 1)`,
      )
      .bind(now)
      .run();
    await corpus
      .prepare(
        `INSERT INTO drive_syncs (id, drive_folder_id, idempotency_key, trigger_kind, status, access_scope, requested_by, deadline_at, created_at, updated_at)
         VALUES ('ds-1', 'df-1', 'k', 'schedule', 'queued', 'public', 'member-jordan', ?, 1, 1)`,
      )
      .bind(now - 30 * 60_000)
      .run();
    expect(await ask()).toEqual(healthy);
    await corpus.prepare(`UPDATE drive_syncs SET deadline_at = ?`).bind(now - 2 * HOUR).run();
    expect(await ask()).toEqual(failing("SYNC_STUCK"));
  });

  describe("a connection whose syncs fail", () => {
    async function folder(state: string, failingSince: number | null, nextSyncAt = now) {
      await corpus.prepare(`INSERT INTO sources (id, kind, display_name, config_json, created_at) VALUES ('src-d', 'http', 'Handbook', '{}', 1)`).run();
      await corpus
        .prepare(
          `INSERT INTO drive_folders (id, source_id, folder_id, name, access_scope, state, next_sync_at, sync_failing_since, created_by, updated_by, created_at, updated_at)
           VALUES ('df-1', 'src-d', 'folder', 'Handbook', 'public', ?, ?, ?, 'member-jordan', 'member-jordan', 1, 1)`,
        )
        .bind(state, nextSyncAt, failingSince)
        .run();
    }

    it.each([
      ["for a day", "connected", now - 25 * HOUR, now, failing("SYNC_FAILING")],
      ["since this morning", "connected", now - 23 * HOUR, now, healthy],
      ["while it's paused", "paused", now - 25 * HOUR, now - 25 * HOUR, healthy],
      ["to be checked at all", "connected", null, now - 25 * HOUR, failing("SYNC_FAILING")],
    ])("reads a Drive folder that fails %s", async (_name, state, since, next, expected) => {
      await folder(state, since, next);
      expect(await ask()).toEqual(expected);
    });

    it("leaves a folder that waits behind an open draft, or one that just closed, to that draft's own code", async () => {
      await folder("connected", null, now - 25 * HOUR);
      await draft("ready", now - 2 * HOUR);
      await check("passed", now - 2 * HOUR);
      expect(await ask()).toEqual(healthy);
      await corpus.prepare(`UPDATE drafts SET closed_at = ?`).bind(now - 60_000).run();
      expect(await ask()).toEqual(healthy);
      await corpus.prepare(`UPDATE drafts SET closed_at = ?`).bind(LONG_AGO).run();
      expect(await ask()).toEqual(failing("SYNC_FAILING"));
    });

    it.each([
      ["needs_token", failing("SYNC_FAILING")],
      ["revoked", healthy],
    ])("reads GitHub that's %s", async (status, expected) => {
      await corpus.prepare(`INSERT INTO sources (id, kind, display_name, config_json, created_at) VALUES ('src-g', 'github', 'Handbook', '{}', 1)`).run();
      await corpus
        .prepare(
          `INSERT INTO connectors (id, kind, source_id, owner, repo, branch, access_scope, status, sync_failing_since, revoked_at, created_by, updated_by, created_at, updated_at)
           VALUES ('conn-1', 'github', 'src-g', 'brightwell-synthetic', 'handbook', 'main', 'public', ?1, ?2, CASE ?1 WHEN 'revoked' THEN 1 END, 'member-jordan', 'member-jordan', 1, 1)`,
        )
        .bind(status, now - 25 * HOUR)
        .run();
      expect(await ask()).toEqual(expected);
    });
  });

  it("flags an approved action that never ran, not one nobody decided on", async () => {
    await seedTurn({ id: "m-1", question: "Open a ticket", at: LONG_AGO - HOUR, approval: "pending" });
    await operations.prepare(`UPDATE agent_runs SET status = 'pending_approval'`).run();
    expect(await ask()).toEqual(healthy);
    await operations.prepare(`UPDATE approvals SET status = 'approved'`).run();
    expect(await ask()).toEqual(failing("APPROVAL_STUCK"));
  });

  it("flags an erased person whose chats are still there hours later, not right after", async () => {
    const erasedAt = (at: number | null) =>
      operations.prepare(`UPDATE auth_users SET disabled_at = ?1, erased_at = ?1 WHERE id = 'member-maya'`).bind(at).run();
    await seedTurn({ id: "m-1", owner: "member-maya", question: "How long is leave?", at: now });
    try {
      await erasedAt(now - HOUR);
      expect(await ask()).toEqual(healthy);
      await erasedAt(LONG_AGO);
      expect(await ask()).toEqual(failing("ERASE_STUCK"));
      await operations.batch(["messages", "conversations"].map((table) => operations.prepare(`DELETE FROM ${table}`)));
      expect(await ask()).toEqual(healthy);
    } finally {
      await erasedAt(null);
    }
  });

  it("flags old chats that are still there a day after they should be gone", async () => {
    const DAY = 24 * HOUR;
    const keepFor = (months: number | null, savedAt: number) =>
      operations
        .prepare(`INSERT OR REPLACE INTO chat_retention (id, months, updated_at, updated_by) VALUES (1, ?, ?, 'member-jordan')`)
        .bind(months, savedAt)
        .run();
    await seedTurn({ id: "m-1", question: "How long is leave?", at: now - 200 * DAY });
    await keepFor(null, now - 2 * DAY);
    expect(await ask()).toEqual(healthy);
    await keepFor(12, now - 2 * DAY);
    expect(await ask()).toEqual(healthy);
    await keepFor(6, now - HOUR);
    expect(await ask()).toEqual(healthy);
    await keepFor(6, now - 2 * DAY);
    expect(await ask()).toEqual(failing("OLD_CHATS_STUCK"));
    // A retry adds its message before it moves the chat, which then stays.
    await operations
      .prepare(`INSERT INTO messages (id, conversation_id, role, content, status, created_at, updated_at) VALUES ('retry', 'conv-m-1', 'user', '', 'completed', ?1, ?1)`)
      .bind(now)
      .run();
    expect(await ask()).toEqual(healthy);
  });

  it("flags a model service whose last three calls all failed", async () => {
    await aiCalls("openrouter", ["error", "error"]);
    expect(await ask()).toEqual(healthy);
    await aiCalls("openrouter", ["error"], now - 30_000);
    expect(await ask()).toEqual(failing("OPENROUTER_FAILING"));
    await aiCalls("openrouter", ["ok"], now);
    expect(await ask()).toEqual(healthy);
  });

  it("asks OpenRouter about the key and its credits, and keeps the key out of the answer and the log", async () => {
    const KEY = "a-made-up-key";
    const logged = (["log", "error", "warn"] as const).map((method) => vi.spyOn(console, method).mockImplementation(() => undefined));
    const openRouter = vi.fn(async (url: RequestInfo | URL) =>
      String(url).endsWith("/key")
        ? Response.json({ data: { limit: 50, limit_remaining: 2, expires_at: new Date(now + 24 * HOUR).toISOString() } })
        : new Response(null, { status: 403 }),
    );
    vi.stubGlobal("fetch", openRouter);
    try {
      const answer = await ask(undefined, { OPENROUTER_API_KEY: KEY });
      expect(answer).toEqual(failing("OPENROUTER_KEY_ENDING", "OPENROUTER_CREDITS_LOW"));
      openRouter.mockRejectedValue(new Error(`connection refused for Bearer ${KEY}`));
      expect(await ask(undefined, { OPENROUTER_API_KEY: KEY })).toEqual(healthy);
      openRouter.mockClear();
      expect(await ask(undefined, { OPENROUTER_API_KEY: KEY, MODEL_BACKEND: "workers-ai", AI: { run: async () => ({}) } })).toEqual(healthy);
      expect((await ask("Bearer wrong", { OPENROUTER_API_KEY: KEY })).status).toBe(404);
      expect(openRouter).not.toHaveBeenCalled();
      expect(JSON.stringify([answer, ...logged.map((spy) => spy.mock.calls)])).not.toContain(KEY);
    } finally {
      vi.unstubAllGlobals();
      logged.forEach((spy) => spy.mockRestore());
    }
  });

  it("doesn't count model failures from hours ago", async () => {
    await aiCalls("openrouter", ["error", "error", "error"], LONG_AGO);
    expect(await ask()).toEqual(healthy);
  });

  it("flags three failed questions in a row, when the reranker alone is down and other model calls work", async () => {
    await aiCalls("openrouter", ["ok", "error", "ok", "error", "ok", "error"]);
    await questions(["grounded"], ["unavailable", "search_failed"], ["unavailable", "model_error"]);
    expect(await ask()).toEqual(healthy);
    await questions(["unavailable", "wall_time"]);
    expect(await ask()).toEqual(failing("QUESTIONS_FAILING"));
    // What a person did says nothing either way.
    await questions(["unavailable", "stopped"], ["unavailable", "busy"], ["unavailable", "file_gone"]);
    expect(await ask()).toEqual(failing("QUESTIONS_FAILING"));
    await questions(["grounded"]);
    expect(await ask()).toEqual(healthy);
  });

  it.each([
    ["refused for lack of evidence", "insufficient_evidence", "model_abstained"],
    ["refused after a budget ran out", "insufficient_evidence", "wall_time"],
    ["stopped by the person", "unavailable", "stopped"],
    ["too long for the search limit", "unavailable", "search_limit"],
  ] as const)("doesn't call questions failing that were %s", async (_name, answerType, reason) => {
    await questions([answerType, reason], [answerType, reason], [answerType, reason]);
    expect(await ask()).toEqual(healthy);
  });

  it("flags Vectorize when the last three searches fell back to keywords", async () => {
    await search("m-1", "keyword_only", now - 3000);
    await search("m-2", "keyword_only", now - 2000);
    expect(await ask()).toEqual(healthy);
    await search("m-3", "keyword_only", now - 1000);
    expect(await ask()).toEqual(failing("VECTORIZE_FAILING"));
    // An install with no index searches by keyword on purpose.
    expect(await ask(undefined, { VECTORIZE: undefined })).toEqual(healthy);
    await search("m-4", "hybrid", now);
    expect(await ask()).toEqual(healthy);
  });
});
