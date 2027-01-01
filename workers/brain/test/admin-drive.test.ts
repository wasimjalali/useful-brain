import { createExecutionContext, waitOnExecutionContext } from "cloudflare:test";
import { env } from "cloudflare:workers";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import worker from "../src";
import { handleAdminDriveRoute, runDriveMaintenance, type DriveEnv } from "../src/routes/admin-drive";
import type { DriveFolderCheck, OuterFoldersAnswer, SharedFoldersAnswer } from "../../../src/lib/connectors/drive-access";
import { DRIVE_COPY, type DriveFolderStatus } from "../../../src/lib/contracts/drive-connector";
import { rereadChecksPerDay } from "../../../src/lib/ingest/draft-checks";
import { PDF_READER } from "../../../src/lib/ingest/pdf-reader";
import { DRIVE_LEDGER, failSync, finishSync as finishStoredSync, syncBatchId } from "../../../src/lib/store/connector-syncs";
import { getGeneration } from "../../../src/lib/store/corpus-d1";
import { ensureOpenDraft, failDraft, getOpenDraft } from "../../../src/lib/store/drafts";
import { DRIVE_CHECK_EVERY_MS, DRIVE_DRAFT_WAITS_MS, failDriveSync, tidyDriveSyncs, WAITING_DRIVE_SYNCS } from "../../../src/lib/store/drive-folders";
import { seedPersonas, seedPrincipals, seedSessionUser, type PersonaId } from "./seed";

const IncomingRequest = Request<unknown, IncomingRequestCfProperties>;
const BASE = "/admin/connectors/drive";
const ADDRESS = "drive-sync@brightwell-synthetic.iam.gserviceaccount.com";
const FOLDER = "1BrightwellHandbookRoot";
const CONNECT = {
  link: `https://drive.google.com/drive/folders/${FOLDER}?usp=sharing`,
  readers: { kind: "departments", names: ["engineering"] },
};

let cookies: Record<PersonaId, string>;
let check: DriveFolderCheck;
let checked: string[];
let shared: SharedFoldersAnswer;
let outer: OuterFoldersAnswer;
let asked: string[][];
let sent: { jobId: string; idempotencyKey: string }[];
let failQueue: boolean;
let logs: string[];

function driveEnv(overrides: Record<string, unknown> = {}) {
  return {
    ...env,
    IDENTITY_MODE: "session",
    LOOPBACK_RUNTIME: "false",
    LOOPBACK_SUBJECT: "",
    INGEST_QUEUE: {
      async send(message: { jobId: string; idempotencyKey: string }) {
        if (failQueue) throw new Error("queue down");
        sent.push(message);
      },
    },
    DRIVE_ACCESS: {
      shareAddress: async () => ADDRESS,
      checkFolder: async (folderId: string) => {
        checked.push(folderId);
        return check;
      },
      sharedFolders: async () => shared,
      outerFolders: async (...folders: string[][]) => {
        asked.push(...folders);
        return outer;
      },
    },
    ...overrides,
  };
}

async function call(path: string, body?: unknown, overrides: Record<string, unknown> = {}, cookie = cookies["member-jordan"], method = "POST") {
  const ctx = createExecutionContext();
  const response = await worker.fetch(
    new IncomingRequest(`https://brain.internal${path}`, {
      method: body === undefined ? "GET" : method,
      headers: { "content-type": "application/json", cookie },
      body: body === undefined ? undefined : JSON.stringify(body),
    }),
    driveEnv(overrides) as unknown as typeof env,
    ctx,
  );
  await waitOnExecutionContext(ctx);
  return { status: response.status, body: (await response.json()) as Record<string, any> };
}

const rows = <T = Record<string, any>>(sql: string) => env.CORPUS_DB.prepare(sql).all<T>().then((result) => result.results);
const syncs = () => rows("SELECT * FROM drive_syncs ORDER BY created_at, rowid");
const audit = () => rows("SELECT * FROM admin_audit WHERE target_type = 'drive_folder' ORDER BY created_at, rowid");
const maintain = (now?: number) => runDriveMaintenance(driveEnv() as unknown as DriveEnv, now);
const refusal = ({ status, body }: Awaited<ReturnType<typeof call>>) => [status, body.code, body.message];

async function status(): Promise<DriveFolderStatus> {
  return (await call(BASE)).body.folders[0];
}

async function connect(): Promise<DriveFolderStatus> {
  const result = await call(BASE, CONNECT);
  expect(result.status).toBe(200);
  return result.body.folder;
}

/** Ends the running sync as the workflow would when nothing changed. */
const finishSync = () => env.CORPUS_DB.prepare("UPDATE drive_syncs SET status = 'no_changes', finished_at = 5").run();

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
});

beforeEach(async () => {
  await env.CORPUS_DB.batch(
    [
      "DELETE FROM drive_file_issues",
      "DELETE FROM drive_syncs",
      "DELETE FROM drive_folders",
      "DELETE FROM admin_audit",
      "DELETE FROM sources WHERE kind = 'http'",
    ].map((sql) => env.CORPUS_DB.prepare(sql)),
  );
  check = { ok: true, name: "Brightwell handbook" };
  checked = [];
  shared = { ok: true, folders: [], more: false };
  outer = { ok: true, outer: {} };
  asked = [];
  sent = [];
  failQueue = false;
  logs = [];
  for (const method of ["log", "info", "warn", "error"] as const) {
    vi.spyOn(console, method).mockImplementation((...args: unknown[]) => {
      logs.push(args.map(String).join(" "));
    });
  }
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe("connect", () => {
  it("shows the address to share with, then connects the folder and starts its first sync", async () => {
    expect((await call(BASE)).body).toEqual({ shareAddress: ADDRESS, folders: [] });
    const folder = await connect();
    expect(folder).toMatchObject({
      name: "Brightwell handbook",
      url: `https://drive.google.com/drive/folders/${FOLDER}`,
      state: "connected",
      readers: { kind: "departments", names: ["engineering"] },
      autoPublish: { on: false, by: null, stopped: false, held: false },
      documents: 0,
      waiting: false,
      unsynced: false,
      nextCheckAt: null,
      lastSync: { status: "queued", error: null },
      lastChange: null,
      issues: [],
    });
    expect(checked).toEqual([FOLDER]);
    const [sync, ...others] = await syncs();
    expect(others).toEqual([]);
    expect(sync).toMatchObject({ trigger_kind: "manual", status: "queued", requested_by: "member-jordan", access_scope: "department" });
    expect(sent).toEqual([{ jobId: sync!.id, idempotencyKey: sync!.id }]);
    const [change] = await audit();
    expect(change).toMatchObject({ action: "drive.connect", target_id: folder.id, admin_principal_id: "member-jordan" });
    expect(JSON.parse(change!.after_json)).toMatchObject({ folder: "Brightwell handbook", readers: { allowedDepartments: ["engineering"] } });
  });

  it.each([
    ["text that isn't a link", { ...CONNECT, link: "handbook" }, DRIVE_COPY.link],
    ["another site's link", { ...CONNECT, link: `https://example.com/drive/folders/${FOLDER}` }, DRIVE_COPY.link],
    ["a link to a file", { ...CONNECT, link: `https://docs.google.com/document/d/${FOLDER}/edit` }, DRIVE_COPY.notAFolder],
    ["no readers", { ...CONNECT, readers: undefined }, DRIVE_COPY.readers],
    ["admin as a reader", { ...CONNECT, readers: { kind: "roles", names: ["admin"] } }, DRIVE_COPY.readers],
  ])("refuses %s before asking Google", async (_name, input, message) => {
    expect(refusal(await call(BASE, input))).toEqual([400, "VALIDATION_FAILED", message]);
    expect(checked).toEqual([]);
  });

  it.each([
    ["NOT_SHARED", 400, "FOLDER_NOT_SHARED", DRIVE_COPY.notShared],
    ["TRASHED", 400, "FOLDER_TRASHED", DRIVE_COPY.trashed],
    ["NOT_A_FOLDER", 400, "VALIDATION_FAILED", DRIVE_COPY.notAFolder],
    ["RATE_LIMITED", 429, "RATE_LIMITED", DRIVE_COPY.rateLimited],
    ["KEY_UNAVAILABLE", 503, "KEY_UNAVAILABLE", DRIVE_COPY.notSetUp],
    ["UNAVAILABLE", 503, "DRIVE_UNAVAILABLE", DRIVE_COPY.unavailable],
  ] as const)("a folder that answers %s stores nothing", async (code, httpStatus, publicCode, message) => {
    check = { ok: false, code };
    expect(refusal(await call(BASE, CONNECT))).toEqual([httpStatus, publicCode, message]);
    expect(await rows("SELECT id FROM drive_folders")).toEqual([]);
    expect(await audit()).toEqual([]);
    expect(sent).toEqual([]);
  });

  it("says Drive isn't set up when Ingestion can't be reached", async () => {
    expect((await call(BASE, undefined, { DRIVE_ACCESS: undefined })).body.shareAddress).toBeNull();
    expect(refusal(await call(BASE, CONNECT, { DRIVE_ACCESS: undefined }))).toEqual([503, "KEY_UNAVAILABLE", DRIVE_COPY.notSetUp]);
  });

  it("refuses a folder that's connected, and takes a disconnected one back under its old id", async () => {
    const folder = await connect();
    expect(refusal(await call(BASE, CONNECT))).toEqual([409, "CONFLICT", DRIVE_COPY.alreadyConnected]);
    await call(`${BASE}/${folder.id}/disconnect`, {});
    // Its first sync is still stopping, with the readers it started with.
    expect(refusal(await call(BASE, { ...CONNECT, readers: { kind: "everyone" } }))).toEqual([409, "CONFLICT", DRIVE_COPY.stopping]);
    expect((await status()).state).toBe("disconnected");
    await finishSync();
    const again = await call(BASE, { ...CONNECT, readers: { kind: "everyone" } });
    expect(again.body.folder).toMatchObject({ id: folder.id, state: "connected", readers: { kind: "everyone" } });
  });

  it("has the other folders checked next, since one may hold this folder's files under its own readers", async () => {
    const outer = await connect();
    await finishSync();
    expect((await status()).nextCheckAt).toBeGreaterThan(Date.now() + 1_000);
    await call(BASE, { ...CONNECT, link: "https://drive.google.com/drive/folders/1PayrollSubfolder" });
    const [first] = await rows<{ next_sync_at: number }>(`SELECT next_sync_at FROM drive_folders WHERE id = '${outer.id}'`);
    expect(first!.next_sync_at).toBeLessThanOrEqual(Date.now());
  });

  it("refuses the 21st folder", async () => {
    await env.CORPUS_DB.batch(
      Array.from({ length: 20 }, (_, n) => [
        env.CORPUS_DB.prepare("INSERT INTO sources (id, kind, display_name, config_json, created_at) VALUES (?, 'http', 'f', '{}', 1)").bind(`source-df-${n}`),
        env.CORPUS_DB.prepare(
          `INSERT INTO drive_folders (id, source_id, folder_id, name, access_scope, allowed_roles, allowed_departments,
             state, next_sync_at, created_by, updated_by, created_at, updated_at)
           VALUES (?, ?, ?, 'f', 'public', '[]', '[]', 'paused', 1, 'a', 'a', 1, 1)`,
        ).bind(`df-${n}`, `source-df-${n}`, `1SyntheticFolder${n}`),
      ]).flat(),
    );
    expect(refusal(await call(BASE, CONNECT))).toEqual([409, "CONFLICT", DRIVE_COPY.tooManyFolders]);
  });
});

describe("finding a folder to connect", () => {
  it("lists the shared folders that aren't connected, and a disconnected one again", async () => {
    const folder = await connect();
    shared = {
      ok: true,
      folders: [
        { id: FOLDER, name: "Brightwell handbook", sharedBy: null },
        { id: "1PayrollFolder", name: "Payroll", sharedBy: "Jordan Ellis" },
      ],
      more: true,
    };
    const payroll = { name: "Payroll", url: "https://drive.google.com/drive/folders/1PayrollFolder", sharedBy: "Jordan Ellis" };
    const first = await call(`${BASE}/shared`);
    expect([first.status, first.body]).toEqual([200, { folders: [payroll], more: true }]);
    await call(`${BASE}/${folder.id}/disconnect`, {});
    expect((await call(`${BASE}/shared`)).body.folders.map((item: { name: string }) => item.name)).toEqual(["Brightwell handbook", "Payroll"]);
  });

  it("names a pasted link's folder and stores nothing", async () => {
    const found = await call(`${BASE}/check`, { link: CONNECT.link });
    expect([found.status, found.body]).toEqual([
      200,
      { folder: { name: "Brightwell handbook", url: `https://drive.google.com/drive/folders/${FOLDER}`, sharedBy: null } },
    ]);
    expect(refusal(await call(`${BASE}/check`, { link: "handbook" }))).toEqual([400, "VALIDATION_FAILED", DRIVE_COPY.link]);
    check = { ok: false, code: "NOT_SHARED" };
    expect(refusal(await call(`${BASE}/check`, { link: CONNECT.link }))).toEqual([400, "FOLDER_NOT_SHARED", DRIVE_COPY.notShared]);
    expect(await rows("SELECT id FROM drive_folders")).toEqual([]);
    expect(await audit()).toEqual([]);
    check = { ok: true, name: "Brightwell handbook" };
    await connect();
    expect(refusal(await call(`${BASE}/check`, { link: CONNECT.link }))).toEqual([409, "CONFLICT", DRIVE_COPY.alreadyConnected]);
  });

  it("answers with fixed copy when Google refuses, and isn't there in the demo", async () => {
    shared = { ok: false, code: "RATE_LIMITED" };
    expect(refusal(await call(`${BASE}/shared`))).toEqual([429, "RATE_LIMITED", DRIVE_COPY.rateLimited]);
    expect(refusal(await call(`${BASE}/shared`, undefined, { DRIVE_ACCESS: undefined }))).toEqual([503, "KEY_UNAVAILABLE", DRIVE_COPY.notSetUp]);
    const route = (path: string, method: string) =>
      handleAdminDriveRoute({
        request: new Request(`https://brain.internal${path}`, { method }),
        path,
        env: driveEnv() as unknown as DriveEnv,
        demo: true,
        principal: {} as never,
        requestId: "r",
        started: 0,
      });
    expect([await route(`${BASE}/shared`, "GET"), await route(`${BASE}/nested`, "GET"), await route(`${BASE}/check`, "POST")]).toEqual([null, null, null]);
  });

  it("names the connected folder around a disconnected one, and asks Google only when there can be one", async () => {
    const inner = await connect();
    await finishSync();
    expect((await call(`${BASE}/nested`)).body).toEqual({ inside: {} });
    await call(`${BASE}/${inner.id}/disconnect`, {});
    expect((await call(`${BASE}/nested`)).body).toEqual({ inside: {} });
    expect(asked).toEqual([]);
    check = { ok: true, name: "Everything" };
    await call(BASE, { ...CONNECT, link: "https://drive.google.com/drive/folders/1EverythingFolder" });
    outer = { ok: true, outer: { [FOLDER]: "1EverythingFolder" } };
    expect((await call(`${BASE}/nested`)).body).toEqual({ inside: { [inner.id]: "Everything" } });
    expect(asked).toEqual([[FOLDER], ["1EverythingFolder"]]);
  });
});

describe("the last draft", () => {
  /** A sync that put a changed file into a draft, as the workflow leaves it. */
  async function draftFrom(folder: DriveFolderStatus) {
    const { draft } = await ensureOpenDraft(env.CORPUS_DB as never, { kind: "upload", createdBy: "member-jordan" });
    await env.CORPUS_DB.prepare(
      `UPDATE drive_syncs SET status = 'succeeded', generation_id = ?, finished_at = 5, changes_json = '[{"kind":"added","name":"Leave policy"}]'
       WHERE drive_folder_id = ?`,
    ).bind(draft.generationId, folder.id).run();
    return draft.generationId;
  }

  it("tells one whose checks failed, still open in Sources, from one that failed and closed", async () => {
    const generationId = await draftFrom(await connect());
    try {
      await env.CORPUS_DB.prepare(`INSERT INTO draft_checks (generation_id, status, error_code, started_at) VALUES (?, 'failed', 'ACL_LEAK', 1)`)
        .bind(generationId)
        .run();
      expect((await status()).lastChange).toMatchObject({ outcome: "blocked" });
    } finally {
      await failDraft(env.CORPUS_DB as never, generationId, "TIMED_OUT");
    }
    expect((await status()).lastChange).toMatchObject({ outcome: "failed", changes: [{ kind: "added", name: "Leave policy" }] });
  });
});

describe("a Drive sync's draft nobody looks at", () => {
  const WAITED = Date.now() - DRIVE_DRAFT_WAITS_MS - 1_000;

  /** The first folder's sync left a checked draft a day ago, and a second folder is due. */
  async function draftOf(status: "passed" | "failed", { behind = true, finishedAt = WAITED } = {}) {
    const folder = await connect();
    const { draft } = await ensureOpenDraft(env.CORPUS_DB as never, { kind: "upload", createdBy: "member-jordan" });
    const [sync] = await syncs();
    await env.CORPUS_DB.batch([
      env.CORPUS_DB.prepare(`UPDATE drive_syncs SET status = 'running', generation_id = ?`).bind(draft.generationId),
      env.CORPUS_DB.prepare(
        `INSERT INTO upload_batches (id, generation_id, created_by, access_scope, idempotency_key, job_enqueued_at, created_at) VALUES (?1, ?2, 'member-jordan', 'public', ?1, 1, 1)`,
      ).bind(syncBatchId(sync!.id), draft.generationId),
      env.CORPUS_DB.prepare(`UPDATE drive_syncs SET status = 'succeeded', finished_at = 5`),
      env.CORPUS_DB.prepare(`UPDATE corpus_generations SET state = ? WHERE id = ?`).bind(status === "passed" ? "ready" : "reconciling", draft.generationId),
      env.CORPUS_DB.prepare(`INSERT INTO draft_checks (generation_id, status, error_code, started_at, finished_at) VALUES (?, ?, ?, 1, ?)`).bind(
        draft.generationId,
        status,
        status === "failed" ? "ACL_PARITY" : null,
        finishedAt,
      ),
    ]);
    if (behind) {
      await call(BASE, { ...CONNECT, link: "https://drive.google.com/drive/folders/1BrightwellPoliciesRoot" });
    }
    return { folderId: folder.id, generationId: draft.generationId };
  }
  const isOpen = async () => (await getOpenDraft(env.CORPUS_DB as never)) !== null;

  afterEach(async () => {
    const open = await getOpenDraft(env.CORPUS_DB as never);
    if (open) await failDraft(env.CORPUS_DB as never, open.generationId, "DISCARDED");
    await env.CORPUS_DB.batch(["upload_files", "upload_batches", "draft_actions", "draft_checks"].map((table) => env.CORPUS_DB.prepare(`DELETE FROM ${table}`)));
  });

  it.each(["passed", "failed"] as const)("gives way after a day once its checks %s, to the folder that waits behind it", async (status) => {
    const { folderId, generationId } = await draftOf(status);
    const now = Date.now();
    await maintain(now);
    expect(await getGeneration(env.CORPUS_DB as never, generationId)).toMatchObject({ state: "failed" });
    // The one that waited syncs now, and the draft's own folder an hour later.
    const queued = (await syncs()).filter((row) => row.status === "queued");
    expect(queued).toHaveLength(1);
    expect(queued[0]!.drive_folder_id).not.toBe(folderId);
    await env.CORPUS_DB.prepare("UPDATE drive_syncs SET status = 'no_changes', finished_at = 5 WHERE status = 'queued'").run();
    await maintain(now + DRIVE_CHECK_EVERY_MS);
    expect((await syncs()).filter((row) => row.status === "queued").map((row) => row.drive_folder_id)).toContain(folderId);
  });

  it("gives way when its checks failed and no other folder waits, but not when it's ready", async () => {
    await draftOf("passed", { behind: false });
    await maintain();
    expect(await isOpen()).toBe(true);
    await env.CORPUS_DB.prepare(`UPDATE draft_checks SET status = 'failed', error_code = 'ACL_PARITY'`).run();
    await maintain();
    expect(await isOpen()).toBe(false);
  });

  it.each([
    ["it hasn't waited a day", async () => env.CORPUS_DB.prepare(`UPDATE draft_checks SET finished_at = ?`).bind(Date.now() - 1_000).run()],
    [
      "an admin added a file",
      async (generationId: string) =>
        env.CORPUS_DB.prepare(
          `INSERT INTO upload_batches (id, generation_id, created_by, access_scope, idempotency_key, job_enqueued_at, created_at) VALUES ('ub-mine', ?, 'member-jordan', 'public', 'k-mine', 1, 1)`,
        ).bind(generationId).run(),
    ],
    [
      "an admin deleted a document in it",
      async (generationId: string) =>
        env.CORPUS_DB.prepare(
          `INSERT INTO draft_actions (id, generation_id, kind, document_id, status, requested_by, created_at, finished_at) VALUES ('da-mine', ?, 'remove', 'doc-1', 'done', 'member-jordan', 1, 2)`,
        ).bind(generationId).run(),
    ],
    ["its folder was disconnected", async () => env.CORPUS_DB.prepare(`UPDATE drive_folders SET state = 'disconnected' WHERE folder_id = ?`).bind(FOLDER).run()],
    ["its folder is paused", async () => env.CORPUS_DB.prepare(`UPDATE drive_folders SET state = 'paused' WHERE folder_id = ?`).bind(FOLDER).run()],
    ["it isn't a Drive sync's", async () => env.CORPUS_DB.prepare(`UPDATE drive_syncs SET generation_id = NULL WHERE status = 'succeeded'`).run()],
  ] as const)("stays when %s", async (_what, change) => {
    const { generationId } = await draftOf("failed");
    await change(generationId);
    await maintain();
    expect(await isOpen()).toBe(true);
    expect((await syncs()).filter((row) => row.status === "queued")).toEqual([]);
  });
});

describe("a week in which nobody publishes", () => {
  const HOUR = 60 * 60 * 1000;
  const DAY = 24 * HOUR;
  // Behind us, so the personas' sessions hold for all of it.
  const START = Date.now() - 8 * DAY;
  type Change = "added" | "removed";

  beforeEach(async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(START);
    await env.CORPUS_DB.batch(["draft_checks", "upload_batches", "draft_actions"].map((table) => env.CORPUS_DB.prepare(`DELETE FROM ${table}`)));
  });
  afterEach(async () => {
    const open = await getOpenDraft(env.CORPUS_DB as never);
    if (open) await failDraft(env.CORPUS_DB as never, open.generationId, "DISCARDED");
    vi.useRealTimers();
  });

  const ids = ["1BrightwellPolicies", "1BrightwellRunbooks", "1BrightwellPlaybooks"];
  async function connectFolders(count: number): Promise<string[]> {
    const folders: string[] = [];
    for (const id of ids.slice(0, count)) {
      const { status: code, body } = await call(BASE, { ...CONNECT, link: `https://drive.google.com/drive/folders/${id}` });
      expect(code).toBe(200);
      folders.push(body.folder.id);
    }
    return folders;
  }

  /** What Ingestion does with each queued sync: a checked draft for a folder with changes, unless another draft is open. */
  async function ingest(changes: Map<string, Change>, passed: boolean) {
    const now = Date.now();
    for (const sync of (await syncs()).filter((row) => row.status === "queued")) {
      const change = changes.get(sync.drive_folder_id);
      if (!change) {
        await finishStoredSync(env.CORPUS_DB as never, sync.id, "no_changes", now, DRIVE_LEDGER);
        await tidyDriveSyncs(env.CORPUS_DB as never, { id: sync.id, folderId: sync.drive_folder_id });
      } else if (await getOpenDraft(env.CORPUS_DB as never)) {
        await failDriveSync(env.CORPUS_DB as never, { id: sync.id, folderId: sync.drive_folder_id }, "DRAFT_BUSY", null, now);
      } else {
        const { draft } = await ensureOpenDraft(env.CORPUS_DB as never, { kind: "upload", createdBy: "member-jordan" });
        const { generationId } = draft;
        await env.CORPUS_DB.batch([
          env.CORPUS_DB.prepare(`UPDATE drive_syncs SET status = 'running', generation_id = ?, changes_json = ? WHERE id = ?`).bind(
            generationId, JSON.stringify([{ kind: change, name: "Leave.pdf", documentId: "doc-leave" }]), sync.id,
          ),
          env.CORPUS_DB.prepare(`UPDATE corpus_generations SET state = ?, updated_at = ? WHERE id = ?`).bind(passed ? "ready" : "reconciling", now, generationId),
          env.CORPUS_DB.prepare(`INSERT INTO draft_checks (generation_id, status, error_code, started_at, finished_at) VALUES (?, ?, ?, ?, ?)`).bind(
            generationId, passed ? "passed" : "failed", passed ? null : "RECONCILIATION_FAILED", now, now,
          ),
        ]);
        await finishStoredSync(env.CORPUS_DB as never, sync.id, "succeeded", now, DRIVE_LEDGER);
      }
    }
  }

  const alerts = async () => {
    const response = await worker.fetch(
      new Request("https://brain.internal/health/deep", { headers: { authorization: "Bearer t" } }),
      driveEnv({ HEALTH_CHECK_TOKEN: "t" }) as never,
    );
    return ((await response.json()) as { codes: string[] }).codes;
  };

  /** Maintenance every hour: how many drafts each folder made, and in which hours the owner was told. */
  async function week(changes: Map<string, Change>, { passed = true, hours = 7 * 24 } = {}) {
    const told: number[] = [];
    for (let hour = 0; hour <= hours; hour += 1) {
      vi.setSystemTime(START + hour * HOUR);
      await maintain(Date.now());
      await ingest(changes, passed);
      if ((await alerts()).includes("DRAFT_WAITING")) told.push(hour);
    }
    const drafts = (await syncs()).filter((row) => row.generation_id !== null).map((row) => row.drive_folder_id as string);
    return { told, drafts };
  }
  const from = (hour: number) => Array.from({ length: 7 * 24 + 1 - hour }, (_, index) => hour + index);

  // Runs the hourly maintenance 169 times, a whole week: 4,740 ms on a slow CI runner.
  it.each([
    [1, 1],
    [2, 3],
    [3, 3],
  ])("with %i folders tells the owner from the second day on, and makes few drafts of the same changes", { timeout: 20_000 }, async (count, drafts) => {
    const [changed] = await connectFolders(count);
    const result = await week(new Map([[changed!, "added"]]));
    expect(result.told).toEqual(from(49));
    expect(result.drafts).toHaveLength(drafts);
    // Overview counts from the same moment: the first draft's, not the one that's open now.
    const { folders } = (await call(BASE)).body as { folders: { id: string; unpublishedSince: number | null }[] };
    expect(folders.find((folder) => folder.id === changed)!.unpublishedSince).toBe(START);
    expect(folders.filter((folder) => folder.unpublishedSince !== null)).toHaveLength(1);
  });

  it("gives every folder with changes its turn", async () => {
    const folders = await connectFolders(3);
    const { told, drafts } = await week(new Map(folders.map((id) => [id, "added"])));
    expect(told).toEqual(from(49));
    expect(new Set(drafts)).toEqual(new Set(folders));
    expect(drafts.length).toBeLessThanOrEqual(6);
  });

  it("tells the owner after a day when documents are to be taken away", async () => {
    const [changed] = await connectFolders(2);
    expect((await week(new Map([[changed!, "removed"]]))).told).toEqual(from(25));
  });

  it("keeps telling the owner while the checks fail, through each new draft", async () => {
    const [changed] = await connectFolders(1);
    const { told, drafts } = await week(new Map([[changed!, "added"]]), { passed: false });
    expect(told.filter((hour) => hour > 48)).toEqual(from(49));
    expect(drafts).toHaveLength(3);
  });

  it("starts over once it's published, found unchanged or connected again", async () => {
    const [changed] = await connectFolders(2);
    const waits = async () => (await alerts()).includes("DRAFT_WAITING");
    const changes = new Map<string, Change>([[changed!, "added"]]);
    await week(changes, { hours: 50 });
    expect(await waits()).toBe(true);
    await env.CORPUS_DB.prepare(
      `UPDATE corpus_generations SET promoted_at = ? WHERE id = (SELECT generation_id FROM drafts WHERE closed_at IS NULL)`,
    ).bind(Date.now()).run();
    // Published, so its draft is no longer open.
    const open = await getOpenDraft(env.CORPUS_DB as never);
    await env.CORPUS_DB.prepare(`UPDATE drafts SET closed_at = ? WHERE generation_id = ?`).bind(Date.now(), open!.generationId).run();
    expect(await waits()).toBe(false);

    await env.CORPUS_DB.prepare(`UPDATE corpus_generations SET promoted_at = NULL`).run();
    expect(await waits()).toBe(true);
    await env.CORPUS_DB.prepare(
      `INSERT INTO drive_syncs (id, drive_folder_id, idempotency_key, trigger_kind, status, access_scope, requested_by, deadline_at, created_at, updated_at, finished_at)
       VALUES ('ds-same', ?, 'k-same', 'schedule', 'no_changes', 'public', 'member-jordan', 1, ?2, ?2, ?2)`,
    ).bind(changed, Date.now()).run();
    expect(await waits()).toBe(false);

    await env.CORPUS_DB.prepare(`DELETE FROM drive_syncs WHERE id = 'ds-same'`).run();
    expect((await call(`${BASE}/${changed}/disconnect`, {})).status).toBe(200);
    expect(await waits()).toBe(false);
    vi.setSystemTime(Date.now() + 1000);
    expect((await call(BASE, { ...CONNECT, link: `https://drive.google.com/drive/folders/${ids[0]}` })).status).toBe(200);
    expect(await waits()).toBe(false);
  });

  it("counts new readers as taking away, once the folder has something live", async () => {
    const [changed] = await connectFolders(1);
    const changes = new Map<string, Change>([[changed!, "added"]]);
    await week(changes, { hours: 1 });
    const { generationId } = (await getOpenDraft(env.CORPUS_DB as never))!;
    await env.CORPUS_DB.batch([
      env.CORPUS_DB.prepare(`UPDATE corpus_generations SET promoted_at = ? WHERE id = ?`).bind(Date.now(), generationId),
      env.CORPUS_DB.prepare(`UPDATE drafts SET closed_at = ? WHERE generation_id = ?`).bind(Date.now(), generationId),
      env.CORPUS_DB.prepare(`UPDATE drive_folders SET allowed_departments = '["finance"]'`),
    ]);
    const at = Date.now();
    for (const hour of [1, 24, 26, 27]) {
      vi.setSystemTime(at + hour * HOUR);
      await maintain(Date.now());
      await ingest(changes, true);
      expect((await alerts()).includes("DRAFT_WAITING")).toBe(hour > 25);
    }
  });
});

describe("a change that was undone in Drive before anyone published it", () => {
  it("stays settled through failed checks", async () => {
    const { id } = await connect();
    const OLD = Date.now() - 5 * 24 * 60 * 60 * 1000;
    const { draft } = await ensureOpenDraft(env.CORPUS_DB as never, { kind: "upload", createdBy: "member-jordan" });
    await failDraft(env.CORPUS_DB as never, draft.generationId, "DISCARDED");
    const insert = (sync: string, status: string, code: string | null, created: number, generation: string | null) =>
      env.CORPUS_DB.prepare(
        `INSERT INTO drive_syncs (id, drive_folder_id, idempotency_key, trigger_kind, status, access_scope, requested_by, deadline_at,
           created_at, updated_at, error_code, finished_at, generation_id)
         VALUES (?1, ?2, ?1, 'schedule', ?3, 'public', 'a', 1, ?4, ?4, ?5, ?4, ?6)`,
      ).bind(sync, id, status, created, code, generation).run();
    const waiting = async () => (await rows(`SELECT finished_at FROM (${WAITING_DRIVE_SYNCS})`)).length;
    await env.CORPUS_DB.prepare("DELETE FROM drive_syncs").run();
    await env.CORPUS_DB.prepare("DELETE FROM admin_audit WHERE action = 'drive.connect'").run();
    await insert("found", "succeeded", null, OLD, draft.generationId);
    expect(await waiting()).toBe(1);
    for (const [sync, state, code] of [["undone-1", "no_changes", null], ["undone-2", "no_changes", null], ["down-1", "failed", "DRIVE_UNAVAILABLE"], ["down-2", "failed", "DRIVE_UNAVAILABLE"]] as const) {
      await insert(sync, state, code, OLD + 1000 * Number(sync.slice(-1)) + (state === "failed" ? 10_000 : 0), null);
      await tidyDriveSyncs(env.CORPUS_DB as never, { id: sync, folderId: id });
      expect(await waiting()).toBe(0);
    }
    expect((await syncs()).map((row) => row.id).sort()).toEqual(["down-2", "found", "undone-2"]);
  });
});

describe("a folder whose syncs fail", () => {
  const since = async () => (await rows("SELECT sync_failing_since AS at FROM drive_folders"))[0]!.at;
  let due = 0;
  const next = async (end: (id: string) => Promise<unknown>) => {
    // Due again, at another time than before: one time makes one sync.
    await env.CORPUS_DB.prepare("UPDATE drive_folders SET next_sync_at = ?").bind((due += 1)).run();
    await maintain();
    const queued = (await syncs()).find((row) => row.status === "queued")!;
    await end(queued.id);
  };
  const fail = (code: string, at: number) => (id: string) => failSync(env.CORPUS_DB as never, id, code, { now: at }, DRIVE_LEDGER);

  it("remembers when that started, until one works again", async () => {
    await connect();
    await finishSync();
    await next(fail("DRAFT_BUSY", 10));
    expect(await since()).toBeNull();
    await next(fail("FOLDER_NOT_SHARED", 20));
    await next(fail("DRIVE_UNAVAILABLE", 30));
    await next(fail("DRAFT_BUSY", 40));
    expect(await since()).toBe(20);
    expect((await status()).failingSince).toBe(20);
    await next((id) => finishStoredSync(env.CORPUS_DB as never, id, "no_changes", 50, DRIVE_LEDGER));
    expect(await since()).toBeNull();
  });

  it("counts a failure once: saying it again after the folder was fixed changes nothing", async () => {
    await connect();
    await finishSync();
    let failed = "";
    await next((id) => ((failed = id), fail("FOLDER_NOT_SHARED", 20)(id)));
    await env.CORPUS_DB.prepare("UPDATE drive_folders SET sync_failing_since = NULL").run();
    await fail("FOLDER_NOT_SHARED", 30)(failed);
    expect(await since()).toBeNull();
  });

  it("forgets it on resume and on disconnect", async () => {
    const { id } = await connect();
    await finishSync();
    for (const [first, second] of [["pause", "resume"], ["disconnect", null]] as const) {
      await env.CORPUS_DB.prepare("UPDATE drive_folders SET sync_failing_since = 5").run();
      if (first === "pause") {
        // Paused on purpose: it isn't failing meanwhile.
        expect((await call(`${BASE}/${id}/pause`, {})).body.folder.failingSince).toBeNull();
        expect(await since()).toBe(5);
      }
      for (const action of [first, second]) if (action) expect((await call(`${BASE}/${id}/${action}`, {})).status).toBe(200);
      expect(await since()).toBeNull();
    }
  });
});

describe("a draft made before its folder's readers changed", () => {
  it("is outdated until the readers are the ones it was made with", async () => {
    const { id } = await connect();
    const { draft } = await ensureOpenDraft(env.CORPUS_DB as never, { kind: "upload", createdBy: "member-jordan" });
    await env.CORPUS_DB.prepare("UPDATE drive_syncs SET status = 'succeeded', generation_id = ?, finished_at = 5").bind(draft.generationId).run();
    const save = async (readers: object) => {
      const { revision } = await status();
      return (await call(`${BASE}/${id}/readers`, { readers, revision })).body.folder.lastChange;
    };
    try {
      expect((await status()).lastChange).toMatchObject({ outcome: "checking", outdated: false });
      expect(await save({ kind: "departments", names: ["finance"] })).toMatchObject({ outdated: true });
      expect(await save(CONNECT.readers)).toMatchObject({ outdated: false });
    } finally {
      await failDraft(env.CORPUS_DB as never, draft.generationId, "DISCARDED");
    }
  });
});

describe("PDFs that wait for tomorrow's check runs", () => {
  const doc = (id: string, source: string, sha: string, reader: number | null) => [
    env.CORPUS_DB.prepare(
      `INSERT INTO documents (id, source_id, path, access_scope, created_at)
       VALUES (?, (SELECT source_id FROM drive_folders WHERE id = ?), ?, 'public', 1)`,
    ).bind(id, source, id),
    env.CORPUS_DB.prepare(
      `INSERT INTO document_catalog (document_id, generation_id, title, access_scope, allowed_departments, chunk_count, file_name, updated_at, metadata)
       VALUES (?, 'g-live', ?, 'department', '["engineering"]', 1, ?, 1, ?)`,
    ).bind(id, id, `${id}.pdf`, JSON.stringify({ source_path: id, source_sha: sha, pdf_reader: reader })),
  ];

  /** Check runs that started `ago` before now, one draft each. */
  async function checkRuns(count: number, ago = 0) {
    for (let run = 0; run < count; run += 1) {
      const { draft } = await ensureOpenDraft(env.CORPUS_DB as never, { kind: "upload", createdBy: "member-jordan" });
      await env.CORPUS_DB.prepare("INSERT INTO draft_checks (generation_id, status, started_at) VALUES (?, 'passed', ?)")
        .bind(draft.generationId, Date.now() - ago)
        .run();
      await failDraft(env.CORPUS_DB as never, draft.generationId, "DISCARDED");
    }
  }

  it("counts what Sync now can't read while the day's runs are used, and nothing once they're back", async () => {
    const { id } = await connect();
    await finishSync();
    await env.CORPUS_DB.prepare("DELETE FROM draft_checks").run();
    try {
      await env.CORPUS_DB.batch([
        env.CORPUS_DB.prepare(
          `INSERT INTO corpus_state (singleton, active_generation_id) VALUES (1, 'g-live')
           ON CONFLICT(singleton) DO UPDATE SET active_generation_id = 'g-live'`,
        ),
        // Read the old way, read today's way, and failed today's way with its older text still live.
        ...doc("older", id, "v1", null),
        ...doc("today", id, "v1", PDF_READER),
        ...doc("failed", id, "v1", null),
        // Replaced by hand in Sources: Sync now fetches it whatever the budget.
        ...doc("replaced", id, "", null),
        env.CORPUS_DB.prepare(
          `INSERT INTO drive_file_issues (drive_folder_id, file_id, version, name, error_code, updated_at)
           VALUES (?, 'failed', 'v1', 'failed.pdf', 'NO_TEXT', 1)`,
        ).bind(id),
        env.CORPUS_DB.prepare(
          `INSERT INTO drive_pdf_reads (drive_folder_id, file_id, version, reader, failed_tries, tried_at, sync_id)
           VALUES (?, 'failed', 'v1', ?, 0, 1, 's')`,
        ).bind(id, PDF_READER),
      ]);
      await checkRuns(rereadChecksPerDay("staging") - 1);
      expect((await status()).rereadsWaiting).toBe(0);
      await checkRuns(1);
      expect((await status()).rereadsWaiting).toBe(2);
      // An open draft may hold their new reading already, and no sync starts until it's closed.
      await whileDraftIsOpen(async () => expect((await status()).rereadsWaiting).toBe(0));
      await env.CORPUS_DB.prepare("UPDATE drive_folders SET state = 'paused'").run();
      expect((await status()).rereadsWaiting).toBe(0);
      await env.CORPUS_DB.prepare("UPDATE drive_folders SET state = 'connected'").run();
      // The same runs, a day earlier.
      await env.CORPUS_DB.prepare("UPDATE draft_checks SET started_at = started_at - 86400000").run();
      expect((await status()).rereadsWaiting).toBe(0);
    } finally {
      await env.CORPUS_DB.batch(
        [
          "UPDATE corpus_state SET active_generation_id = NULL",
          "DELETE FROM draft_checks",
          "DELETE FROM drive_pdf_reads",
          "DELETE FROM document_catalog WHERE generation_id = 'g-live'",
          "DELETE FROM documents WHERE id IN ('older', 'today', 'failed', 'replaced')",
        ].map((sql) => env.CORPUS_DB.prepare(sql)),
      );
    }
  });
});

describe("edits", () => {
  it("changes readers at the revision the admin saw, never during a sync, and has the folder checked at once", async () => {
    const { id } = await connect();
    const edit = { readers: { kind: "everyone" }, revision: (await status()).revision };
    expect(refusal(await call(`${BASE}/${id}/readers`, edit))).toEqual([409, "CONFLICT", DRIVE_COPY.syncRunning]);
    await finishSync();
    const edited = await call(`${BASE}/${id}/readers`, edit);
    expect(edited.body).toMatchObject({ outcome: "updated", folder: { readers: { kind: "everyone" }, revision: edit.revision + 1 } });
    expect(edited.body.folder.nextCheckAt).toBeLessThanOrEqual(Date.now());
    const stale = await call(`${BASE}/${id}/readers`, { ...edit, readers: { kind: "departments", names: ["hr"] } });
    expect(stale.body).toMatchObject({ outcome: "stale", folder: { readers: { kind: "everyone" } } });
    expect(refusal(await call(`${BASE}/${id}/readers`, { readers: { kind: "everyone" } }))).toEqual([400, "VALIDATION_FAILED", DRIVE_COPY.revision]);
    expect((await audit()).map((row) => row.action)).toEqual(["drive.connect", "drive.readers"]);
  });

  it("says the live files keep the old readers until a sync with the new ones is published", async () => {
    const { id, revision } = await connect();
    await finishSync();
    try {
      await env.CORPUS_DB.batch([
        env.CORPUS_DB.prepare(
          `INSERT INTO corpus_state (singleton, active_generation_id) VALUES (1, 'g-live')
           ON CONFLICT(singleton) DO UPDATE SET active_generation_id = 'g-live'`,
        ),
        env.CORPUS_DB.prepare(
          `INSERT INTO documents (id, source_id, path, access_scope, created_at)
           VALUES ('gd-live', (SELECT source_id FROM drive_folders WHERE id = ?), 'live', 'public', 1)`,
        ).bind(id),
        env.CORPUS_DB.prepare(
          `INSERT INTO document_catalog (document_id, generation_id, title, access_scope, allowed_departments, chunk_count, file_name, updated_at)
           VALUES ('gd-live', 'g-live', 'Live', 'department', '["engineering"]', 1, 'live', 1)`,
        ),
      ]);
      expect(await status()).toMatchObject({ documents: 1, unsynced: false });
      const edited = await call(`${BASE}/${id}/readers`, { readers: { kind: "everyone" }, revision });
      expect(edited.body).toMatchObject({ outcome: "updated", folder: { readers: { kind: "everyone" }, unsynced: true } });
      await env.CORPUS_DB.prepare("UPDATE document_catalog SET access_scope = 'public', allowed_departments = '[]' WHERE document_id = 'gd-live'").run();
      expect((await status()).unsynced).toBe(false);
    } finally {
      await env.CORPUS_DB.batch(
        [
          "UPDATE corpus_state SET active_generation_id = NULL",
          "DELETE FROM document_catalog WHERE document_id = 'gd-live'",
          "DELETE FROM documents WHERE id = 'gd-live'",
        ].map((sql) => env.CORPUS_DB.prepare(sql)),
      );
    }
  });

  it("publishes by itself only once an admin turns it on, under their name", async () => {
    const { id, revision } = await connect();
    const on = await call(`${BASE}/${id}/auto-publish`, { on: true, revision });
    expect(on.body.folder.autoPublish).toEqual({ on: true, by: "Jordan Ellis", stopped: false, held: false });
    expect((await call(`${BASE}/${id}/auto-publish`, { on: false, revision })).body.outcome).toBe("stale");
    expect((await call(`${BASE}/${id}/auto-publish`, { on: "yes", revision: revision + 1 })).status).toBe(400);
    const off = await call(`${BASE}/${id}/auto-publish`, { on: false, revision: revision + 1 });
    expect(off.body.folder.autoPublish).toEqual({ on: false, by: null, stopped: false, held: false });
    expect((await audit()).map((row) => row.action)).toEqual(["drive.connect", "drive.auto_publish_on", "drive.auto_publish_off"]);
  });

  it("stops publishing by itself while the admin behind it isn't an active one", async () => {
    const id = "member-drive-admin";
    const cookie = await seedSessionUser({
      id,
      email: "drive.admin@brightwell.example",
      name: "Dana Webb",
      roles: ["admin"],
      departments: ["operations"],
    });
    const folder = await connect();
    await call(`${BASE}/${folder.id}/auto-publish`, { on: true, revision: folder.revision }, {}, cookie);
    const publishing = () =>
      rows<{ stopped: number }>("SELECT auto_publish_stopped AS stopped FROM drive_folders").then(([row]) => row!.stopped === 0);
    await maintain();
    expect(await publishing()).toBe(true);

    await env.OPERATIONS_DB.prepare("UPDATE auth_users SET disabled_at = 1 WHERE id = ?").bind(id).run();
    await maintain();
    expect(await publishing()).toBe(false);
    expect((await status()).autoPublish).toEqual({ on: true, by: "Dana Webb", stopped: true, held: false });

    await env.OPERATIONS_DB.prepare("UPDATE auth_users SET disabled_at = NULL WHERE id = ?").bind(id).run();
    await maintain();
    expect(await publishing()).toBe(true);
    await env.OPERATIONS_DB.prepare("UPDATE roles SET role = 'standard' WHERE principal_id = ?").bind(id).run();
    await maintain();
    expect(await publishing()).toBe(false);
  });

  it("stops publishing by itself the moment its admin loses the role or the account", async () => {
    const id = "member-drive-owner";
    const cookie = await seedSessionUser({
      id,
      email: "drive.owner@brightwell.example",
      name: "Rosa Lind",
      roles: ["admin"],
      departments: ["operations"],
    });
    const folder = await connect();
    await call(`${BASE}/${folder.id}/auto-publish`, { on: true, revision: folder.revision }, {}, cookie);
    const stopped = () => rows<{ stopped: number }>("SELECT auto_publish_stopped AS stopped FROM drive_folders").then(([row]) => row!.stopped);
    const change = async (action: string, body: unknown = {}) => {
      expect((await call(`/admin/people/${id}/${action}`, body, {}, cookies["member-jordan"], action === "role" ? "PUT" : "POST")).status).toBe(200);
      return stopped();
    };
    expect(await change("role", { role: "member" })).toBe(1);
    expect(await change("role", { role: "admin" })).toBe(0);
    expect(await change("remove")).toBe(1);
  });

  it("says when a rollback holds publishing by itself", async () => {
    const folder = await connect();
    await call(`${BASE}/${folder.id}/auto-publish`, { on: true, revision: folder.revision });
    const recorded = (action: string, at: number) =>
      env.CORPUS_DB.prepare(
        `INSERT INTO admin_audit (id, admin_principal_id, action, target_type, target_id, request_id, created_at)
         VALUES (?, 'member-jordan', ?, 'generation', 'g', 'r', ?)`,
      ).bind(`aa-${at}`, action, at).run();
    await recorded("generation.rollback", 1);
    expect((await status()).autoPublish.held).toBe(true);
    await recorded("generation.promote", 2);
    expect((await status()).autoPublish.held).toBe(false);
  });

  it("pauses, resumes and disconnects in one call each, and a repeat records nothing", async () => {
    const { id } = await connect();
    await finishSync();
    for (const [action, state] of [
      ["pause", "paused"],
      ["resume", "connected"],
      ["disconnect", "disconnected"],
    ]) {
      for (let times = 0; times < 2; times += 1) {
        expect((await call(`${BASE}/${id}/${action}`, {})).body.folder.state).toBe(state);
      }
    }
    expect((await call(`${BASE}/${id}/resume`, {})).body.folder.state).toBe("disconnected");
    expect((await audit()).map((row) => row.action)).toEqual(["drive.connect", "drive.pause", "drive.resume", "drive.disconnect"]);
  });

  it("answers 404 for a folder that was never connected", async () => {
    for (const action of ["sync", "readers", "auto-publish", "pause", "resume", "disconnect"]) {
      expect((await call(`${BASE}/df-nobody/${action}`, {})).status, action).toBe(404);
    }
  });
});

describe("Sync now", () => {
  it("starts one sync per click and refuses a second while it runs", async () => {
    const { id } = await connect();
    expect(refusal(await call(`${BASE}/${id}/sync`, { idempotencyKey: "click-1" }))).toEqual([409, "CONFLICT", DRIVE_COPY.syncRunning]);
    await finishSync();
    for (let times = 0; times < 2; times += 1) {
      expect((await call(`${BASE}/${id}/sync`, { idempotencyKey: "click-2" })).body.folder.lastSync.status).toBe("queued");
    }
    expect(await syncs()).toHaveLength(2);
    expect(sent).toHaveLength(2);
    expect(refusal(await call(`${BASE}/${id}/sync`, {}))).toEqual([400, "VALIDATION_FAILED", DRIVE_COPY.syncKey]);
  });

  it("refuses on a paused or disconnected folder", async () => {
    const { id } = await connect();
    await finishSync();
    await call(`${BASE}/${id}/pause`, {});
    expect(refusal(await call(`${BASE}/${id}/sync`, { idempotencyKey: "click-3" }))).toEqual([409, "CONFLICT", DRIVE_COPY.paused]);
    await call(`${BASE}/${id}/disconnect`, {});
    expect(refusal(await call(`${BASE}/${id}/sync`, { idempotencyKey: "click-4" }))).toEqual([409, "CONFLICT", DRIVE_COPY.notConnected]);
  });

  it("waits while another draft is open, says so, and starts once it closes", async () => {
    const { id } = await connect();
    await finishSync();
    await whileDraftIsOpen(async () => {
      const waiting = await call(`${BASE}/${id}/sync`, { idempotencyKey: "click-5" });
      expect([waiting.status, waiting.body.folder.waiting]).toEqual([200, true]);
      await maintain();
      expect(await syncs()).toHaveLength(1);
    });
    expect((await status()).waiting).toBe(false);
    await maintain();
    expect((await syncs()).map((row) => row.status)).toEqual(["no_changes", "queued"]);
  });
});

describe("the hourly check", () => {
  it("runs once an hour for a connected folder and never for a paused or disconnected one", async () => {
    const { id } = await connect();
    await finishSync();
    const start = Date.now();
    await maintain(start);
    expect(await syncs()).toHaveLength(1);

    await call(`${BASE}/${id}/pause`, {});
    await maintain(start + 2 * DRIVE_CHECK_EVERY_MS);
    expect(await syncs()).toHaveLength(1);
    await call(`${BASE}/${id}/resume`, {});

    const due = Date.now() + 1_000;
    await maintain(due);
    await maintain(due + 1_000);
    const [, hourly, ...others] = await syncs();
    expect(others).toEqual([]);
    expect(hourly).toMatchObject({ trigger_kind: "schedule", status: "queued" });
    expect(sent.at(-1)).toEqual({ jobId: hourly!.id, idempotencyKey: hourly!.id });
    await finishSync();
    await maintain(due + DRIVE_CHECK_EVERY_MS - 1);
    expect(await syncs()).toHaveLength(2);
    await maintain(due + DRIVE_CHECK_EVERY_MS);
    expect(await syncs()).toHaveLength(3);
  });

  it("publishes a job the queue refused, and ends a sync past its deadline", async () => {
    failQueue = true;
    await connect();
    expect(sent).toEqual([]);
    expect(logs.some((line) => line.includes("drive-connect") && line.includes("ENQUEUE_FAILED"))).toBe(true);
    failQueue = false;
    await maintain();
    const [sync] = await syncs();
    expect(sent).toEqual([{ jobId: sync!.id, idempotencyKey: sync!.id }]);

    await maintain(sync!.deadline_at + 1);
    expect((await syncs())[0]).toMatchObject({ status: "failed", error_code: "TIMED_OUT" });
    const last = (await status()).lastSync;
    expect(last).toMatchObject({ status: "queued" });
  });
});
