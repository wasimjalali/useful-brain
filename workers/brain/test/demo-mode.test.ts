import { createExecutionContext, waitOnExecutionContext } from "cloudflare:test";
import { env } from "cloudflare:workers";
import { beforeAll, describe, expect, it, vi } from "vitest";

import worker from "../src";
import { BRAIN_NOT_ENOUGH_EVIDENCE } from "../../../src/lib/agent/host-grounding";
import { DEMO_CLEANUP_STATEMENTS, DEMO_VISITOR_LIFETIME_MS, cleanupDemoVisitors } from "../../../src/lib/demo/demo-cleanup";
import { DEMO_READ_ONLY_MESSAGE } from "../../../src/lib/demo/demo-mode";
import { DEMO_VISITORS_PER_HOUR } from "../../../src/lib/auth/session-account";
import { DEMO_QUESTIONS } from "../../../src/lib/demo/demo-script";
import { brightwellSeedDocuments } from "../../../src/lib/eval/brightwell-seed";
import type { ShellResponse } from "../../../src/lib/contracts/shell";
import { promoteGeneration } from "../../../src/lib/store/corpus-d1";
import { seedCorpusDocuments } from "../../../src/lib/store/corpus-seed";

const IncomingRequest = Request<unknown, IncomingRequestCfProperties>;

const demoEnv = {
  ...env,
  IDENTITY_MODE: "session",
  LOOPBACK_RUNTIME: "false",
  LOOPBACK_SUBJECT: "",
  DEMO_MODE: "true",
} as typeof env;

async function call(
  path: string,
  cookie: string | undefined,
  init: { method?: string; json?: unknown; workerEnv?: typeof env } = {},
): Promise<Response> {
  const ctx = createExecutionContext();
  const body = init.json === undefined ? undefined : JSON.stringify(init.json);
  const response = await worker.fetch(
    new IncomingRequest(`https://brain.internal${path}`, {
      method: init.method ?? (body === undefined ? "GET" : "POST"),
      headers: {
        ...(cookie ? { cookie } : {}),
        ...(body === undefined ? {} : { "content-type": "application/json" }),
      },
      body,
    }),
    init.workerEnv ?? demoEnv,
    ctx,
  );
  await waitOnExecutionContext(ctx);
  return response;
}

async function newVisitor(): Promise<{ cookie: string; id: string }> {
  const response = await call("/auth/demo", undefined, { method: "POST", json: {} });
  expect(response.status).toBe(201);
  const body = (await response.json()) as { user: { id: string }; sessionToken: string };
  return { cookie: `usefulbrain.session=${body.sessionToken}`, id: body.user.id };
}

type TurnResponse = {
  conversationId: string;
  assistantMessageId: string;
  structuredAnswer: { answerType: string; paragraphs: Array<{ text: string; citations: string[] }> };
  retrieval?: { results?: Array<{ citationLabel?: string; documentId?: string | null }> };
};

async function ask(cookie: string, question: string, requestId: string): Promise<TurnResponse> {
  const response = await call("/turns", cookie, { json: { question, requestId } });
  expect(response.status).toBe(200);
  return (await response.json()) as TurnResponse;
}

let visitor: { cookie: string; id: string };

beforeAll(async () => {
  const seeded = await seedCorpusDocuments({ db: env.CORPUS_DB, documents: brightwellSeedDocuments() });
  await promoteGeneration(env.CORPUS_DB, seeded.generationId);
  visitor = await newVisitor();
});

describe("demo sign-in", () => {
  // Staging and preview leave DEMO_MODE unset (src/lib/cf/wrangler-config.test.ts holds that).
  it.each([
    ["DEMO_MODE=false", "false"],
    ["DEMO_MODE unset, as on staging and preview", undefined],
  ])("is refused outside the demo (%s)", async (_label, demoMode) => {
    const sessionEnv = { ...demoEnv, RUNTIME_ENV: "staging", RESOURCES_PROVISIONED: "true", MODELS: {}, DEMO_MODE: demoMode } as typeof env;
    const response = await call("/auth/demo", undefined, { method: "POST", json: {}, workerEnv: sessionEnv });
    expect(response.status).toBe(403);
  });

  it("makes each visitor their own admin who can read every department", async () => {
    const other = await newVisitor();
    expect(other.id).not.toBe(visitor.id);
    const whoami = (await (await call("/whoami", visitor.cookie)).json()) as {
      isAdmin: boolean;
      departments: string[];
      name: string | null;
    };
    expect(whoami.isAdmin).toBe(true);
    expect(whoami.name).toBe("Demo Admin");
    expect([...whoami.departments].sort()).toEqual(
      ["engineering", "executive", "finance", "hr", "legal", "operations", "sales", "support"],
    );
  });

  it("offers a visitor no invites and no connected apps, which the demo refuses", async () => {
    const shell = (await (await call("/shell", visitor.cookie)).json()) as ShellResponse;
    expect(shell).toMatchObject({ canInvite: false, connectedApps: null });
  });

  it("leaves visitors out of People", async () => {
    const response = await call("/admin/people", visitor.cookie);
    expect(response.status).toBe(200);
    expect(JSON.stringify(await response.json())).not.toContain("demo-visitor-");
  });

  it.each([
    ["a Workers AI binding", { AI: { run: async () => ({}) } }],
    ["a model key", { OPENROUTER_API_KEY: "a-made-up-key" }],
    ["a Vectorize binding", { VECTORIZE: { query: async () => ({ matches: [] }) } }],
    ["the production runtime", { RUNTIME_ENV: "production", RESOURCES_PROVISIONED: "true" }],
  ])("refuses to serve with %s", async (_label, extra) => {
    const broken = { ...demoEnv, ...extra } as unknown as typeof env;
    const response = await call("/whoami", visitor.cookie, { workerEnv: broken });
    expect(response.status).toBe(500);
    const health = await call("/shell", visitor.cookie, { workerEnv: broken });
    expect(health.status).toBe(500);
  });
});

describe("demo read-only guard", () => {
  it.each([
    ["POST", "/knowledge/seed"],
    ["POST", "/knowledge/promote"],
    ["POST", "/knowledge/reindex"],
    ["POST", "/admin/invites"],
    ["POST", "/admin/people/demo-maya-chen/reset-link"],
    ["POST", "/account/password"],
    ["POST", "/admin/evals/runs"],
    ["POST", "/admin/to-fix/close"],
    ["POST", "/admin/to-fix/draft"],
    ["POST", "/admin/to-fix/answer"],
    ["POST", "/admin/to-fix/suggest"],
    ["POST", "/admin/to-fix/fix"],
    ["POST", "/admin/to-fix/replacement"],
    ["POST", "/admin/to-fix/check"],
    ["POST", "/admin/to-fix/not-a-conflict"],
    ["POST", "/admin/to-fix/changes"],
    ["POST", "/admin/to-fix/fixed"],
    ["POST", "/admin/documents/doc-1/reviewed"],
    ["POST", "/approvals/start"],
    ["POST", "/admin/uploads"],
    ["POST", "/admin/reindex"],
    ["POST", "/admin/drafts/g-1/recheck"],
    ["POST", "/admin/documents/doc-1/remove"],
    ["POST", "/admin/documents/doc-1/readers"],
    ["POST", "/admin/generations/g-1/rollback"],
    ["POST", "/admin/catalog/backfill"],
    ["PATCH", "/admin/people/demo-maya-chen"],
    ["PUT", "/admin/uploads/u-1"],
  ])("refuses %s %s with the demo message", async (method, path) => {
    const response = await call(path, visitor.cookie, { method, json: {} });
    expect(response.status).toBe(403);
    expect(await response.json()).toEqual({ code: "FORBIDDEN", message: DEMO_READ_ONLY_MESSAGE });
  });

  it("leaves the corpus untouched after a refused write", async () => {
    const before = await env.CORPUS_DB.prepare(`SELECT COUNT(*) AS n FROM corpus_generations`).first<{ n: number }>();
    await call("/knowledge/seed", visitor.cookie, { json: { documents: brightwellSeedDocuments() } });
    const after = await env.CORPUS_DB.prepare(`SELECT COUNT(*) AS n FROM corpus_generations`).first<{ n: number }>();
    expect(after?.n).toBe(before?.n);
  });
});

describe("demo connectors", () => {
  it.each([
    ["GET", "/admin/connectors/github", 404],
    ["POST", "/admin/connectors/github", 403],
    ["POST", "/admin/connectors/github/sync", 403],
    ["GET", "/admin/connectors/drive", 404],
    ["POST", "/admin/connectors/drive", 403],
    ["POST", "/admin/connectors/drive/df-1/sync", 403],
  ])("%s %s answers %i and calls nothing outside", async (method, path, status) => {
    const outbound = vi.spyOn(globalThis, "fetch");
    try {
      const response = await call(path, visitor.cookie, { method, json: method === "GET" ? undefined : {} });
      expect(response.status).toBe(status);
      expect(outbound).not.toHaveBeenCalled();
    } finally {
      outbound.mockRestore();
    }
  });
});

describe("demo answers", () => {
  it("offers exactly the six scripted questions", async () => {
    const response = await call("/suggestions", visitor.cookie);
    const body = (await response.json()) as { suggestions: Array<{ text: string }> };
    expect(body.suggestions.map((item) => item.text)).toEqual(DEMO_QUESTIONS.map((item) => item.question));
  });

  it.each(DEMO_QUESTIONS.map((item, index) => [item.question, index] as const))(
    "answers %s verbatim from its document, with citations",
    async (question, index) => {
      const script = DEMO_QUESTIONS[index];
      const turn = await ask(visitor.cookie, question, `demo-q-${index}`);
      expect(turn.structuredAnswer.answerType).toBe("grounded");
      const paragraphs = turn.structuredAnswer.paragraphs;
      expect(paragraphs).toHaveLength(script.quotes.length);
      for (const [position, quote] of script.quotes.entries()) {
        expect(paragraphs[position].text).toContain(quote);
        expect(paragraphs[position].citations.length).toBeGreaterThan(0);
      }
      const cited = new Set(paragraphs.flatMap((paragraph) => paragraph.citations));
      const citedDocuments = (turn.retrieval?.results ?? [])
        .filter((result) => result.citationLabel && cited.has(result.citationLabel))
        .map((result) => result.documentId);
      expect(citedDocuments.length).toBeGreaterThan(0);
      expect(new Set(citedDocuments)).toEqual(new Set([script.documentId]));
    },
  );

  it("keeps the scripted model's search when FIRST_SEARCH=host", async () => {
    const script = DEMO_QUESTIONS[0];
    const response = await call("/turns", visitor.cookie, {
      json: { question: script.question, requestId: "demo-first-search-host" },
      workerEnv: { ...demoEnv, FIRST_SEARCH: "host" } as typeof env,
    });
    expect(response.status).toBe(200);
    const turn = (await response.json()) as TurnResponse;
    expect(turn.structuredAnswer.answerType).toBe("grounded");
    // A host search would be the question as asked, which leaves no rewrite step.
    const rewrite = await env.OPERATIONS_DB.prepare(
      `SELECT detail_json FROM turn_steps WHERE message_id = ? AND step = 'rewrite'`,
    )
      .bind(turn.assistantMessageId)
      .first<{ detail_json: string }>();
    expect(JSON.parse(rewrite!.detail_json)).toEqual({ queryTokens: script.searchQuery.split(" ").length });
  });

  it("declines an off-script question with the not-enough-evidence answer", async () => {
    const turn = await ask(visitor.cookie, "What is the CEO's favourite colour?", "demo-off-script");
    expect(turn.structuredAnswer.answerType).toBe("insufficient_evidence");
    expect(JSON.stringify(turn.structuredAnswer)).toContain(BRAIN_NOT_ENOUGH_EVIDENCE);
  });

  it("keeps each visitor's chats to themselves", async () => {
    await ask(visitor.cookie, DEMO_QUESTIONS[2].question, "demo-own-chat");
    const other = await newVisitor();
    const mine = ((await (await call("/shell", visitor.cookie)).json()) as { conversations: unknown[] }).conversations;
    const theirs = ((await (await call("/shell", other.cookie)).json()) as { conversations: unknown[] }).conversations;
    expect(mine.length).toBeGreaterThan(0);
    expect(theirs).toEqual([]);
  });
});

describe("demo auth routes", () => {
  it.each(["/auth/login", "/auth/invite/accept", "/auth/invite/check", "/auth/reset/accept", "/auth/reset/check"])("closes %s", async (path) => {
    const response = await call(path, undefined, {
      json: { email: "jordan.ellis@brightwell.example", password: "whatever-password", name: "X", token: "t" },
    });
    expect(response.status).toBe(403);
    expect(await response.json()).toEqual({ code: "FORBIDDEN", message: DEMO_READ_ONLY_MESSAGE });
  });

  it("writes no failed-login rows", async () => {
    const before = await env.OPERATIONS_DB.prepare(`SELECT COUNT(*) AS n FROM auth_login_attempts`).first<{ n: number }>();
    await call("/auth/login", undefined, { json: { email: "nobody@brightwell.example", password: "wrong-password" } });
    const after = await env.OPERATIONS_DB.prepare(`SELECT COUNT(*) AS n FROM auth_login_attempts`).first<{ n: number }>();
    expect(after?.n).toBe(before?.n);
  });

  it("keeps sign out open and revokes only the caller's session", async () => {
    const leaving = await newVisitor();
    expect((await call("/auth/logout", leaving.cookie, { json: {} })).status).toBe(200);
    expect((await call("/whoami", leaving.cookie)).status).toBe(401);
    expect((await call("/whoami", visitor.cookie)).status).toBe(200);
  });

  it("stops making visitors past the hourly ceiling", async () => {
    const now = Date.now();
    const rows = Array.from({ length: DEMO_VISITORS_PER_HOUR }, (_, index) =>
      env.OPERATIONS_DB.prepare(`INSERT INTO principals (id, kind, subject, created_at) VALUES (?, 'user', ?, ?)`).bind(
        `demo-visitor-flood-${index}`,
        `flood-${index}@demo.invalid`,
        now,
      ),
    );
    await env.OPERATIONS_DB.batch(rows);
    const response = await call("/auth/demo", undefined, { method: "POST", json: {} });
    expect(response.status).toBe(503);
    await env.OPERATIONS_DB.prepare(`DELETE FROM principals WHERE id LIKE 'demo-visitor-flood-%'`).run();
    expect((await call("/auth/demo", undefined, { method: "POST", json: {} })).status).toBe(201);
  });

  it("lets concurrent sign-ins fill the ceiling exactly, never past it", async () => {
    const hourAgo = Date.now() - 60 * 60 * 1000;
    const recent = await env.OPERATIONS_DB.prepare(
      `SELECT COUNT(*) AS n FROM principals WHERE id LIKE 'demo-visitor-%' AND created_at >= ?`,
    )
      .bind(hourAgo)
      .first<{ n: number }>();
    const fill = DEMO_VISITORS_PER_HOUR - Number(recent?.n ?? 0) - 2;
    const now = Date.now();
    await env.OPERATIONS_DB.batch(
      Array.from({ length: fill }, (_, index) =>
        env.OPERATIONS_DB.prepare(`INSERT INTO principals (id, kind, subject, created_at) VALUES (?, 'user', ?, ?)`).bind(
          `demo-visitor-race-${index}`,
          `race-${index}@demo.invalid`,
          now,
        ),
      ),
    );
    const statuses = await Promise.all(
      Array.from({ length: 6 }, () => call("/auth/demo", undefined, { method: "POST", json: {} }).then((r) => r.status)),
    );
    expect(statuses.filter((status) => status === 201)).toHaveLength(2);
    expect(statuses.filter((status) => status === 503)).toHaveLength(4);
    const orphans = await env.OPERATIONS_DB.prepare(
      `SELECT COUNT(*) AS n FROM auth_users u WHERE NOT EXISTS (SELECT 1 FROM principals p WHERE p.id = u.id)`,
    ).first<{ n: number }>();
    expect(Number(orphans?.n)).toBe(0);
    await env.OPERATIONS_DB.prepare(`DELETE FROM principals WHERE id LIKE 'demo-visitor-race-%'`).run();
  });
});

describe("demo admin pages without a model", () => {
  it.each([
    "/admin/overview?range=7d",
    "/admin/to-fix",
    "/admin/to-fix/summary",
    "/admin/activity?range=7d",
    "/admin/health",
    "/admin/sources",
    "/admin/sources/summary",
    "/admin/people",
    "/knowledge",
    "/library",
    "/config",
    "/admin/evals/runs",
    "/whoami",
  ])("serves %s", async (path) => {
    const response = await call(path, visitor.cookie);
    expect(response.status).toBe(200);
  });

  it("reports the demo script, not the live model stack", async () => {
    const config = (await (await call("/config", visitor.cookie)).json()) as {
      models: Record<string, string>;
      retrieval: { mode: string };
      connectors: Array<{ id: string; status: string; connectable?: boolean }>;
    };
    expect(config.models).toEqual({ answer: "useful-brain-demo-script", embedding: "none", reranker: "none" });
    expect(config.retrieval.mode).toBe("keyword");
    // Support desk is never wired in the demo, so Settings offers it no Revoke or Restore; GitHub can't connect.
    expect(config.connectors.map(({ id, status, connectable }) => ({ id, status, connectable }))).toEqual([
      { id: "uploads", status: "active", connectable: undefined },
      { id: "support-desk", status: "not_connected", connectable: undefined },
      { id: "github", status: "not_connected", connectable: false },
      { id: "google-drive", status: "not_connected", connectable: false },
    ]);
    const health = (await (await call("/admin/health", visitor.cookie)).json()) as {
      services: Array<{ service: string; status: string }>;
    };
    expect(health.services.map((row) => row.service)).toEqual(["corpus_db", "index"]);
    expect(health.services.every((row) => row.status === "ok")).toBe(true);
  });

  it("shows each visitor only their own questions and traces", async () => {
    const author = await newVisitor();
    const reader = await newVisitor();
    const secret = "Is my private salary 123456 visible to anyone?";
    const turn = await ask(author.cookie, secret, "demo-private-q");
    const asAuthor = JSON.stringify(await (await call("/admin/activity?range=7d", author.cookie)).json());
    expect(asAuthor).toContain("123456");
    for (const path of ["/admin/activity?range=7d", "/admin/to-fix"]) {
      const body = JSON.stringify(await (await call(path, reader.cookie)).json());
      expect(body).not.toContain("123456");
    }
    const overview = (await (await call("/admin/overview?range=7d", reader.cookie)).json()) as Record<string, unknown>;
    expect(JSON.stringify(overview)).not.toContain("123456");
    expect((await call(`/admin/activity/${turn.assistantMessageId}`, reader.cookie)).status).toBe(404);
    expect((await call(`/admin/activity/${turn.assistantMessageId}`, author.cookie)).status).toBe(200);
  });
});

describe("demo document requests", () => {
  it("shows each visitor their own open requests only, with nothing to act on", async () => {
    const [mine, theirs] = [await newVisitor(), await newVisitor()];
    expect((await call("/document-requests", mine.cookie, { json: { question: "Parking rules" } })).status).toBe(200);
    const open = async (cookie: string) =>
      (await (await call("/admin/to-fix", cookie)).json()) as { items: Array<{ wordings?: string[] }>; canAct: boolean };
    expect(await open(mine.cookie)).toMatchObject({ items: [{ wordings: ["Parking rules"] }], canAct: false });
    expect(await open(theirs.cookie)).toMatchObject({ items: [], canAct: false });
  });
});

describe("demo visitor cleanup", () => {
  async function countFor(principalId: string): Promise<number> {
    const queries = [
      `SELECT COUNT(*) AS n FROM principals WHERE id = ?1`,
      `SELECT COUNT(*) AS n FROM auth_sessions WHERE user_id = ?1`,
      `SELECT COUNT(*) AS n FROM roles WHERE principal_id = ?1`,
      `SELECT COUNT(*) AS n FROM conversations WHERE owner_principal_id = ?1`,
      `SELECT COUNT(*) AS n FROM agent_runs WHERE principal_id = ?1`,
      `SELECT COUNT(*) AS n FROM message_feedback WHERE principal_id = ?1`,
      `SELECT COUNT(*) AS n FROM messages m JOIN conversations c ON c.id = m.conversation_id WHERE c.owner_principal_id = ?1`,
    ];
    let total = 0;
    for (const sql of queries) {
      const row = await env.OPERATIONS_DB.prepare(sql).bind(principalId).first<{ n: number }>();
      total += Number(row?.n ?? 0);
    }
    return total;
  }

  it("covers every operations table that can hold a visitor's rows", async () => {
    // Tables reachable from principals through foreign keys must each have a cleanup statement.
    const roots = new Set(["principals"]);
    const { results: tables } = await env.OPERATIONS_DB.prepare(
      `SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' AND name NOT LIKE '_cf_%' AND name <> 'd1_migrations'`,
    ).all<{ name: string }>();
    const references = new Map<string, string[]>();
    for (const { name } of tables) {
      const { results } = await env.OPERATIONS_DB.prepare(`SELECT "table" AS target FROM pragma_foreign_key_list(?)`)
        .bind(name)
        .all<{ target: string }>();
      references.set(name, results.map((row) => row.target));
    }
    let grew = true;
    while (grew) {
      grew = false;
      for (const [table, targets] of references) {
        if (!roots.has(table) && targets.some((target) => roots.has(target))) {
          roots.add(table);
          grew = true;
        }
      }
    }
    const covered = new Set(DEMO_CLEANUP_STATEMENTS.map((entry) => entry.table));
    expect([...roots].filter((table) => !covered.has(table))).toEqual([]);
  });

  it("removes a day-old visitor and everything they made, and keeps a new one", async () => {
    await env.OPERATIONS_DB.prepare(
      `INSERT INTO principals (id, kind, subject, created_at) VALUES ('person-keep', 'user', 'keep@brightwell.example', 0)`,
    ).run();
    const old = await newVisitor();
    const oldTurn = await ask(old.cookie, DEMO_QUESTIONS[0].question, "demo-cleanup-old");
    const feedback = await call(`/messages/${oldTurn.assistantMessageId}/feedback`, old.cookie, { json: { value: "up" } });
    expect(feedback.ok).toBe(true);
    const fresh = await newVisitor();
    await ask(fresh.cookie, DEMO_QUESTIONS[1].question, "demo-cleanup-fresh");
    expect(await countFor(old.id)).toBeGreaterThan(0);

    const freshCreated = await env.OPERATIONS_DB.prepare(`SELECT created_at FROM principals WHERE id = ?`)
      .bind(fresh.id)
      .first<{ created_at: number }>();
    // The old visitor is made a day older; the fresh one stays inside the window.
    await env.OPERATIONS_DB.prepare(`UPDATE principals SET created_at = ? WHERE id = ?`)
      .bind(Number(freshCreated?.created_at) - DEMO_VISITOR_LIFETIME_MS - 1, old.id)
      .run();
    await cleanupDemoVisitors(env.OPERATIONS_DB, Number(freshCreated?.created_at) + 1);

    expect(await countFor(old.id)).toBe(0);
    expect(await countFor(fresh.id)).toBeGreaterThan(0);
    const kept = await env.OPERATIONS_DB.prepare(`SELECT COUNT(*) AS n FROM principals WHERE id = 'person-keep'`).first<{ n: number }>();
    expect(Number(kept?.n)).toBe(1);
    const fk = await env.OPERATIONS_DB.prepare(`SELECT COUNT(*) AS n FROM pragma_foreign_key_check`).first<{ n: number }>();
    expect(Number(fk?.n)).toBe(0);
  });
});
