import { createExecutionContext, waitOnExecutionContext } from "cloudflare:test";
import { env } from "cloudflare:workers";
import { beforeAll, describe, expect, it, vi } from "vitest";

import worker from "../src";
import { aclFilterFor, countReadableDocuments } from "../../../src/lib/acl/access";
import type { BrainConfig } from "../../../src/lib/contracts/brain-config";
import { loadKnowledgeInventory } from "../../../src/lib/store/knowledge-inventory";
import {
  CORPUS_DOCUMENT_IDS,
  EXPECTED_READABLE,
  seedCorpus,
  seedPersonas,
  seedPrincipals,
  seedSessionUser,
  type PersonaId,
} from "./seed";

const IncomingRequest = Request<unknown, IncomingRequestCfProperties>;

const sessionEnv = {
  ...env,
  IDENTITY_MODE: "session",
  LOOPBACK_RUNTIME: "false",
  LOOPBACK_SUBJECT: "",
};

async function call(path: string, cookie?: string, workerEnv: typeof env = sessionEnv, method = "GET") {
  const ctx = createExecutionContext();
  const response = await worker.fetch(
    new IncomingRequest(`https://brain.internal${path}`, {
      method,
      headers: cookie ? { cookie } : {},
    }),
    workerEnv,
    ctx,
  );
  await waitOnExecutionContext(ctx);
  return response;
}

type Whoami = {
  id: string;
  kind: string;
  subject: string;
  roles: string[];
  departments: string[];
  isAdmin: boolean;
  department: string | null;
  readableDocumentCount: number;
};

let cookies: Record<PersonaId, string>;
let generationId: string;

beforeAll(async () => {
  await seedPrincipals();
  cookies = await seedPersonas();
  generationId = (await seedCorpus()).generationId;
});

describe("admin gate", () => {
  for (const path of ["/config", "/admin", "/admin/anything", "/admin/changes", "/admin/drafts/g-x/documents/doc-x", "/admin/connectors/github", "/admin/connectors/drive", "/admin/connectors/drive/shared", "/admin/connectors/drive/nested"]) {
    it(`${path}: no cookie is 401, a member is 403`, async () => {
      expect((await call(path)).status).toBe(401);
      expect((await call(path, cookies["member-maya"])).status).toBe(403);
      expect((await call(path, cookies["member-priya"])).status).toBe(403);
    });
  }

  for (const path of [
    "/admin/connectors/state",
    "/admin/connectors/github",
    "/admin/connectors/github/edit",
    "/admin/connectors/github/token",
    "/admin/connectors/github/disconnect",
    "/admin/connectors/github/sync",
    "/admin/connectors/github/repositories",
    "/admin/connectors/drive",
    "/admin/connectors/drive/check",
    ...["sync", "readers", "auto-publish", "pause", "resume", "disconnect"].map((action) => `/admin/connectors/drive/df-1/${action}`),
  ]) {
    it(`POST ${path}: no cookie is 401, a member is 403`, async () => {
      expect((await call(path, undefined, sessionEnv, "POST")).status).toBe(401);
      expect((await call(path, cookies["member-maya"], sessionEnv, "POST")).status).toBe(403);
      expect((await call(path, cookies["member-priya"], sessionEnv, "POST")).status).toBe(403);
    });
  }

  for (const path of ["/admin/workspace"]) {
    it(`PUT ${path}: no cookie is 401, a member is 403`, async () => {
      expect((await call(path, undefined, sessionEnv, "PUT")).status).toBe(401);
      expect((await call(path, cookies["member-maya"], sessionEnv, "PUT")).status).toBe(403);
      expect((await call(path, cookies["member-priya"], sessionEnv, "PUT")).status).toBe(403);
    });
  }

  it("admin passes the gate: /config is 200, an unrouted /admin path reaches the router 404", async () => {
    expect((await call("/config", cookies["member-jordan"])).status).toBe(200);
    expect((await call("/admin/anything", cookies["member-jordan"])).status).toBe(404);
    expect((await call("/admin", cookies["member-jordan"])).status).toBe(404);
  });

  it("denies role strings that only look like admin", async () => {
    for (const [index, role] of ["Admin", "admin ", "ADMIN", " admin"].entries()) {
      const cookie = await seedSessionUser({
        id: `member-lookalike-${index}`,
        email: `lookalike${index}@brightwell.example`,
        name: "Lookalike",
        roles: [role],
        departments: ["operations"],
      });
      expect((await call("/config", cookie)).status).toBe(403);
      expect((await call("/admin/anything", cookie)).status).toBe(403);
      const whoami = (await (await call("/whoami", cookie)).json()) as Whoami;
      expect(whoami.isAdmin).toBe(false);
    }
  });

  it("admin grants no document read rights", async () => {
    const whoami = (await (await call("/whoami", cookies["member-jordan"])).json()) as Whoami;
    expect(whoami.isAdmin).toBe(true);
    expect(whoami.readableDocumentCount).toBe(EXPECTED_READABLE["member-jordan"]);
    expect(whoami.readableDocumentCount).toBeLessThan(CORPUS_DOCUMENT_IDS.length);
  });

  it("POST /admin/evals/runs refuses a member and a non-admin operator before running anything", async () => {
    expect((await call("/admin/evals/runs", cookies["member-maya"], sessionEnv, "POST")).status).toBe(403);
    const operator = await seedSessionUser({
      id: "member-operator-only",
      email: "operator.only@brightwell.example",
      name: "Operator Only",
      roles: ["operator"],
      departments: ["operations"],
    });
    expect((await call("/admin/evals/runs", operator, sessionEnv, "POST")).status).toBe(403);
  });

  it("keeps /knowledge/* operator-gated for members", async () => {
    expect((await call("/knowledge/reindex", cookies["member-maya"], sessionEnv, "POST")).status).toBe(403);
  });
});

describe("GET /config", () => {
  it("reports models, retrieval profile, generation and exactly the connectors Settings shows, without secrets", async () => {
    const response = await call("/config", cookies["member-jordan"]);
    const body = (await response.json()) as BrainConfig;
    expect(body.models).toEqual({
      answer: "@cf/deepseek-ai/deepseek-v4.1-flash-1214",
      embedding: "@cf/baai/bge-m3",
      reranker: "@cf/baai/bge-reranker-base",
    });
    expect(body.retrieval).toMatchObject({ mode: "keyword", passages: 8, rerankFloor: 0.035 });
    // The same version an answer records, reasoning effort included.
    expect(body.retrieval.configVersion).toMatch(/^real-stack\|.*\|effort-high$/);
    expect(body.activeGenerationId).toBe(generationId);
    // One entry per Settings row: no synthetic policy tools, no unimplemented send_email, no per-source rows.
    expect(body.connectors).toEqual([
      { id: "uploads", kind: "upload", status: "active" },
      { id: "support-desk", kind: "action", approval: true, status: "connected" },
      { id: "github", kind: "github", status: "not_connected", connectable: true },
      { id: "google-drive", kind: "google-drive", status: "not_connected", connectable: true },
    ]);
    expect(JSON.stringify(body)).not.toMatch(/doc-|secret|token/i);
  });

  it("reports Support desk revoked from its live state, and connected again once restored", async () => {
    const desk = async () =>
      ((await (await call("/config", cookies["member-jordan"])).json()) as BrainConfig).connectors.find(
        (connector) => connector.id === "support-desk",
      );
    const setState = (status: string) =>
      worker.fetch(
        new IncomingRequest("https://brain.internal/admin/connectors/state", {
          method: "POST",
          headers: { cookie: cookies["member-jordan"], "content-type": "application/json" },
          body: JSON.stringify({ connectorId: "support-desk", status }),
        }),
        sessionEnv,
        createExecutionContext(),
      );
    try {
      expect((await setState("revoked")).status).toBe(200);
      expect(await desk()).toEqual({ id: "support-desk", kind: "action", approval: true, status: "revoked" });
      expect((await setState("active")).status).toBe(200);
      expect(await desk()).toMatchObject({ status: "connected" });
      // A missing state row fails closed in every guard, so /config calls it revoked too.
      await env.OPERATIONS_DB.prepare(`DELETE FROM connector_states WHERE connector_id = 'support-desk'`).run();
      expect(await desk()).toMatchObject({ status: "revoked" });
    } finally {
      await env.OPERATIONS_DB.prepare(
        `INSERT OR REPLACE INTO connector_states (connector_id, status, updated_at) VALUES ('support-desk', 'active', ?)`,
      )
        .bind(Date.now())
        .run();
    }
  });

  const gatewayEnv = {
    ...sessionEnv,
    CHAT_BACKEND: "vertex-gateway",
    CLOUDFLARE_ACCOUNT_ID: "0123456789abcdef0123456789abcdef",
    AI_GATEWAY_ID: "useful-brain",
    AI_GATEWAY_TOKEN: "gateway-run-token",
    VERTEX_PROJECT_ID: "brightwell-brain",
  } as typeof env;

  it("names Gemini as the answer model when the chat backend is vertex-gateway, and leaks no gateway setting", async () => {
    const response = await call("/config", cookies["member-jordan"], gatewayEnv);
    expect(response.status).toBe(200);
    const text = await response.text();
    expect((JSON.parse(text) as { models: unknown }).models).toEqual({
      answer: "google/gemini-3.8-flash",
      embedding: "@cf/baai/bge-m3",
      reranker: "@cf/baai/bge-reranker-base",
    });
    expect(text).not.toMatch(/gateway-run-token|brightwell-brain|0123456789abcdef|useful-brain/);
  });

  it("fails every request, health included, when vertex-gateway lacks a setting, and logs only its name", async () => {
    const broken = { ...gatewayEnv, AI_GATEWAY_TOKEN: undefined } as typeof env;
    const logged = vi.spyOn(console, "error").mockImplementation(() => undefined);
    try {
      for (const [path, cookie] of [
        ["/health", undefined],
        ["/config", cookies["member-jordan"]],
      ] as const) {
        const response = await call(path, cookie, broken);
        expect(response.status, path).toBe(500);
        expect(await response.json(), path).toMatchObject({ code: "INTERNAL_ERROR" });
      }
      const lines = logged.mock.calls.map(([line]) => String(line));
      expect(lines.filter((line) => line.includes("chat_backend_misconfigured"))).toHaveLength(2);
      expect(lines.join("\n")).toContain("vertex-gateway needs AI_GATEWAY_TOKEN");
      expect(lines.join("\n")).not.toMatch(/brightwell-brain|0123456789abcdef/);
    } finally {
      logged.mockRestore();
    }
  });

  it.each([
    ["an unknown FIRST_SEARCH", { FIRST_SEARCH: "always" }, "FIRST_SEARCH must be one of model, host", "first_search_misconfigured"],
    ["FIRST_SEARCH=host on vertex-gateway", { ...gatewayEnv, FIRST_SEARCH: "host" }, "runs only on Workers AI", "first_search_misconfigured"],
    ["an unknown EARLY_PARAGRAPHS", { EARLY_PARAGRAPHS: "yes" }, "EARLY_PARAGRAPHS must be one of off, on", "early_paragraphs_misconfigured"],
    ["EARLY_PARAGRAPHS=on on vertex-gateway", { ...gatewayEnv, EARLY_PARAGRAPHS: "on" }, "runs only on Workers AI", "early_paragraphs_misconfigured"],
  ])("fails every request, health included, on %s, and logs why", async (_label, extra, reason, event) => {
    const broken = { ...sessionEnv, ...extra } as typeof env;
    const logged = vi.spyOn(console, "error").mockImplementation(() => undefined);
    try {
      for (const [path, cookie] of [
        ["/health", undefined],
        ["/config", cookies["member-jordan"]],
      ] as const) {
        const response = await call(path, cookie, broken);
        expect(response.status, path).toBe(500);
        expect(await response.json(), path).toMatchObject({ code: "INTERNAL_ERROR" });
      }
      const lines = logged.mock.calls.map(([line]) => String(line));
      expect(lines.filter((line) => line.includes(event))).toHaveLength(2);
      expect(lines.join("\n")).toContain(reason);
    } finally {
      logged.mockRestore();
    }
  });
});

describe("catalog backfill route", () => {
  const catalogCount = async () =>
    (
      await env.CORPUS_DB.prepare(`SELECT COUNT(*) AS n FROM document_catalog WHERE generation_id = ?`)
        .bind(generationId)
        .first<{ n: number }>()
    )!.n;

  it("is admin-only: 401 without a session, 403 for a member", async () => {
    expect((await call("/admin/catalog/backfill", undefined, sessionEnv, "POST")).status).toBe(401);
    expect((await call("/admin/catalog/backfill", cookies["member-maya"], sessionEnv, "POST")).status).toBe(403);
  });

  it("the scheduled handler self-heals a missing catalog for the active generation", async () => {
    await env.CORPUS_DB.batch([
      env.CORPUS_DB.prepare(`DELETE FROM document_catalog WHERE generation_id = ?`).bind(generationId),
      env.CORPUS_DB.prepare(`DELETE FROM document_bodies WHERE generation_id = ?`).bind(generationId),
    ]);
    expect(await catalogCount()).toBe(0);
    const ctx = createExecutionContext();
    await worker.scheduled({}, env);
    await waitOnExecutionContext(ctx);
    expect(await catalogCount()).toBe(CORPUS_DOCUMENT_IDS.length);
    await worker.scheduled({}, env);
    expect(await catalogCount()).toBe(CORPUS_DOCUMENT_IDS.length);
  });

  it("whoami never writes; the admin repair fills the rows once and is idempotent", async () => {
    await env.CORPUS_DB.batch([
      env.CORPUS_DB.prepare(`DELETE FROM document_catalog WHERE generation_id = ?`).bind(generationId),
      env.CORPUS_DB.prepare(`DELETE FROM document_bodies WHERE generation_id = ?`).bind(generationId),
    ]);
    expect(await catalogCount()).toBe(0);
    const whoami = (await (await call("/whoami", cookies["member-jordan"])).json()) as Whoami;
    // One predicate everywhere: without catalog rows nothing is readable (or listed) yet.
    expect(whoami.readableDocumentCount).toBe(0);
    expect(await catalogCount()).toBe(0);

    const first = await call("/admin/catalog/backfill", cookies["member-jordan"], sessionEnv, "POST");
    expect(first.status).toBe(200);
    expect(await first.json()).toMatchObject({ generationId, added: CORPUS_DOCUMENT_IDS.length });
    expect(await catalogCount()).toBe(CORPUS_DOCUMENT_IDS.length);
    const second = await call("/admin/catalog/backfill", cookies["member-jordan"], sessionEnv, "POST");
    expect(await second.json()).toMatchObject({ added: 0 });
    expect(await catalogCount()).toBe(CORPUS_DOCUMENT_IDS.length);
    const repaired = (await (await call("/whoami", cookies["member-jordan"])).json()) as Whoami;
    expect(repaired.readableDocumentCount).toBe(EXPECTED_READABLE["member-jordan"]);
  });
});

describe("whoami", () => {
  for (const persona of ["member-maya", "member-priya", "member-jordan"] as const) {
    it(`${persona}: fields and readable count equal the canAccessChunk oracle`, async () => {
      const whoami = (await (await call("/whoami", cookies[persona])).json()) as Whoami;
      expect(whoami.id).toBe(persona);
      expect(whoami.kind).toBe("user");
      expect(whoami.department).toBe(whoami.departments[0]);
      expect(whoami.readableDocumentCount).toBe(EXPECTED_READABLE[persona]);
      const principal = {
        userId: whoami.id,
        roles: whoami.roles,
        departments: whoami.departments,
      };
      const oracle = await loadKnowledgeInventory(env.CORPUS_DB, "keyword", principal);
      expect(whoami.readableDocumentCount).toBe(oracle.documents.length);
      expect(await countReadableDocuments(env.CORPUS_DB, generationId, principal)).toBe(
        oracle.documents.length,
      );
      expect(whoami.readableDocumentCount).toBeLessThan(CORPUS_DOCUMENT_IDS.length);
      expect(() => aclFilterFor(principal)).not.toThrow();
    });
  }

  it("a user with no roles or departments reads only public documents", async () => {
    const cookie = await seedSessionUser({
      id: "member-nobody",
      email: "nobody@brightwell.example",
      name: "Nobody",
      roles: [],
      departments: [],
    });
    const whoami = (await (await call("/whoami", cookie)).json()) as Whoami;
    expect(whoami.department).toBeNull();
    expect(whoami.readableDocumentCount).toBe(2);
  });

  it("reports 0 when there is no active generation", async () => {
    const active = await env.CORPUS_DB.prepare(`SELECT active_generation_id AS id FROM corpus_state WHERE singleton = 1`).first<{ id: string }>();
    expect(active?.id).toBeTruthy();
    await env.CORPUS_DB.prepare(`UPDATE corpus_state SET active_generation_id = NULL WHERE singleton = 1`).run();
    try {
      const whoami = (await (await call("/whoami", cookies["member-maya"])).json()) as Whoami;
      expect(whoami.readableDocumentCount).toBe(0);
    } finally {
      await env.CORPUS_DB.prepare(`UPDATE corpus_state SET active_generation_id = ? WHERE singleton = 1`).bind(active!.id).run();
    }
  });
});
