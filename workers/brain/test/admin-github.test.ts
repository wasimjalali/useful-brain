import { createExecutionContext, waitOnExecutionContext } from "cloudflare:test";
import { env } from "cloudflare:workers";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import worker from "../src";
import { handleAdminGithubRoute } from "../src/routes/admin-github";
import { syncBatchId } from "../../../src/lib/store/connector-syncs";
import { promoteGeneration, rollbackGeneration } from "../../../src/lib/store/corpus-d1";
import { ensureOpenDraft, failDraft } from "../../../src/lib/store/drafts";
import { seedPersonas, seedPrincipals, type PersonaId } from "./seed";

const IncomingRequest = Request<unknown, IncomingRequestCfProperties>;
const CANARY = `github_pat_${"C".repeat(22)}_canary${"9".repeat(53)}`;
const CANARY_2 = `github_pat_${"D".repeat(22)}_canary${"8".repeat(53)}`;
const COMMIT = "4f6c2a9e0b1d3c5e7f9a1b3c5d7e9f0a2b4c6d8e";
const BASE = "/admin/connectors/github";
const CONNECT = {
  repository: "brightwell-synthetic/handbook",
  branch: "",
  pathPrefix: "docs/",
  readers: { kind: "departments", names: ["engineering"] },
  token: CANARY,
};

let cookies: Record<PersonaId, string>;
let publicKey: string;
let fetchSpy: ReturnType<typeof vi.spyOn>;
let githubAnswers: Response[];
let logs: string[];
let sent: { jobId: string; idempotencyKey: string }[];
let failQueue: boolean;
const responses: string[] = [];
const queue = {
  async send(message: { jobId: string; idempotencyKey: string }) {
    if (failQueue) throw new Error("queue down");
    sent.push(message);
  },
};

function sessionEnv(overrides: Record<string, unknown> = {}) {
  return {
    ...env,
    IDENTITY_MODE: "session",
    LOOPBACK_RUNTIME: "false",
    LOOPBACK_SUBJECT: "",
    CONNECTOR_TOKEN_PUBLIC_KEY: publicKey,
    INGEST_QUEUE: queue,
    ...overrides,
  };
}

async function call(path: string, body?: unknown, cookie = cookies["member-jordan"], overrides = {}) {
  const ctx = createExecutionContext();
  const response = await worker.fetch(
    new IncomingRequest(`https://brain.internal${path}`, {
      method: body === undefined ? "GET" : "POST",
      headers: { "content-type": "application/json", cookie },
      body: body === undefined ? undefined : typeof body === "string" ? body : JSON.stringify(body),
    }),
    sessionEnv(overrides) as typeof env,
    ctx,
  );
  await waitOnExecutionContext(ctx);
  const text = await response.text();
  responses.push(text);
  return { status: response.status, body: JSON.parse(text) as Record<string, any> };
}

function github(status: number, body: unknown, headers: Record<string, string> = {}): Response {
  return new Response(typeof body === "string" ? body : JSON.stringify(body), { status, headers });
}
const REPO_OK = () => github(200, { full_name: "brightwell-synthetic/handbook", default_branch: "main" });
const BRANCH_OK = () => github(200, { name: "main", commit: { sha: COMMIT } });

async function connectorRow() {
  return env.CORPUS_DB.prepare("SELECT * FROM connectors").first<Record<string, unknown>>();
}

/** Connects, and ends the first sync as the workflow would when nothing changed. */
async function connected() {
  githubAnswers.push(REPO_OK(), BRANCH_OK());
  const result = await call(BASE, CONNECT);
  expect(result.status).toBe(200);
  await env.CORPUS_DB.prepare("DELETE FROM connector_syncs").run();
  sent = [];
  return result.body.connector as { revision: number };
}

async function whileDraftIsOpen(work: () => Promise<void>) {
  const { draft } = await ensureOpenDraft(env.CORPUS_DB as never, { kind: "upload", createdBy: "member-jordan" });
  try {
    await work();
  } finally {
    await failDraft(env.CORPUS_DB as never, draft.generationId, "DISCARDED");
  }
}

beforeAll(async () => {
  await seedPrincipals();
  cookies = await seedPersonas();
  const pair = (await crypto.subtle.generateKey(
    { name: "RSA-OAEP", modulusLength: 3072, publicExponent: new Uint8Array([1, 0, 1]), hash: "SHA-256" },
    true,
    ["wrapKey", "unwrapKey"],
  )) as CryptoKeyPair;
  const { kty, n, e } = (await crypto.subtle.exportKey("jwk", pair.publicKey)) as JsonWebKey;
  publicKey = JSON.stringify({ kty, n, e });
}, 60_000);

beforeEach(async () => {
  await env.CORPUS_DB.batch([
    env.CORPUS_DB.prepare("DELETE FROM connector_syncs"),
    env.CORPUS_DB.prepare("DELETE FROM admin_audit"),
    env.CORPUS_DB.prepare("DELETE FROM connectors"),
    env.CORPUS_DB.prepare("DELETE FROM sources WHERE kind = 'github'"),
  ]);
  githubAnswers = [];
  logs = [];
  sent = [];
  failQueue = false;
  fetchSpy = vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
    const url = new URL(input instanceof Request ? input.url : String(input));
    if (url.origin !== "https://api.github.com") throw new Error("unexpected outbound host");
    const next = githubAnswers.shift();
    if (!next) throw new Error("no recorded GitHub answer");
    return next;
  });
  for (const method of ["log", "info", "warn", "error"] as const) {
    vi.spyOn(console, method).mockImplementation((...args: unknown[]) => {
      logs.push(args.map(String).join(" "));
    });
  }
});

afterEach(async () => {
  vi.restoreAllMocks();
  // No token in any response, log line or stored text column but the envelope's own ciphertext.
  const stored = JSON.stringify(await env.CORPUS_DB.prepare("SELECT * FROM connectors").all());
  const sources = JSON.stringify(await env.CORPUS_DB.prepare("SELECT * FROM sources").all());
  const audits = JSON.stringify(await env.CORPUS_DB.prepare("SELECT * FROM admin_audit").all());
  for (const seen of [...responses, ...logs, stored, sources, audits]) {
    expect(seen).not.toContain(CANARY);
    expect(seen).not.toContain(CANARY_2);
  }
  responses.length = 0;
});

describe("connect", () => {
  it("checks the token against GitHub, stores it sealed with the default branch and starts the first sync", async () => {
    expect((await call(BASE)).body).toEqual({ connector: null, keyReady: true });
    githubAnswers.push(REPO_OK(), BRANCH_OK());
    const { status, body } = await call(BASE, CONNECT);
    expect(status).toBe(200);
    expect(body).toEqual({
      outcome: "updated",
      connector: {
        status: "connected",
        hasToken: true,
        repository: "brightwell-synthetic/handbook",
        branch: "main",
        pathPrefix: "docs",
        readers: { kind: "departments", names: ["engineering"] },
        revision: 1,
        lastSync: { status: "queued", errorCode: null, finishedAt: null },
        lastChange: null,
        draftOpen: false,
        unsynced: false,
        failingSince: null,
      },
    });
    expect(sent).toEqual([{ jobId: expect.stringMatching(/^cs-/), idempotencyKey: expect.stringMatching(/^cs-/) }]);
    expect(fetchSpy.mock.calls.map(([request]) => (request as Request).url)).toEqual([
      "https://api.github.com/repos/brightwell-synthetic/handbook",
      "https://api.github.com/repos/brightwell-synthetic/handbook/branches/main",
    ]);
    const row = await connectorRow();
    expect(row).toMatchObject({ status: "connected", branch: "main", path_prefix: "docs", created_by: "member-jordan" });
    expect(typeof row?.token_ciphertext).toBe("string");
    expect((await call(BASE)).body.connector.hasToken).toBe(true);
    const config = await call("/config");
    expect(config.body.connectors.find((c: { kind: string }) => c.kind === "github")).toMatchObject({
      status: "connected",
      connectable: true,
    });
  });

  it.each([
    ["a classic token", { ...CONNECT, token: `ghp_${"a".repeat(36)}` }, "Use a fine-grained token. It starts with github_pat_."],
    ["no owner", { ...CONNECT, repository: "handbook" }, "Enter the repository as owner/name, or paste its link."],
    ["a dot segment branch", { ...CONNECT, branch: "../main" }, "That branch name isn't valid."],
    ["a dot segment prefix", { ...CONNECT, pathPrefix: "docs/../hr" }, "That folder isn't valid. Enter its path in the repository, such as docs."],
    ["admin as a reader", { ...CONNECT, readers: { kind: "roles", names: ["admin"] } }, "Pick who can read these files."],
    ["no readers", { ...CONNECT, readers: undefined }, "Pick who can read these files."],
  ])("refuses %s before calling GitHub", async (_name, input, message) => {
    const { status, body } = await call(BASE, input);
    expect([status, body.code, body.message]).toEqual([400, "VALIDATION_FAILED", message]);
    expect(fetchSpy).not.toHaveBeenCalled();
    expect(await connectorRow()).toBeNull();
  });

  it("refuses a body that isn't a JSON object", async () => {
    expect((await call(BASE, "not json")).status).toBe(400);
    expect((await call(BASE, "[]")).status).toBe(400);
  });

  it.each([
    [[github(401, `{"message":"Bad credentials ${CANARY}"}`)], 400, "TOKEN_REJECTED", "This token can't read that repository."],
    [[github(404, "{}")], 400, "TOKEN_REJECTED", "This token can't read that repository."],
    [[REPO_OK(), github(404, "{}")], 400, "BRANCH_NOT_FOUND", "That branch doesn't exist."],
    [[github(403, "{}", { "retry-after": "60" })], 429, "RATE_LIMITED", "GitHub is rate limiting this token. Try again later."],
    [[github(301, "", { location: "https://api.github.com/repositories/1" })], 400, "REPOSITORY_MOVED", "That repository moved. Enter its new name."],
    [[github(502, "bad gateway")], 503, "GITHUB_UNAVAILABLE", "GitHub didn't answer. Try again."],
  ])("a failed connect check stores nothing (%#)", async (answers, status, code, message) => {
    githubAnswers.push(...answers);
    const result = await call(BASE, CONNECT);
    expect([result.status, result.body.code, result.body.message]).toEqual([status, code, message]);
    expect(await connectorRow()).toBeNull();
    expect(logs.some((line) => line.includes(`"errorCode":"${code}"`))).toBe(true);
  });

  it("connects while another draft is open, and says a sync has to wait for it", async () => {
    await whileDraftIsOpen(async () => {
      githubAnswers.push(REPO_OK(), BRANCH_OK());
      const { status, body } = await call(BASE, CONNECT);
      expect([status, body.connector.status, body.connector.lastSync, body.connector.draftOpen]).toEqual([200, "connected", null, true]);
      expect(sent).toEqual([]);
    });
    expect((await call(BASE)).body.connector.draftOpen).toBe(false);
  });

  it("refuses to seal under a missing or private key, before calling GitHub", async () => {
    for (const key of ["", JSON.stringify({ ...JSON.parse(publicKey), d: "AQAB" })]) {
      const read = await call(BASE, undefined, cookies["member-jordan"], { CONNECTOR_TOKEN_PUBLIC_KEY: key });
      expect(read.body.keyReady, "Settings says it isn't set up").toBe(false);
      const refused = await call(BASE, CONNECT, cookies["member-jordan"], { CONNECTOR_TOKEN_PUBLIC_KEY: key });
      expect([refused.status, refused.body.code]).toEqual([503, "KEY_UNAVAILABLE"]);
    }
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it("refuses a second connect while one is connected", async () => {
    await connected();
    const again = await call(BASE, { ...CONNECT, token: CANARY_2 });
    expect([again.status, again.body.code]).toEqual([409, "CONFLICT"]);
  });
});

describe("what a pasted token can read", () => {
  const LIST = `${BASE}/repositories`;
  const REPOSITORIES = () =>
    github(200, [
      { full_name: "brightwell-synthetic/handbook", default_branch: "main", private: true },
      { full_name: "brightwell-synthetic/docs", default_branch: "trunk", private: false },
    ]);

  it("lists it and stores nothing, not even in the log", async () => {
    githubAnswers.push(REPOSITORIES());
    const { status, body } = await call(LIST, { token: CANARY });
    expect([status, body]).toEqual([
      200,
      {
        repositories: [
          { repository: "brightwell-synthetic/handbook", defaultBranch: "main", private: true },
          { repository: "brightwell-synthetic/docs", defaultBranch: "trunk", private: false },
        ],
        more: false,
      },
    ]);
    expect((fetchSpy.mock.calls as [Request][]).map(([request]) => request.url)).toEqual([
      "https://api.github.com/user/repos?sort=pushed&per_page=100&page=1",
    ]);
    expect(await connectorRow()).toBeNull();
    expect(await env.CORPUS_DB.prepare("SELECT COUNT(*) AS n FROM admin_audit").first()).toEqual({ n: 0 });
    expect(logs.some((line) => line.includes('"operation":"github-repositories"'))).toBe(true);
  });

  it.each([
    [() => github(401, `{"message":"Bad credentials ${CANARY}"}`), 400, "TOKEN_REJECTED", "GitHub refused this token. Create a new one and paste it here."],
    [() => github(429, "{}"), 429, "RATE_LIMITED", "GitHub is rate limiting this token. Try again later."],
    [() => github(200, { odd: CANARY }), 503, "GITHUB_UNAVAILABLE", "GitHub didn't answer. Try again."],
  ])("says why it can't, with fixed copy (%#)", async (answer, status, code, message) => {
    githubAnswers.push(answer());
    const result = await call(LIST, { token: CANARY });
    expect([result.status, result.body.code, result.body.message]).toEqual([status, code, message]);
  });

  it("asks GitHub nothing about a token that isn't fine-grained, and isn't there in the demo", async () => {
    expect((await call(LIST, { token: `ghp_${"a".repeat(36)}` })).body.code).toBe("VALIDATION_FAILED");
    expect((await call(LIST, {})).status).toBe(400);
    const demo = await handleAdminGithubRoute({
      request: new Request(`https://brain.internal${LIST}`, { method: "POST", body: JSON.stringify({ token: CANARY }) }),
      path: LIST,
      env: sessionEnv() as never,
      demo: true,
      principal: {} as never,
      requestId: "r",
      started: 0,
    });
    expect(demo).toBeNull();
    expect(fetchSpy).not.toHaveBeenCalled();
  });
});

describe("edit, replace token and disconnect", () => {
  const EDIT = { repository: "brightwell-synthetic/handbook", branch: "release", pathPrefix: "", readers: { kind: "everyone" } };

  it("edits at the revision the admin saw, and a stale edit changes nothing", async () => {
    const { revision } = await connected();
    const edited = await call(`${BASE}/edit`, { ...EDIT, revision });
    expect(edited.body).toMatchObject({ outcome: "updated", connector: { branch: "release", pathPrefix: "", readers: { kind: "everyone" }, revision: 2 } });
    const stale = await call(`${BASE}/edit`, { ...EDIT, branch: "main", revision });
    expect(stale.body).toMatchObject({ outcome: "stale", connector: { branch: "release", revision: 2 } });
    expect(fetchSpy).toHaveBeenCalledTimes(2);
    const blank = await call(`${BASE}/edit`, { ...EDIT, branch: "", revision: 2 });
    expect(blank.status).toBe(400);
  });

  it("waits for a queued or running sync to edit, but always allows Replace token and Disconnect", async () => {
    const { revision } = await connected();
    const row = await connectorRow();
    await env.CORPUS_DB.prepare(
      `INSERT INTO connector_syncs (id, connector_id, idempotency_key, status, owner, repo, branch, path_prefix,
         access_scope, requested_by, deadline_at, created_at, updated_at)
       VALUES ('sync-1', ?, 'key-1', 'queued', 'brightwell-synthetic', 'handbook', 'main', 'docs', 'department', 'member-jordan', 9, 1, 1)`,
    )
      .bind(row?.id)
      .run();
    const locked = await call(`${BASE}/edit`, { ...EDIT, revision });
    expect([locked.status, locked.body.code, locked.body.message]).toEqual([409, "CONFLICT", "Wait for the running sync to finish."]);
    expect((await call(BASE)).body.connector).toMatchObject({ branch: "main", revision, lastSync: { status: "queued", errorCode: null } });

    githubAnswers.push(REPO_OK(), BRANCH_OK());
    const replaced = await call(`${BASE}/token`, { token: CANARY_2, revision });
    expect(replaced.body).toMatchObject({ outcome: "updated", connector: { status: "connected", revision: revision + 1 } });
    expect((await connectorRow())?.token_ciphertext).not.toBe(row?.token_ciphertext);
    expect((await call(`${BASE}/disconnect`, {})).body.connector.status).toBe("revoked");
  });

  it("starts the sync a refused token stopped, and none when the old token still worked", async () => {
    const { revision } = await connected();
    githubAnswers.push(REPO_OK(), BRANCH_OK());
    expect((await call(`${BASE}/token`, { token: CANARY_2, revision })).body.connector.lastSync).toBeNull();
    await env.CORPUS_DB.prepare("UPDATE connectors SET status = 'needs_token', sync_failing_since = 7").run();
    expect((await call(BASE)).body.connector.failingSince).toBe(7);
    githubAnswers.push(REPO_OK(), BRANCH_OK());
    const replaced = await call(`${BASE}/token`, { token: CANARY, revision: revision + 1 });
    expect(replaced.body.connector).toMatchObject({ status: "connected", lastSync: { status: "queued" } });
    expect(sent).toHaveLength(1);
  });

  it("checks a replacement token against the stored repository and refuses a stale one", async () => {
    const { revision } = await connected();
    githubAnswers.push(github(401, "{}"));
    expect((await call(`${BASE}/token`, { token: CANARY_2, revision })).body.code).toBe("TOKEN_REJECTED");
    const stale = await call(`${BASE}/token`, { token: CANARY_2, revision: revision + 5 });
    expect(stale.body).toMatchObject({ outcome: "stale", connector: { revision } });
    expect(fetchSpy).toHaveBeenCalledTimes(3);
  });

  it("disconnect removes the token, is safe to repeat and keeps the row for a reconnect", async () => {
    await connected();
    const id = (await connectorRow())?.id;
    const first = await call(`${BASE}/disconnect`, {});
    expect(first.body.connector).toMatchObject({ status: "revoked", hasToken: false });
    expect(await connectorRow()).toMatchObject({
      status: "revoked",
      token_ciphertext: null,
      token_iv: null,
      token_wrapped_key: null,
      token_key_id: null,
    });
    const again = await call(`${BASE}/disconnect`, {});
    expect([again.status, again.body.connector.revision]).toEqual([200, first.body.connector.revision]);

    const staleReconnect = await call(BASE, { ...CONNECT, revision: 1 });
    expect(staleReconnect.body.outcome).toBe("stale");
    githubAnswers.push(REPO_OK(), BRANCH_OK());
    const reconnect = await call(BASE, { ...CONNECT, pathPrefix: "handbook", token: CANARY_2, revision: first.body.connector.revision });
    expect(reconnect.body).toMatchObject({ outcome: "updated", connector: { status: "connected", hasToken: true, pathPrefix: "handbook" } });
    expect((await connectorRow())?.id).toBe(id);
  });

  it("records each change once, and nothing for a stale, refused or repeated one", async () => {
    const recorded = async () =>
      (
        await env.CORPUS_DB.prepare("SELECT action, before_json, after_json, admin_principal_id AS admin FROM admin_audit ORDER BY rowid").all<{
          action: string;
          before_json: string;
          after_json: string;
          admin: string;
        }>()
      ).results;
    const { revision } = await connected();
    expect((await call(`${BASE}/edit`, { ...EDIT, revision })).body.outcome).toBe("updated");
    expect((await call(`${BASE}/edit`, { ...EDIT, revision })).body.outcome).toBe("stale");
    githubAnswers.push(REPO_OK(), BRANCH_OK());
    expect((await call(`${BASE}/token`, { token: CANARY_2, revision: revision + 1 })).body.outcome).toBe("updated");
    expect((await call(`${BASE}/token`, { token: CANARY_2, revision })).body.outcome).toBe("stale");
    const { body } = await call(`${BASE}/disconnect`, {});
    await call(`${BASE}/disconnect`, {});
    // A reconnect is one change, though it sets the repository and the token.
    githubAnswers.push(REPO_OK(), BRANCH_OK());
    expect((await call(BASE, { ...CONNECT, revision: body.connector.revision })).body.outcome).toBe("updated");

    const rows = await recorded();
    expect(rows.map((row) => row.action)).toEqual(["github.connect", "github.edit", "github.token", "github.disconnect", "github.connect"]);
    expect(rows.every((row) => row.admin === "member-jordan")).toBe(true);
    const readers = { accessScope: "department", allowedRoles: [], allowedDepartments: ["engineering"] };
    const first = { repository: "brightwell-synthetic/handbook", branch: "main", pathPrefix: "docs", readers };
    expect(JSON.parse(rows[0].after_json)).toEqual(first);
    expect(JSON.parse(rows[1].before_json)).toEqual(first);
    expect(JSON.parse(rows[1].after_json)).toMatchObject({ branch: "release", pathPrefix: "", readers: { accessScope: "public" } });
  });

  it("answers 404 for edit, replace and disconnect before any connect", async () => {
    expect((await call(`${BASE}/edit`, { ...EDIT, revision: 1 })).status).toBe(404);
    expect((await call(`${BASE}/token`, { token: CANARY, revision: 1 })).status).toBe(404);
    expect((await call(`${BASE}/disconnect`, {})).status).toBe(404);
  });
});

describe("sync now", () => {
  const SYNC = `${BASE}/sync`;
  const syncRows = () =>
    env.CORPUS_DB.prepare("SELECT * FROM connector_syncs ORDER BY created_at, id").all<Record<string, any>>().then((rows) => rows.results);

  it("queues one sync with the connector's snapshot, publishes its job once and locks edits", async () => {
    const { revision } = await connected();
    const before = Date.now();
    const first = await call(SYNC, { idempotencyKey: "sync-key-1" });
    expect(first.status).toBe(200);
    expect(first.body).toMatchObject({ outcome: "updated", connector: { revision, lastSync: { status: "queued", errorCode: null, finishedAt: null } } });
    const [row, ...others] = await syncRows();
    expect(others).toEqual([]);
    expect(row).toMatchObject({
      id: expect.stringMatching(/^cs-[0-9a-f-]{36}$/),
      connector_id: (await connectorRow())?.id,
      idempotency_key: "sync-key-1",
      status: "queued",
      owner: "brightwell-synthetic",
      repo: "handbook",
      branch: "main",
      path_prefix: "docs",
      access_scope: "department",
      allowed_departments: JSON.stringify(["engineering"]),
      generation_id: null,
      requested_by: "member-jordan",
    });
    expect(row.deadline_at - row.created_at).toBe(2 * 60 * 60 * 1000);
    expect(row.created_at).toBeGreaterThanOrEqual(before);
    expect(row.job_enqueued_at).not.toBeNull();
    expect(sent).toEqual([{ jobId: row.id, idempotencyKey: row.id }]);

    // A replay is the same sync and publishes nothing again.
    const replay = await call(SYNC, { idempotencyKey: "sync-key-1" });
    expect(replay.status).toBe(200);
    expect(await syncRows()).toHaveLength(1);
    expect(sent).toHaveLength(1);

    const second = await call(SYNC, { idempotencyKey: "sync-key-2" });
    expect([second.status, second.body.code, second.body.message]).toEqual([409, "CONFLICT", "Wait for the running sync to finish."]);
    const edit = await call(`${BASE}/edit`, { repository: "brightwell-synthetic/handbook", branch: "main", pathPrefix: "", readers: { kind: "everyone" }, revision });
    expect(edit.status).toBe(409);
    expect(await syncRows()).toHaveLength(1);
    // The sync never calls GitHub from Brain: only the connect check did.
    expect(fetchSpy).toHaveBeenCalledTimes(2);
    expect(logs.some((line) => line.includes('"operation":"github-sync"') && line.includes('"status":"ok"'))).toBe(true);
  });

  it("leaves a job the queue refused for a replay or maintenance to publish", async () => {
    await connected();
    failQueue = true;
    const first = await call(SYNC, { idempotencyKey: "sync-key-lost" });
    expect([first.status, first.body.connector.lastSync.status]).toEqual([200, "queued"]);
    const [row] = await syncRows();
    expect(row.job_enqueued_at).toBeNull();
    expect(logs.some((line) => line.includes("connector-sync-enqueue") && line.includes("ENQUEUE_FAILED"))).toBe(true);
    failQueue = false;
    await call(SYNC, { idempotencyKey: "sync-key-lost" });
    expect(sent).toEqual([{ jobId: row.id, idempotencyKey: row.id }]);
    expect((await syncRows())[0].job_enqueued_at).not.toBeNull();
  });

  it("refuses while a draft is open, without a working token, or before any connect, and writes nothing", async () => {
    expect((await call(SYNC, { idempotencyKey: "sync-key-none" })).status).toBe(404);
    await connected();
    expect((await call(SYNC, { idempotencyKey: "has spaces" })).body).toMatchObject({ code: "VALIDATION_FAILED" });
    expect((await call(SYNC, {})).status).toBe(400);

    await whileDraftIsOpen(async () => {
      const busy = await call(SYNC, { idempotencyKey: "sync-key-busy" });
      expect([busy.status, busy.body.code, busy.body.message]).toEqual([409, "DRAFT_BUSY", "Promote or discard the current draft first."]);
    });

    await env.CORPUS_DB.prepare("UPDATE connectors SET status = 'needs_token'").run();
    const rejected = await call(SYNC, { idempotencyKey: "sync-key-token" });
    expect([rejected.status, rejected.body.code]).toEqual([409, "TOKEN_REJECTED"]);

    await call(`${BASE}/disconnect`, {});
    const revoked = await call(SYNC, { idempotencyKey: "sync-key-revoked" });
    expect([revoked.status, revoked.body.code, revoked.body.message]).toEqual([409, "NOT_CONNECTED", "Connect GitHub to sync."]);

    expect(await syncRows()).toEqual([]);
    expect(sent).toEqual([]);
  });
});

describe("what the last sync changed", () => {
  it("names the files it added, changed and removed, and what became of its draft", async () => {
    await connected();
    await call(`${BASE}/sync`, { idempotencyKey: "sync-key-changes" });
    const row = (await connectorRow()) as { source_id: string };
    const [sync] = (await env.CORPUS_DB.prepare("SELECT id FROM connector_syncs").all<{ id: string }>()).results;
    const { draft } = await ensureOpenDraft(env.CORPUS_DB as never, { kind: "upload", createdBy: "member-jordan" });
    const draftId = draft.generationId;
    const file = (generationId: string, name: string) =>
      env.CORPUS_DB.prepare(
        `INSERT INTO document_catalog (document_id, generation_id, title, access_scope, chunk_count, file_name, updated_at)
         VALUES (?, ?, ?, 'public', 1, ?, 1)`,
      ).bind(`gh-${name}`, generationId, name, `${name}.md`);
    const upload = (name: string, stage = "ready") =>
      env.CORPUS_DB.prepare(
        `INSERT INTO upload_files (id, batch_id, file_name, byte_size, document_id, stage, error_code, created_at, updated_at)
         VALUES (?, ?, ?, 1, ?, ?, ?, 1, 1)`,
      ).bind(`f-${name}`, syncBatchId(sync.id), `${name}.md`, `gh-${name}`, stage, stage === "failed" ? "FILE_EMPTY" : null);
    try {
      await env.CORPUS_DB.batch([
        ...["old", "edited", "kept"].map((name) =>
          env.CORPUS_DB.prepare("INSERT INTO documents (id, source_id, path, access_scope, created_at) VALUES (?, ?, ?, 'public', 1)").bind(
            `gh-${name}`,
            row.source_id,
            `${name}.md`,
          ),
        ),
        env.CORPUS_DB.prepare("UPDATE drafts SET base_generation_id = 'g-base' WHERE generation_id = ?").bind(draftId),
        ...["old", "edited", "kept"].map((name) => file("g-base", name)),
        ...["edited", "kept", "new"].map((name) => file(draftId, name)),
        env.CORPUS_DB.prepare(
          `INSERT INTO upload_batches (id, generation_id, created_by, access_scope, idempotency_key, created_at, source_id)
           VALUES (?, ?, 'member-jordan', 'public', 'batch-key', 1, ?)`,
        ).bind(syncBatchId(sync.id), draftId, row.source_id),
        upload("edited"),
        upload("new"),
        upload("empty", "failed"),
        env.CORPUS_DB.prepare("UPDATE connector_syncs SET status = 'succeeded', generation_id = ?, finished_at = 7").bind(draftId),
      ]);
      const changed = async () => (await call(BASE)).body.connector.lastChange;
      // Still being built: a file not copied over yet isn't a removed one.
      expect(await changed()).toEqual({
        at: 7,
        outcome: "checking",
        outdated: false,
        changes: [
          { kind: "changed", name: "edited.md" },
          { kind: "added", name: "new.md" },
        ],
      });
      await env.CORPUS_DB.prepare("UPDATE corpus_generations SET state = 'ready' WHERE id = ?").bind(draftId).run();
      expect(await changed()).toMatchObject({
        outcome: "ready",
        changes: [
          { kind: "changed", name: "edited.md" },
          { kind: "added", name: "new.md" },
          { kind: "removed", name: "old.md" },
        ],
      });

      // Its base was emptied since, but for a row a chat cites: what's left says nothing about what was removed.
      await env.CORPUS_DB.batch([
        env.CORPUS_DB.prepare("INSERT INTO corpus_generations (id, state, created_at, updated_at, emptying_since) VALUES ('g-base', 'archived', 1, 1, 2)"),
        env.CORPUS_DB.prepare("UPDATE upload_files SET in_base = (document_id = 'gh-edited')"),
        env.CORPUS_DB.prepare("DELETE FROM document_catalog WHERE generation_id = 'g-base' AND document_id <> 'gh-old'"),
      ]);
      expect((await changed()).changes).toEqual([
        { kind: "changed", name: "edited.md" },
        { kind: "added", name: "new.md" },
      ]);

      // The draft keeps the settings it was made with, whatever is saved after it.
      const made = { repository: CONNECT.repository, branch: "main", pathPrefix: "docs", readers: CONNECT.readers };
      const save = async (target: object) => {
        const { revision } = (await call(BASE)).body.connector;
        return (await call(`${BASE}/edit`, { ...made, ...target, revision })).body.connector.lastChange;
      };
      for (const other of [
        { readers: { kind: "departments", names: ["finance"] } },
        { repository: "brightwell-synthetic/runbooks" },
        { branch: "release" },
        { pathPrefix: "guides" },
      ]) {
        expect(await save(other)).toMatchObject({ outcome: "ready", outdated: true });
        expect(await save({})).toMatchObject({ outcome: "ready", outdated: false });
      }
    } finally {
      await env.CORPUS_DB.batch([
        env.CORPUS_DB.prepare("DELETE FROM connector_syncs"),
        env.CORPUS_DB.prepare("DELETE FROM upload_files WHERE id LIKE 'f-%'"),
        env.CORPUS_DB.prepare("DELETE FROM upload_batches WHERE idempotency_key = 'batch-key'"),
        env.CORPUS_DB.prepare("DELETE FROM document_catalog WHERE document_id LIKE 'gh-%'"),
        env.CORPUS_DB.prepare("DELETE FROM documents WHERE id LIKE 'gh-%'"),
      ]);
      await failDraft(env.CORPUS_DB as never, draftId, "DISCARDED");
    }
  });
});

describe("settings that aren't live yet", () => {
  it("says so when the newest sync read another place, or live files still have other readers", async () => {
    const { revision } = await connected();
    await call(`${BASE}/sync`, { idempotencyKey: "sync-key-unsynced" });
    await env.CORPUS_DB.prepare("UPDATE connector_syncs SET status = 'no_changes', finished_at = 7").run();
    const { source_id: sourceId } = (await connectorRow()) as { source_id: string };
    const unsynced = async () => (await call(BASE)).body.connector.unsynced;
    const live = (scope: string, departments: string) =>
      env.CORPUS_DB.prepare(
        `INSERT OR REPLACE INTO document_catalog (document_id, generation_id, title, access_scope, allowed_departments, chunk_count, file_name, updated_at)
         VALUES ('gh-live', 'g-live', 'Live', ?, ?, 1, 'live.md', 1)`,
      ).bind(scope, departments);
    try {
      await env.CORPUS_DB.batch([
        env.CORPUS_DB.prepare(
          `INSERT INTO corpus_state (singleton, active_generation_id) VALUES (1, 'g-live')
           ON CONFLICT(singleton) DO UPDATE SET active_generation_id = 'g-live'`,
        ),
        env.CORPUS_DB.prepare(
          "INSERT INTO documents (id, source_id, path, access_scope, created_at) VALUES ('gh-live', ?, 'live.md', 'public', 1)",
        ).bind(sourceId),
        live("department", JSON.stringify(CONNECT.readers.names)),
      ]);
      expect(await unsynced()).toBe(false);

      const target = { repository: CONNECT.repository, branch: "main", pathPrefix: "docs", readers: CONNECT.readers };
      const narrowed = await call(`${BASE}/edit`, { ...target, readers: { kind: "departments", names: ["finance"] }, revision });
      expect(narrowed.body).toMatchObject({ outcome: "updated", connector: { unsynced: true } });
      await live("department", '["finance"]').run();
      expect(await unsynced()).toBe(false);

      const moved = await call(`${BASE}/edit`, {
        ...target,
        repository: "brightwell-synthetic/runbooks",
        readers: { kind: "departments", names: ["finance"] },
        revision: narrowed.body.connector.revision,
      });
      expect(moved.body).toMatchObject({ outcome: "updated", connector: { unsynced: true } });
    } finally {
      await env.CORPUS_DB.batch(
        [
          "DELETE FROM connector_syncs",
          "UPDATE corpus_state SET active_generation_id = NULL",
          "DELETE FROM document_catalog WHERE document_id = 'gh-live'",
          "DELETE FROM documents WHERE id = 'gh-live'",
        ].map((sql) => env.CORPUS_DB.prepare(sql)),
      );
    }
  });

  it("compares with the sync that made the live version, not the newest sync", async () => {
    let { revision } = await connected();
    let clock = Date.now();
    const unsynced = async () => (await call(BASE)).body.connector.unsynced;
    const point = async (pathPrefix: string) => {
      const { body } = await call(`${BASE}/edit`, {
        repository: CONNECT.repository, branch: "main", pathPrefix, readers: CONNECT.readers, revision,
      });
      revision = body.connector.revision;
    };
    /** A sync of the saved place, ended as the workflow ends one. */
    const sync = async (status: "succeeded" | "no_changes", generationId: string | null = null) => {
      const key = `sync-key-live-${(clock += 1)}`;
      expect((await call(`${BASE}/sync`, { idempotencyKey: key })).status).toBe(200);
      await env.CORPUS_DB.prepare(
        "UPDATE connector_syncs SET status = ?, generation_id = ?, created_at = ?, finished_at = ? WHERE idempotency_key = ?",
      ).bind(status, generationId, clock, clock, key).run();
    };
    const draft = async () =>
      (await ensureOpenDraft(env.CORPUS_DB as never, { kind: "upload", createdBy: "member-jordan" })).draft.generationId;
    const promote = async (generationId: string) => {
      await env.CORPUS_DB.prepare("UPDATE corpus_generations SET state = 'ready' WHERE id = ?").bind(generationId).run();
      await promoteGeneration(env.CORPUS_DB as never, generationId);
    };
    /** Syncs the saved place into its own draft. The sync is requested before the draft opens, as Brain requires. */
    const syncDraft = async () => {
      await sync("succeeded");
      const generationId = await draft();
      await env.CORPUS_DB.prepare("UPDATE connector_syncs SET generation_id = ? WHERE created_at = ?").bind(generationId, clock).run();
      return generationId;
    };
    const rollBack = (generationId: string) =>
      rollbackGeneration(env.CORPUS_DB as never, generationId, (clock += 1), {
        adminPrincipalId: "member-jordan",
        requestId: `rollback-${clock}`,
      });
    try {
      const uploadsOnly = await draft();
      await promote(uploadsOnly);
      // No sync yet, and live documents from uploads only.
      expect(await unsynced()).toBe(false);

      const docs = await syncDraft();
      await promote(docs);
      const docsAgain = await syncDraft();
      await promote(docsAgain);
      await rollBack(docs);
      // The same place.
      expect(await unsynced()).toBe(false);

      await point("guides");
      expect(await unsynced()).toBe(true);
      const guides = await syncDraft();
      // The newest sync read the saved place, but its draft is still open, then discarded.
      expect(await unsynced()).toBe(true);
      await failDraft(env.CORPUS_DB as never, guides, "DISCARDED");
      expect(await unsynced()).toBe(true);

      const published = await syncDraft();
      await promote(published);
      expect(await unsynced()).toBe(false);
      // A later upload keeps the synced files.
      await promote(await draft());
      expect(await unsynced()).toBe(false);

      // Another place.
      await rollBack(docs);
      expect(await unsynced()).toBe(true);
      // A sync that found nothing to change speaks for the version live since the last rollback, not before it.
      await sync("no_changes");
      expect(await unsynced()).toBe(false);
      await rollBack(published);
      expect(await unsynced()).toBe(false);
      await rollBack(docs);
      expect(await unsynced()).toBe(true);

      // Back to before any GitHub files.
      await rollBack(uploadsOnly);
      expect(await unsynced()).toBe(true);
    } finally {
      await env.CORPUS_DB.batch([
        env.CORPUS_DB.prepare("DELETE FROM connector_syncs"),
        env.CORPUS_DB.prepare("UPDATE corpus_state SET active_generation_id = NULL"),
      ]);
    }
  });
});

describe("the Sources name", () => {
  const displayName = () =>
    env.CORPUS_DB.prepare("SELECT display_name FROM sources WHERE kind = 'github'").first<{ display_name: string }>().then((row) => row?.display_name);

  it("follows the repository through an edit and a reconnect", async () => {
    const { revision } = await connected();
    expect(await displayName()).toBe("brightwell-synthetic/handbook");
    await call(`${BASE}/edit`, { repository: "brightwell-synthetic/runbooks", branch: "main", pathPrefix: "", readers: { kind: "everyone" }, revision });
    expect(await displayName()).toBe("brightwell-synthetic/runbooks");
    const { body } = await call(`${BASE}/disconnect`, {});
    githubAnswers.push(github(200, { full_name: "brightwell-synthetic/wiki", default_branch: "main" }), BRANCH_OK());
    await call(BASE, { ...CONNECT, repository: "brightwell-synthetic/wiki", token: CANARY_2, revision: body.connector.revision });
    expect(await displayName()).toBe("brightwell-synthetic/wiki");
  });
});
