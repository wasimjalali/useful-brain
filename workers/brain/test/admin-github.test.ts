import { createExecutionContext, waitOnExecutionContext } from "cloudflare:test";
import { env } from "cloudflare:workers";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import worker from "../src";
import { seedPersonas, seedPrincipals, type PersonaId } from "./seed";

const IncomingRequest = Request<unknown, IncomingRequestCfProperties>;
const CANARY = `github_pat_${"C".repeat(22)}_canary${"9".repeat(53)}`;
const CANARY_2 = `github_pat_${"D".repeat(22)}_canary${"8".repeat(53)}`;
const COMMIT = "4f6c2a9e0b1d3c5e7f9a1b3c5d7e9f0a2b4c6d8e";
const BASE = "/admin/connectors/github";
const CONNECT = {
  repository: "northwind-synthetic/handbook",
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
const responses: string[] = [];

function sessionEnv(overrides: Record<string, unknown> = {}) {
  return { ...env, IDENTITY_MODE: "session", LOOPBACK_RUNTIME: "false", LOOPBACK_SUBJECT: "", CONNECTOR_TOKEN_PUBLIC_KEY: publicKey, ...overrides };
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
const REPO_OK = () => github(200, { full_name: "northwind-synthetic/handbook", default_branch: "main" });
const BRANCH_OK = () => github(200, { name: "main", commit: { sha: COMMIT } });

async function connectorRow() {
  return env.CORPUS_DB.prepare("SELECT * FROM connectors").first<Record<string, unknown>>();
}

async function connected() {
  githubAnswers.push(REPO_OK(), BRANCH_OK());
  const result = await call(BASE, CONNECT);
  expect(result.status).toBe(200);
  return result.body.connector as { revision: number };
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
    env.CORPUS_DB.prepare("DELETE FROM connectors"),
    env.CORPUS_DB.prepare("DELETE FROM sources WHERE kind = 'github'"),
  ]);
  githubAnswers = [];
  logs = [];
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
  for (const seen of [...responses, ...logs, stored, sources]) {
    expect(seen).not.toContain(CANARY);
    expect(seen).not.toContain(CANARY_2);
  }
  responses.length = 0;
});

describe("connect", () => {
  it("checks the token against GitHub, then stores it sealed with the default branch", async () => {
    expect((await call(BASE)).body).toEqual({ connector: null });
    githubAnswers.push(REPO_OK(), BRANCH_OK());
    const { status, body } = await call(BASE, CONNECT);
    expect(status).toBe(200);
    expect(body).toEqual({
      outcome: "updated",
      connector: {
        status: "connected",
        hasToken: true,
        repository: "northwind-synthetic/handbook",
        branch: "main",
        pathPrefix: "docs",
        readers: { kind: "departments", names: ["engineering"] },
        revision: 1,
        lastSync: null,
      },
    });
    expect(fetchSpy.mock.calls.map(([request]) => (request as Request).url)).toEqual([
      "https://api.github.com/repos/northwind-synthetic/handbook",
      "https://api.github.com/repos/northwind-synthetic/handbook/branches/main",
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
    ["no owner", { ...CONNECT, repository: "handbook" }, "Enter the repository as owner/name."],
    ["a dot segment branch", { ...CONNECT, branch: "../main" }, "That branch name isn't valid."],
    ["a dot segment prefix", { ...CONNECT, pathPrefix: "docs/../hr" }, "That path prefix isn't valid."],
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

  it("refuses to seal under a missing or private key, before calling GitHub", async () => {
    for (const key of ["", JSON.stringify({ ...JSON.parse(publicKey), d: "AQAB" })]) {
      const { status, body } = await call(BASE, CONNECT, cookies["member-jordan"], { CONNECTOR_TOKEN_PUBLIC_KEY: key });
      expect([status, body.code]).toEqual([503, "KEY_UNAVAILABLE"]);
    }
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it("refuses a second connect while one is connected", async () => {
    await connected();
    const again = await call(BASE, { ...CONNECT, token: CANARY_2 });
    expect([again.status, again.body.code]).toEqual([409, "CONFLICT"]);
  });
});

describe("edit, replace token and disconnect", () => {
  const EDIT = { repository: "northwind-synthetic/handbook", branch: "release", pathPrefix: "", readers: { kind: "everyone" } };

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
       VALUES ('sync-1', ?, 'key-1', 'queued', 'northwind-synthetic', 'handbook', 'main', 'docs', 'department', 'member-jordan', 9, 1, 1)`,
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

  it("answers 404 for edit, replace and disconnect before any connect", async () => {
    expect((await call(`${BASE}/edit`, { ...EDIT, revision: 1 })).status).toBe(404);
    expect((await call(`${BASE}/token`, { token: CANARY, revision: 1 })).status).toBe(404);
    expect((await call(`${BASE}/disconnect`, {})).status).toBe(404);
  });
});
