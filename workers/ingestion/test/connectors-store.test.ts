import { env } from "cloudflare:workers";
import { beforeAll, beforeEach, describe, expect, it } from "vitest";

import { openToken, sealToken, type SealedToken } from "../../../src/lib/connectors/token-envelope";
import {
  createGithubConnector,
  getConnector,
  readSealedToken,
  replaceConnectorToken,
  revokeConnector,
  updateConnectorTarget,
  type GithubTarget,
} from "../../../src/lib/store/connectors";

// Synthetic canary tokens. The key pair is generated here, never committed.
const CANARY = "github_pat_CANARYbrightwell000000000000000000000000001";
const CANARY_2 = "github_pat_CANARYbrightwell000000000000000000000000002";

const TARGET: GithubTarget = {
  owner: "brightwell-synthetic",
  repo: "handbook",
  branch: "main",
  pathPrefix: "docs/",
  acl: { accessScope: "department", allowedRoles: [], allowedDepartments: ["engineering"] },
};

let publicJwk: JsonWebKey;
let privateJwk: JsonWebKey;

beforeAll(async () => {
  const pair = (await crypto.subtle.generateKey(
    { name: "RSA-OAEP", modulusLength: 3072, publicExponent: new Uint8Array([1, 0, 1]), hash: "SHA-256" },
    true,
    ["wrapKey", "unwrapKey"],
  )) as CryptoKeyPair;
  publicJwk = (await crypto.subtle.exportKey("jwk", pair.publicKey)) as JsonWebKey;
  privateJwk = (await crypto.subtle.exportKey("jwk", pair.privateKey)) as JsonWebKey;
}, 60_000);

beforeEach(async () => {
  await env.CORPUS_DB.batch([
    env.CORPUS_DB.prepare("DELETE FROM connector_syncs"),
    env.CORPUS_DB.prepare("DELETE FROM connectors"),
    env.CORPUS_DB.prepare("DELETE FROM sources WHERE kind = 'github'"),
  ]);
});

function seal(token: string): Promise<SealedToken> {
  return sealToken(token, "conn-gh", publicJwk);
}

async function connect(token = CANARY) {
  return createGithubConnector(env.CORPUS_DB, {
    id: "conn-gh",
    sourceId: "src-gh",
    target: TARGET,
    sealed: await seal(token),
    createdBy: "admin-1",
    now: 1,
  });
}

async function queueSync(id: string, status: "queued" | "running" | "succeeded") {
  if (status === "running") {
    await env.CORPUS_DB.prepare(
      "INSERT INTO corpus_generations (id, state, created_at, updated_at) VALUES ('g-sync', 'draft', 1, 1) ON CONFLICT(id) DO NOTHING",
    ).run();
  }
  await env.CORPUS_DB.prepare(
    `INSERT INTO connector_syncs (id, connector_id, idempotency_key, status, owner, repo, branch, path_prefix,
       access_scope, allowed_roles, allowed_departments, generation_id, requested_by, deadline_at, created_at,
       updated_at, finished_at)
     VALUES (?, 'conn-gh', ?, ?, 'o', 'r', 'main', '', 'public', '[]', '[]', ?, 'admin-1', 100, 1, 1, ?)`,
  )
    .bind(id, `key-${id}`, status, status === "running" ? "g-sync" : null, status === "succeeded" ? 2 : null)
    .run();
}

async function everyStoredValue(): Promise<string> {
  const tables = await env.CORPUS_DB.prepare(
    "SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' AND name NOT LIKE '_cf_%'",
  ).all<{ name: string }>();
  const dumps: string[] = [];
  for (const { name } of tables.results) {
    const rows = await env.CORPUS_DB.prepare(`SELECT * FROM "${name}"`).all();
    dumps.push(JSON.stringify(rows.results));
  }
  return dumps.join("\n");
}

describe("connector store", () => {
  it("stores only the envelope, which Ingestion opens back to the token", async () => {
    const view = await connect();
    expect(view).toMatchObject({ status: "connected", hasToken: true, revision: 1, ...TARGET });
    expect(Object.keys(view).some((key) => key.startsWith("token"))).toBe(false);
    const stored = await readSealedToken(env.CORPUS_DB, "conn-gh");
    expect(stored?.status).toBe("connected");
    expect(await openToken(stored!.sealed!, "conn-gh", privateJwk)).toBe(CANARY);
  });

  it("allows one GitHub connector per deployment", async () => {
    await connect();
    await expect(
      createGithubConnector(env.CORPUS_DB, {
        id: "conn-gh-2",
        sourceId: "src-gh-2",
        target: TARGET,
        sealed: await seal(CANARY_2),
        createdBy: "admin-1",
      }),
    ).rejects.toThrow(/UNIQUE/);
  });

  it("replaces the token only at the revision the caller saw", async () => {
    await connect();
    const first = await replaceConnectorToken(env.CORPUS_DB, {
      id: "conn-gh",
      expectedRevision: 1,
      sealed: await seal(CANARY_2),
      updatedBy: "admin-2",
      now: 2,
    });
    expect(first.outcome).toBe("updated");
    expect(first.current.revision).toBe(2);
    // A replay of the same request at the old revision changes nothing.
    const replay = await replaceConnectorToken(env.CORPUS_DB, {
      id: "conn-gh",
      expectedRevision: 1,
      sealed: await seal(CANARY),
      updatedBy: "admin-2",
      now: 3,
    });
    expect(replay).toEqual({ outcome: "stale", current: first.current });
    const stored = await readSealedToken(env.CORPUS_DB, "conn-gh");
    expect(await openToken(stored!.sealed!, "conn-gh", privateJwk)).toBe(CANARY_2);
  });

  it("edits the target at the seen revision and never while a sync is queued or running", async () => {
    await connect();
    const edited = { ...TARGET, pathPrefix: "handbook/", acl: { accessScope: "public" as const, allowedRoles: [], allowedDepartments: [] } };
    for (const status of ["queued", "running"] as const) {
      await queueSync(`sync-${status}`, status);
      const locked = await updateConnectorTarget(env.CORPUS_DB, {
        id: "conn-gh",
        expectedRevision: 1,
        target: edited,
        updatedBy: "admin-1",
      });
      expect(locked.outcome).toBe("sync_running");
      expect(locked.current).toMatchObject({ revision: 1, pathPrefix: "docs/" });
      await env.CORPUS_DB.prepare("DELETE FROM connector_syncs").run();
    }
    await queueSync("sync-done", "succeeded");
    const updated = await updateConnectorTarget(env.CORPUS_DB, {
      id: "conn-gh",
      expectedRevision: 1,
      target: edited,
      updatedBy: "admin-1",
    });
    expect(updated.outcome).toBe("updated");
    expect(updated.current).toMatchObject({ revision: 2, ...edited });
    const stale = await updateConnectorTarget(env.CORPUS_DB, {
      id: "conn-gh",
      expectedRevision: 1,
      target: TARGET,
      updatedBy: "admin-1",
    });
    expect(stale.outcome).toBe("stale");
    expect(stale.current).toEqual(updated.current);
  });

  it("disconnects by NULLing the whole envelope, idempotently, even mid-sync", async () => {
    await connect();
    await queueSync("sync-running", "running");
    const revoked = await revokeConnector(env.CORPUS_DB, { id: "conn-gh", revokedBy: "admin-1", now: 5 });
    expect(revoked).toMatchObject({ status: "revoked", hasToken: false, revokedAt: 5, revision: 2 });
    expect(await readSealedToken(env.CORPUS_DB, "conn-gh")).toEqual({ status: "revoked", sealed: null });
    const raw = await env.CORPUS_DB.prepare(
      "SELECT token_ciphertext, token_iv, token_wrapped_key, token_key_id FROM connectors WHERE id = 'conn-gh'",
    ).first();
    expect(raw).toEqual({ token_ciphertext: null, token_iv: null, token_wrapped_key: null, token_key_id: null });
    // Again: no change, same revision and time.
    expect(await revokeConnector(env.CORPUS_DB, { id: "conn-gh", revokedBy: "admin-2", now: 9 })).toEqual(revoked);
    // An edit raced by the disconnect is stale; reconnecting is a token write.
    const raced = await updateConnectorTarget(env.CORPUS_DB, {
      id: "conn-gh",
      expectedRevision: 1,
      target: TARGET,
      updatedBy: "admin-2",
    });
    expect(raced).toEqual({ outcome: "stale", current: revoked });
    await env.CORPUS_DB.prepare("UPDATE connector_syncs SET status = 'failed', error_code = 'CONNECTOR_REVOKED', finished_at = 6").run();
    const reconnected = await replaceConnectorToken(env.CORPUS_DB, {
      id: "conn-gh",
      expectedRevision: 2,
      sealed: await seal(CANARY_2),
      updatedBy: "admin-1",
    });
    expect(reconnected.current).toMatchObject({ status: "connected", hasToken: true, revokedAt: null, revision: 3 });
  });

  it("refuses rows that break the envelope rules", async () => {
    await connect();
    const attempts = [
      "UPDATE connectors SET status = 'revoked', revoked_at = 1 WHERE id = 'conn-gh'",
      "UPDATE connectors SET token_iv = NULL WHERE id = 'conn-gh'",
      "UPDATE connectors SET token_ciphertext = NULL, token_iv = NULL, token_wrapped_key = NULL, token_key_id = NULL WHERE id = 'conn-gh'",
      "UPDATE connectors SET revoked_at = 1 WHERE id = 'conn-gh'",
    ];
    for (const sql of attempts) {
      await expect(env.CORPUS_DB.prepare(sql).run()).rejects.toThrow(/CHECK/);
    }
    // needs_token may keep the rejected envelope until it's replaced.
    await env.CORPUS_DB.prepare("UPDATE connectors SET status = 'needs_token' WHERE id = 'conn-gh'").run();
    expect((await getConnector(env.CORPUS_DB, "conn-gh"))?.status).toBe("needs_token");
  });

  it("keeps the canary token out of every stored value through connect, replace and disconnect", async () => {
    await connect(CANARY);
    await replaceConnectorToken(env.CORPUS_DB, {
      id: "conn-gh",
      expectedRevision: 1,
      sealed: await seal(CANARY_2),
      updatedBy: "admin-1",
    });
    const connected = await everyStoredValue();
    expect(connected).toContain("conn-gh");
    for (const token of [CANARY, CANARY_2]) {
      expect(connected).not.toContain(token);
      expect(connected).not.toContain(btoa(token));
    }
    expect(JSON.stringify(await getConnector(env.CORPUS_DB, "conn-gh"))).not.toMatch(/github_pat_/);
    await revokeConnector(env.CORPUS_DB, { id: "conn-gh", revokedBy: "admin-1" });
    expect(await everyStoredValue()).not.toMatch(/github_pat_/);
  });
});
