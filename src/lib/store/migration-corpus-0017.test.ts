import { readFileSync, readdirSync } from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import { describe, expect, it } from "vitest";

// Vite does not resolve the node:sqlite builtin through import; load it at run time.
type SqliteDatabase = { exec(sql: string): void; prepare(sql: string): { all(): unknown[] } };
const { DatabaseSync } = createRequire(import.meta.url)("node:sqlite") as {
  DatabaseSync: new (location: string) => SqliteDatabase;
};

const dir = path.join(process.cwd(), "migrations/corpus");
const corpus = (name: string) => readFileSync(path.join(dir, name), "utf8");
const MIGRATION = "0017_sync_failing_since.sql";

type Sync = [status: "succeeded" | "no_changes" | "failed" | "queued", code?: string];

/** Migrated with one Drive folder per case, or one GitHub connector, each with these syncs, oldest first. */
function failingSince(kind: "drive" | "github", cases: Record<string, { state: string; syncs: Sync[] }>) {
  const db = new DatabaseSync(":memory:");
  db.exec("PRAGMA foreign_keys = ON");
  for (const file of readdirSync(dir).filter((name) => name < MIGRATION).sort()) {
    db.exec(corpus(file));
  }
  for (const [id, { state, syncs }] of Object.entries(cases)) {
    db.exec(`INSERT INTO sources (id, kind, display_name, config_json, created_at) VALUES ('s-${id}', 'http', '${id}', '{}', 1)`);
    db.exec(
      kind === "drive"
        ? `INSERT INTO drive_folders (id, source_id, folder_id, name, access_scope, state, next_sync_at, created_by, updated_by, created_at, updated_at)
           VALUES ('${id}', 's-${id}', 'f-${id}', '${id}', 'public', '${state}', 1, 'a', 'a', 1, 1)`
        : `INSERT INTO connectors (id, kind, source_id, owner, repo, branch, access_scope, status, token_ciphertext, token_iv,
             token_wrapped_key, token_key_id, revoked_at, created_by, updated_by, created_at, updated_at)
           VALUES ('${id}', 'github', 's-${id}', 'o', 'r', 'main', 'public', '${state}', ${state === "revoked" ? "NULL, NULL, NULL, NULL, 1" : "'x', 'y', 'z', 'k', NULL"}, 'a', 'a', 1, 1)`,
    );
    syncs.forEach(([status, code], index) => {
      const at = (index + 1) * 10;
      const end = `${code ? `'${code}'` : "NULL"}, ${status === "queued" ? "NULL" : at + 5}`;
      db.exec(
        kind === "drive"
          ? `INSERT INTO drive_syncs (id, drive_folder_id, idempotency_key, trigger_kind, status, access_scope, requested_by, deadline_at,
               created_at, updated_at, error_code, finished_at)
             VALUES ('${id}-${index}', '${id}', '${id}-${index}', 'schedule', '${status}', 'public', 'a', 99, ${at}, ${at}, ${end})`
          : `INSERT INTO connector_syncs (id, connector_id, idempotency_key, status, owner, repo, branch, path_prefix, access_scope,
               requested_by, deadline_at, created_at, updated_at, error_code, finished_at)
             VALUES ('${id}-${index}', '${id}', '${id}-${index}', '${status}', 'o', 'r', 'main', '', 'public', 'a', 99, ${at}, ${at}, ${end})`,
      );
    });
  }
  db.exec(corpus(MIGRATION));
  const rows = db.prepare(`SELECT id, sync_failing_since AS since FROM ${kind === "drive" ? "drive_folders" : "connectors"}`).all();
  return Object.fromEntries((rows as { id: string; since: number | null }[]).map((row) => [row.id, row.since]));
}

describe("corpus migration 0017", () => {
  it("starts a Drive folder that fails now from its last failure, and leaves every other one alone", () => {
    expect(
      failingSince("drive", {
        failing: { state: "connected", syncs: [["succeeded"], ["failed", "FOLDER_NOT_SHARED"]] },
        retrying: { state: "connected", syncs: [["failed", "FOLDER_NOT_SHARED"], ["queued"]] },
        fixed: { state: "connected", syncs: [["failed", "FOLDER_NOT_SHARED"], ["no_changes"]] },
        draft_failed: { state: "connected", syncs: [["succeeded"], ["failed", "DRAFT_CLOSED"]] },
        behind_a_draft: { state: "connected", syncs: [["succeeded"], ["failed", "DRAFT_BUSY"]] },
        paused: { state: "paused", syncs: [["failed", "FOLDER_NOT_SHARED"]] },
        never_synced: { state: "connected", syncs: [] },
      }),
    ).toEqual({ failing: 25, retrying: 15, draft_failed: 25, fixed: null, behind_a_draft: null, paused: null, never_synced: null });
  });

  it.each([
    ["needs_token", [["succeeded"], ["failed", "TOKEN_REJECTED"]], 25],
    ["connected", [["failed", "TOKEN_REJECTED"], ["succeeded"]], null],
    ["connected", [["failed", "BASE_CHANGED"]], null],
    ["connected", [["failed", "DRAFT_CLOSED"]], 15],
    ["revoked", [["failed", "TOKEN_REJECTED"]], null],
  ] as [string, Sync[], number | null][])("does the same for a GitHub repository that's %s", (state, syncs, since) => {
    expect(failingSince("github", { repo: { state, syncs } })).toEqual({ repo: since });
  });

  it("only adds", () => {
    expect(corpus(MIGRATION)).not.toMatch(/\b(DROP|DELETE|RENAME)\b|INSERT\s+OR\s+REPLACE/i);
  });
});
