import { introspectWorkflowInstance } from "cloudflare:test";
import { env } from "cloudflare:workers";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import { MAX_REREAD_TRIES } from "../../../src/lib/connectors/drive-listing";
import { driveSyncErrorMessage } from "../../../src/lib/contracts/drive-connector";
import { reserveCheckRun } from "../../../src/lib/ingest/draft-checks";
import { extractUploadText } from "../../../src/lib/ingest/extract";
import { PDF_READER } from "../../../src/lib/ingest/pdf-reader";
import { syncedSourceAclCheck } from "../../../src/lib/ingest/synced-source-checks";
import { readersToAcl, type UploadAcl } from "../../../src/lib/ingest/upload-validation";
import { activeGenerationId, ensureDraftGeneration, promoteGeneration, rollbackGeneration, type AdminChange } from "../../../src/lib/store/corpus-d1";
import { seedCorpusDocuments } from "../../../src/lib/store/corpus-seed";
import {
  autoPromoteDraft,
  connectDriveFolder,
  driveFileIssues,
  drivePdfReads,
  getDriveFolder,
  recordDriveResult,
  recordFailedPdfTry,
  requestDriveSync,
  setDriveAutoPublish,
  setDriveFolderState,
  setDriveReaders,
} from "../../../src/lib/store/drive-folders";
import { driveFolderStatus } from "../../../src/lib/store/drive-view";
import { requestDocumentChange } from "../../../src/lib/store/draft-actions";
import { claimDiscard, ensureOpenDraft, getOpenDraft } from "../../../src/lib/store/drafts";
import { runDriveSyncJob, type DriveSyncHost } from "../src/drive-sync-job";
import { holdForArrival, holdForReading } from "../src/memory";
import { DOC_MIME, driveError, FakeDrive, fakeServiceAccountKey, ROOT, serve, TOKEN_CANARY } from "./fake-drive";
import { ACTIVE_DOCUMENTS, db, docxBytes, fakeAi, fakeVectors, putWorkflowBack, quickFileJobs, resetPipeline, WORKFLOW_TEST_MS } from "./helpers";
import { imagePdf } from "../../../src/test/pdf-fixtures";
import { syncedObjectKey } from "../../../src/lib/store/connector-syncs";

vi.setConfig({ testTimeout: WORKFLOW_TEST_MS });

const ENGINEERING = readersToAcl({ kind: "departments", names: ["engineering"] });
const HR = readersToAcl({ kind: "departments", names: ["hr"] });
const BY: AdminChange = { adminPrincipalId: "admin-test", requestId: "req-test" };
const LEAVE = "1LeavePolicyDocument";
const DEPLOYS = "1DeploysMarkdownFile";
const SUBFOLDER = "1EngineeringSubfolder";

let drive: FakeDrive;
let key: string;
let folderId: string;
let sourceId: string;
const consoleLines: string[] = [];

beforeAll(async () => {
  key = await fakeServiceAccountKey();
  // The PDF reader takes seconds to load on a busy machine, and a sync without real sleeps looks for its file about a
  // thousand times meanwhile. One small PDF loads all of it here, not on the first PDF test's clock.
  await extractUploadText("first.pdf", imagePdf(1, { caption: "First page." }), null);
});

beforeEach(async () => {
  await resetPipeline();
  await env.CORPUS_DB.batch(
    ["drive_pdf_reads", "drive_file_issues", "drive_syncs", "drive_folders", "admin_audit"].map((table) => env.CORPUS_DB.prepare(`DELETE FROM ${table}`)),
  );
  (env as unknown as Record<string, unknown>).GOOGLE_DRIVE_SERVICE_ACCOUNT_KEY = key;
  drive = new FakeDrive();
  drive.put({
    id: LEAVE,
    name: "Leave policy",
    mimeType: DOC_MIME,
    parent: ROOT,
    content: await docxBytes([{ heading: 1, text: "Leave policy" }, "Leave is twenty five days a year."]),
  });
  drive.folder(SUBFOLDER, "Engineering");
  drive.file(DEPLOYS, "Deploys.md", "# Deploys\n\nDeploys go out on Tuesdays.", { parent: SUBFOLDER });
  serve(drive);
  consoleLines.length = 0;
  for (const level of ["log", "info", "warn", "error"] as const) {
    vi.spyOn(console, level).mockImplementation((...args: unknown[]) => {
      consoleLines.push(args.map(String).join(" "));
    });
  }
  const base = await seedCorpusDocuments({ db: db(), documents: ACTIVE_DOCUMENTS });
  await promoteGeneration(db(), base.generationId);
  const connected = await connectDriveFolder(db(), { folderId: ROOT, name: "Brightwell handbook", acl: ENGINEERING, by: BY });
  if (connected.outcome !== "connected") throw new Error("not connected");
  folderId = connected.id;
  sourceId = (await getDriveFolder(db(), folderId))!.sourceId;
});

afterEach(() => {
  putWorkflowBack();
  vi.restoreAllMocks();
});

async function queue(trigger: "manual" | "schedule" = "schedule"): Promise<string> {
  const result = await requestDriveSync(db(), { id: folderId, idempotencyKey: crypto.randomUUID(), trigger, requestedBy: "admin-test" });
  if (result.outcome !== "accepted") throw new Error(`sync refused: ${result.outcome}`);
  return result.syncId;
}

type Instance = Awaited<ReturnType<typeof introspectWorkflowInstance>>;
type Modify = Parameters<Instance["modify"]>[0];

/** Runs one sync to its end, with the file jobs it starts, no real sleeps and no retry delays. */
async function run(syncId: string, modify?: Modify) {
  await using _jobs = quickFileJobs();
  await using instance = await introspectWorkflowInstance(env.INGESTION_WORKFLOW, syncId);
  await instance.modify(async (m) => {
    await m.disableSleeps();
    await m.disableRetryDelays();
    await modify?.(m);
  });
  await env.INGESTION_WORKFLOW.create({ id: syncId, params: { jobId: syncId, idempotencyKey: syncId } });
  await instance.waitForStatus("complete");
  return ((await instance.getOutput()) as { sync: string }).sync;
}

async function syncRow(id: string) {
  const row = await env.CORPUS_DB.prepare("SELECT status, error_code, error_item, generation_id, changes_json FROM drive_syncs WHERE id = ?")
    .bind(id)
    .first<{ status: string; error_code: string | null; error_item: string | null; generation_id: string | null; changes_json: string }>();
  return { ...row!, changes: JSON.parse(row!.changes_json) as Array<{ kind: string; name: string }> };
}

/** The folder's documents in a generation. */
async function documents(generationId: string) {
  const rows = await env.CORPUS_DB.prepare(
    `SELECT k.document_id, k.title, k.file_name, k.allowed_departments, k.metadata, b.body
     FROM document_catalog k JOIN documents d ON d.id = k.document_id
     JOIN document_bodies b ON b.document_id = k.document_id AND b.generation_id = k.generation_id
     WHERE k.generation_id = ? AND d.source_id = ? ORDER BY k.file_name`,
  )
    .bind(generationId, sourceId)
    .all<{ document_id: string; title: string; file_name: string; allowed_departments: string; metadata: string; body: string }>();
  return rows.results;
}

/** Passes the draft's checks and makes it live, as an admin does in Sources. The test Worker has no index to check against. */
async function promote(generationId: string) {
  await passChecks(generationId);
  await promoteGeneration(db(), generationId, Date.now(), BY);
}

async function passChecks(generationId: string) {
  await env.CORPUS_DB.batch([
    env.CORPUS_DB.prepare("UPDATE corpus_generations SET state = 'ready' WHERE id = ?").bind(generationId),
    env.CORPUS_DB.prepare("UPDATE draft_checks SET status = 'passed', reconciled = 1, acl_leaks = 0, error_code = NULL WHERE generation_id = ?").bind(generationId),
  ]);
}

/** One sync, made live. */
async function synced(): Promise<string> {
  const id = await queue();
  expect(await run(id)).toBe("succeeded");
  const generationId = (await syncRow(id)).generation_id!;
  await promote(generationId);
  drive.calls.length = 0;
  return generationId;
}

const issueCodes = async () => Object.fromEntries((await driveFileIssues(db(), folderId)).map((issue) => [issue.name, issue.code]));

describe("a Drive folder into its own draft", () => {
  it("brings in Google Docs and files from every subfolder with the folder's readers and a link to each original", async () => {
    drive.shortcut("1ShortcutToSomewhere", "Pay bands");
    drive.put({ id: "1TeamPhotoVideoFile", name: "Offsite.mov", mimeType: "video/quicktime", parent: ROOT, content: new Uint8Array(4) });
    const id = await queue();
    expect(await run(id)).toBe("succeeded");
    const sync = await syncRow(id);
    const rows = await documents(sync.generation_id!);
    expect(rows.map((row) => [row.file_name, row.title])).toEqual([
      ["Engineering/Deploys.md", "Deploys"],
      ["Leave policy.docx", "Leave policy"],
    ]);
    expect(rows[1]!.body).toContain("twenty five days");
    expect(rows.every((row) => row.allowed_departments === '["engineering"]')).toBe(true);
    expect(JSON.parse(rows[1]!.metadata)).toMatchObject({ source_path: LEAVE, source_url: `https://drive.google.com/open?id=${LEAVE}` });
    expect(sync.changes.map(({ kind, name }) => `${kind} ${name}`).sort()).toEqual(["added Engineering/Deploys.md", "added Leave policy.docx"]);
    // Nothing behind the shortcut was asked for, and both files left out say why.
    expect(await issueCodes()).toEqual({ "Pay bands": "SHORTCUT", "Offsite.mov": "TYPE_NOT_SYNCED" });
    expect(drive.calls.some((call) => call.includes("1Shortcut") || call.includes("1TeamPhoto"))).toBe(false);
  });

  it("indexes two Docs with the same name and modified time each with its own text", async () => {
    for (const [id, text] of [["1TravelPolicyFirst", "Economy class only."], ["1TravelPolicySecond", "Trains before flights."]] as const) {
      drive.put({ id, name: "Travel policy", mimeType: DOC_MIME, parent: ROOT, content: await docxBytes([{ heading: 1, text: "Travel" }, text]) });
    }
    const id = await queue();
    expect(await run(id)).toBe("succeeded");
    const travel = (await documents((await syncRow(id)).generation_id!)).filter((row) => row.file_name === "Travel policy.docx");
    const bodyOf = (fileId: string) => travel.find((row) => JSON.parse(row.metadata).source_path === fileId)!.body;
    expect(bodyOf("1TravelPolicyFirst")).toContain("Economy class only.");
    expect(bodyOf("1TravelPolicySecond")).toContain("Trains before flights.");
  });

  it("replaces a changed file, takes a removed one out and leaves an unchanged one alone", async () => {
    drive.file("1OnboardingMarkdown", "Onboarding.md", "# Onboarding\n\nPair with a buddy.");
    await synced();
    drive.file(DEPLOYS, "Deploys.md", "# Deploys\n\nDeploys go out on Thursdays.", { parent: SUBFOLDER });
    drive.items.delete(LEAVE);
    const id = await queue();
    expect(await run(id)).toBe("succeeded");
    const sync = await syncRow(id);
    const rows = await documents(sync.generation_id!);
    expect(rows.map((row) => row.file_name)).toEqual(["Engineering/Deploys.md", "Onboarding.md"]);
    expect(rows[0]!.body).toContain("Thursdays");
    expect(sync.changes.map(({ kind, name }) => `${kind} ${name}`).sort()).toEqual(["changed Engineering/Deploys.md", "removed Leave policy.docx"]);
    expect(drive.calls.filter((call) => call.startsWith("download") || call.startsWith("export"))).toEqual([`download ${DEPLOYS}`]);
  });

  it("records a renamed and moved file as a new version with the same bytes, and an edited one with other bytes", async () => {
    const recorded = async (generationId: string) => {
      const row = (await documents(generationId)).find(({ metadata }) => JSON.parse(metadata).source_path === DEPLOYS)!;
      const { source_sha: version, content_sha: bytes } = JSON.parse(row.metadata) as Record<string, string>;
      return { name: row.file_name, version, bytes };
    };
    const first = await recorded(await synced());
    expect(first.bytes).toMatch(/^[0-9a-f]{64}$/);
    drive.file(DEPLOYS, "Releases.md", "# Deploys\n\nDeploys go out on Tuesdays.");
    const renamed = await recorded(await synced());
    expect(renamed).toEqual({ name: "Releases.md", version: expect.not.stringMatching(first.version!), bytes: first.bytes });
    drive.file(DEPLOYS, "Releases.md", "# Deploys\n\nDeploys go out on Thursdays.");
    expect((await recorded(await synced())).bytes).not.toBe(first.bytes);
  });

  it("opens no draft when nothing changed, and keeps one row for its hourly checks", async () => {
    await synced();
    const first = await queue();
    expect(await run(first)).toBe("no_changes");
    const second = await queue();
    expect(await run(second)).toBe("no_changes");
    expect(await getOpenDraft(db())).toBeNull();
    const rows = await env.CORPUS_DB.prepare("SELECT id FROM drive_syncs WHERE status = 'no_changes'").all<{ id: string }>();
    expect(rows.results).toEqual([{ id: second }]);
  });

  it("gives every document new readers with the next sync, without downloading a file again", async () => {
    await synced();
    const folder = (await getDriveFolder(db(), folderId))!;
    expect(await setDriveReaders(db(), { id: folderId, expectedRevision: folder.revision, acl: HR, by: BY })).toBe("updated");
    const id = await queue();
    expect(await run(id)).toBe("succeeded");
    const rows = await documents((await syncRow(id)).generation_id!);
    expect(rows.map((row) => row.allowed_departments)).toEqual(['["hr"]', '["hr"]']);
    expect(drive.count("download") + drive.count("export")).toBe(0);
  });

  it.each(["connected", "disconnected"])("leaves out a folder that was given its own readers, while it's %s", async (state) => {
    const inner = await connectDriveFolder(db(), { folderId: SUBFOLDER, name: "Engineering", acl: HR, by: BY });
    if (state === "disconnected" && inner.outcome === "connected") {
      await setDriveFolderState(db(), { id: inner.id, action: "disconnect", by: BY });
    }
    const id = await queue();
    await run(id);
    expect((await documents((await syncRow(id)).generation_id!)).map((row) => row.file_name)).toEqual(["Leave policy.docx"]);
  });

  it("keeps the key, the token and Drive's answers out of its logs and rows", async () => {
    drive.before = (url) => (url.pathname.endsWith(DEPLOYS) ? driveError(500, "SECRET-DRIVE-BODY") : null);
    const id = await queue();
    expect(await run(id)).toBe("succeeded");
    expect(await issueCodes()).toEqual({ "Engineering/Deploys.md": "NOT_DELIVERED" });
    const everything = [...consoleLines, JSON.stringify(await syncRow(id))].join("\n");
    for (const secret of [TOKEN_CANARY, "SECRET-DRIVE-BODY", "PRIVATE KEY", "gserviceaccount"]) {
      expect(everything).not.toContain(secret);
    }
  });
});

describe("an incomplete listing removes nothing", () => {
  const listOf = (id: string) => (url: URL) => url.searchParams.get("q")?.startsWith(`'${id}'`) === true;
  it.each<[string, string, () => void]>([
    ["Drive says its search was incomplete", "LISTING_INCOMPLETE", () => {
      drive.before = (url) => (listOf(SUBFOLDER)(url) ? Response.json({ files: [], incompleteSearch: true }) : null);
    }],
    ["a later page fails", "DRIVE_UNAVAILABLE", () => {
      drive.pageSize = 1;
      drive.before = (url) => (url.searchParams.has("pageToken") ? driveError(503, "backendError") : null);
    }],
    ["a subfolder can be seen but not opened", "SUBFOLDER_CLOSED", () => {
      drive.items.get(SUBFOLDER)!.canListChildren = false;
    }],
    ["the folder isn't shared any more", "FOLDER_NOT_SHARED", () => {
      drive.items.delete(ROOT);
    }],
    ["the folder is in the trash", "FOLDER_TRASHED", () => {
      drive.items.get(ROOT)!.trashed = true;
    }],
    ["an entry can't be read", "LISTING_INCOMPLETE", () => {
      drive.before = (url) => (listOf(SUBFOLDER)(url) ? Response.json({ files: [{ id: DEPLOYS }] }) : null);
    }],
  ])("%s", async (_case, code, break_) => {
    const live = await synced();
    break_();
    const id = await queue();
    expect(await run(id)).toBe("failed");
    const sync = await syncRow(id);
    expect(sync).toMatchObject({ error_code: code, generation_id: null, error_item: code === "SUBFOLDER_CLOSED" ? "Engineering" : null });
    expect(await getOpenDraft(db())).toBeNull();
    expect(await activeGenerationId(db())).toBe(live);
    expect(await documents(live)).toHaveLength(2);
  });
});

describe("one version of the folder", () => {
  it("starts over from the newer listing when a file changes while files are read", async () => {
    let edited = false;
    drive.before = (url) => {
      if (!edited && url.pathname.endsWith(`${LEAVE}/export`)) {
        edited = true;
        drive.file(DEPLOYS, "Deploys.md", "# Deploys\n\nDeploys go out on Mondays.", { parent: SUBFOLDER });
        drive.file("1AddedMeanwhileFile", "Added.md", "# Added\n\nAdded meanwhile.");
      }
      return null;
    };
    const id = await queue();
    expect(await run(id)).toBe("succeeded");
    const rows = await documents((await syncRow(id)).generation_id!);
    expect(rows.map((row) => row.file_name)).toEqual(["Added.md", "Engineering/Deploys.md", "Leave policy.docx"]);
    expect(rows[1]!.body).toContain("Mondays");
    // The first round's export is still that version's, so it isn't asked for again.
    expect(drive.count(`export ${LEAVE}`)).toBe(1);
  });

  it("opens no draft for a folder that never stops changing", async () => {
    let edits = 0;
    drive.before = (url) => {
      if (url.searchParams.get("alt") === "media") {
        edits += 1;
        drive.file(DEPLOYS, "Deploys.md", `# Deploys\n\nEdit ${edits}.`, { parent: SUBFOLDER });
      }
      return null;
    };
    const id = await queue();
    expect(await run(id)).toBe("failed");
    expect(await syncRow(id)).toMatchObject({ error_code: "FOLDER_CHANGING", generation_id: null });
  });

  it("never joins or touches a draft it didn't open, and is due again at once", async () => {
    const id = await queue();
    let other = "";
    drive.before = async (url) => {
      if (!other && url.pathname.endsWith("/export")) {
        other = (await ensureOpenDraft(db(), { kind: "upload", createdBy: "someone-else" })).draft.generationId;
      }
      return null;
    };
    expect(await run(id)).toBe("failed");
    expect(await syncRow(id)).toMatchObject({ error_code: "DRAFT_BUSY", generation_id: null });
    expect(await getOpenDraft(db())).toMatchObject({ generationId: other, createdBy: "someone-else" });
    const batches = await env.CORPUS_DB.prepare("SELECT COUNT(*) AS n FROM upload_batches").first<{ n: number }>();
    expect(batches?.n).toBe(0);
    expect((await getDriveFolder(db(), folderId))!.nextSyncAt).toBeLessThanOrEqual(Date.now());
  });

  it("fails its draft when the folder is disconnected halfway", async () => {
    const id = await queue();
    const create = env.INGESTION_WORKFLOW.create.bind(env.INGESTION_WORKFLOW);
    const spy = vi.spyOn(env.INGESTION_WORKFLOW, "create").mockImplementation(async (options) => {
      // The first file's job is started from the sync's index step, once its draft is open.
      if (options!.id!.startsWith("sf-")) {
        await setDriveFolderState(db(), { id: folderId, action: "disconnect", by: BY });
      }
      return create(options);
    });
    expect(await run(id)).toBe("failed");
    spy.mockRestore();
    const sync = await syncRow(id);
    expect(sync.error_code).toBe("DISCONNECTED");
    expect(sync.generation_id).not.toBeNull();
    expect(await getOpenDraft(db())).toBeNull();
  });
});

describe("a draft that fails under its sync", () => {
  const failingSince = async () => (await env.CORPUS_DB.prepare("SELECT sync_failing_since AS at FROM drive_folders").first<{ at: number | null }>())!.at;

  it("counts as a failing folder when the live version can't be copied into it", async () => {
    const vectors = fakeVectors();
    const down = async () => Promise.reject(new Error("Vectorize is down"));
    const settings = env as unknown as Record<string, unknown>;
    Object.assign(settings, { MODELS: fakeAi(), VECTORIZE: { ...vectors.port, upsert: down, getByIds: down } });
    const create = env.INGESTION_WORKFLOW.create.bind(env.INGESTION_WORKFLOW);
    await using jobs = new AsyncDisposableStack();
    const spy = vi.spyOn(env.INGESTION_WORKFLOW, "create").mockImplementation(async (options) => {
      // The draft's own job, which copies the live version in.
      if ((await getOpenDraft(db()))?.generationId === options!.id) {
        const job = jobs.use(await introspectWorkflowInstance(env.INGESTION_WORKFLOW, options!.id!));
        await job.modify(async (m) => {
          await m.disableSleeps();
          await m.disableRetryDelays();
        });
      }
      return create(options);
    });
    try {
      const first = await queue();
      expect(await run(first)).toBe("failed");
      const { error_code, generation_id } = await syncRow(first);
      expect(error_code).toBe("DRAFT_CLOSED");
      const draft = await env.CORPUS_DB.prepare("SELECT error_code FROM corpus_generations WHERE id = ?").bind(generation_id).first();
      expect(draft).toEqual({ error_code: "INDEX_UNAVAILABLE" });
      const since = await failingSince();
      expect(since).not.toBeNull();
      expect(await run(await queue())).toBe("failed");
      expect(await failingSince()).toBe(since);
    } finally {
      spy.mockRestore();
      delete settings.MODELS;
      delete settings.VECTORIZE;
    }
  });

  it("doesn't when an admin discards it", async () => {
    const create = env.INGESTION_WORKFLOW.create.bind(env.INGESTION_WORKFLOW);
    const spy = vi.spyOn(env.INGESTION_WORKFLOW, "create").mockImplementation(async (options) => {
      if (options!.id!.startsWith("sf-")) await claimDiscard(db(), (await getOpenDraft(db()))!.generationId);
      return create(options);
    });
    const id = await queue();
    expect(await run(id)).toBe("failed");
    spy.mockRestore();
    expect((await syncRow(id)).error_code).toBe("DISCARDED");
    expect(await failingSince()).toBeNull();
  });
});

describe("a document of a folder disconnected while its last draft is open", () => {
  it("can get new readers in that draft, and every other synced document must still have the folder's", async () => {
    await synced();
    drive.file(DEPLOYS, "Deploys.md", "# Deploys\n\nDeploys go out on Thursdays.", { parent: SUBFOLDER });
    const id = await queue();
    expect(await run(id)).toBe("succeeded");
    const generationId = (await syncRow(id)).generation_id!;
    await setDriveFolderState(db(), { id: folderId, action: "disconnect", by: BY });
    const leave = (await documents(generationId)).find((row) => row.file_name === "Leave policy.docx")!;
    const change = await requestDocumentChange(db(), {
      generationId,
      documentId: leave.document_id,
      change: { kind: "readers", acl: HR as UploadAcl },
      by: BY,
    });
    if (change.status !== "requested") throw new Error(change.status);
    await using job = await introspectWorkflowInstance(env.INGESTION_WORKFLOW, change.actionId);
    await job.modify(async (m) => {
      await m.disableSleeps();
      await m.disableRetryDelays();
    });
    await env.INGESTION_WORKFLOW.create({ id: change.actionId, params: { jobId: change.actionId, idempotencyKey: change.actionId } });
    await job.waitForStatus("complete");
    expect((await documents(generationId)).map((row) => row.allowed_departments)).toEqual(['["engineering"]', '["hr"]']);
    expect(await syncedSourceAclCheck(db(), generationId)).toMatchObject({ documentsChecked: 1, aclMismatches: 0 });

    await env.CORPUS_DB.prepare("UPDATE document_catalog SET allowed_departments = '[\"hr\"]' WHERE generation_id = ?").bind(generationId).run();
    expect(await syncedSourceAclCheck(db(), generationId)).toMatchObject({ aclMismatches: 1 });
  });
});

describe("a click just before the last step", () => {
  it.each<["pause" | "disconnect", string, string, boolean]>([
    ["pause", "PAUSED", "drive-succeed", true],
    ["disconnect", "DISCONNECTED", "drive-succeed", true],
    ["disconnect", "DISCONNECTED", "drive-no-changes", false],
  ])("%s still stops the sync (%s before %s)", async (action, code, lastStep, removesFile) => {
    await synced();
    if (removesFile) {
      drive.items.delete(DEPLOYS);
    }
    const id = await queue();
    const finalizeDraft = vi.fn(async () => {});
    const host: DriveSyncHost = {
      db: db(),
      sources: env.SOURCES,
      serviceAccountKey: key,
      runtimeEnv: "staging",
      readFile: async () => ({ text: "" }),
      removeDocument: async () => {},
      finalizeDraft,
      // The draft's own job, as far as this sync waits for it.
      workflow: { create: async () => env.CORPUS_DB.prepare("UPDATE drafts SET base_copied_at = 1 WHERE closed_at IS NULL").run() },
    };
    const step = {
      sleep: async () => {},
      do: async (name: string, _config: unknown, work: (ctx: { attempt: number }) => Promise<unknown>) => {
        if (name === lastStep) {
          await setDriveFolderState(db(), { id: folderId, action, by: BY });
        }
        return work({ attempt: 1 });
      },
    };
    expect(await runDriveSyncJob(host, step as never, id, "test")).toBe("failed");
    expect((await syncRow(id)).error_code).toBe(code);
    expect(await getOpenDraft(db())).toBeNull();
    expect(finalizeDraft).not.toHaveBeenCalled();
  });
});

describe("waiting for the draft", () => {
  it("looks every 3 seconds while the copy likely runs, then every 30", async () => {
    await synced();
    drive.items.delete(DEPLOYS);
    const id = await queue();
    const waits: string[] = [];
    const host: DriveSyncHost = {
      db: db(),
      sources: env.SOURCES,
      serviceAccountKey: key,
      runtimeEnv: "staging",
      readFile: async () => ({ text: "" }),
      removeDocument: async () => {},
      finalizeDraft: async () => {},
      workflow: { create: async () => {} },
    };
    const step = {
      sleep: async (_name: string, duration: string) => {
        waits.push(duration);
        if (waits.length === 22) {
          await env.CORPUS_DB.prepare("UPDATE drafts SET base_copied_at = 1 WHERE closed_at IS NULL").run();
        }
      },
      do: async (_name: string, _config: unknown, work: (ctx: { attempt: number }) => Promise<unknown>) => work({ attempt: 1 }),
    };
    expect(await runDriveSyncJob(host, step as never, id, "test")).toBe("succeeded");
    expect(waits).toEqual([...Array<string>(20).fill("3 seconds"), "30 seconds", "30 seconds"]);
  });
});

describe("files that can't come in", () => {
  it("says why, keeps the last version that worked and doesn't fetch it again until it changes or an admin syncs", async () => {
    await synced();
    drive.items.get(LEAVE)!.modifiedTime = "2026-12-02T09:00:00.000Z";
    drive.before = (url) => (url.pathname.endsWith("/export") ? driveError(403, "exportSizeLimitExceeded") : null);
    const first = await queue();
    expect(await run(first)).toBe("no_changes");
    expect(await issueCodes()).toEqual({ "Leave policy.docx": "EXPORT_TOO_LARGE" });
    expect(await documents((await activeGenerationId(db()))!)).toHaveLength(2);

    let exports = 0;
    drive.before = (url) => {
      exports += url.pathname.endsWith("/export") ? 1 : 0;
      return url.pathname.endsWith("/export") ? driveError(403, "exportSizeLimitExceeded") : null;
    };
    await run(await queue("schedule"));
    expect(exports).toBe(0);
    await run(await queue("manual"));
    expect(exports).toBe(1);
  });

  it("takes an emptied file's old text out instead of keeping it live", async () => {
    await synced();
    drive.file(DEPLOYS, "Deploys.md", "", { parent: SUBFOLDER });
    const id = await queue();
    expect(await run(id)).toBe("succeeded");
    const sync = await syncRow(id);
    expect((await documents(sync.generation_id!)).map((row) => row.file_name)).toEqual(["Leave policy.docx"]);
    expect(sync.changes.map((change) => change.kind)).toEqual(["removed"]);
    expect(await issueCodes()).toEqual({ "Engineering/Deploys.md": "EMPTY_FILE" });
  });

  it("waits out a rate limit and carries on", async () => {
    let refused = 0;
    drive.before = (url) => (url.pathname.endsWith("/export") && refused++ === 0 ? driveError(403, "userRateLimitExceeded") : null);
    const id = await queue();
    expect(await run(id)).toBe("succeeded");
    expect(await documents((await syncRow(id)).generation_id!)).toHaveLength(2);
  });
});

describe("files that may come in next time", () => {
  it("leaves out one Drive doesn't deliver, brings in the rest and tries it again at the next check", async () => {
    drive.before = (url) => (url.pathname.endsWith("/export") ? driveError(500, "backendError") : null);
    const first = await queue();
    expect(await run(first)).toBe("succeeded");
    expect((await documents((await syncRow(first)).generation_id!)).map((row) => row.file_name)).toEqual(["Engineering/Deploys.md"]);
    expect(await issueCodes()).toEqual({ "Leave policy.docx": "NOT_DELIVERED" });
    await passChecks((await syncRow(first)).generation_id!);
    await promoteGeneration(db(), (await syncRow(first)).generation_id!);

    drive.before = null;
    const second = await queue();
    expect(await run(second)).toBe("succeeded");
    expect(await documents((await syncRow(second)).generation_id!)).toHaveLength(2);
    expect(await issueCodes()).toEqual({});
  });

  it("fails and changes nothing when Drive delivers none of several files", async () => {
    const live = await activeGenerationId(db());
    drive.before = (url) => (url.pathname.endsWith("/export") || url.searchParams.get("alt") === "media" ? driveError(500, "backendError") : null);
    const id = await queue();
    expect(await run(id)).toBe("failed");
    expect((await syncRow(id)).error_code).toBe("DRIVE_UNAVAILABLE");
    expect(await getOpenDraft(db())).toBeNull();
    expect(await activeGenerationId(db())).toBe(live);
    expect(Object.values(await issueCodes())).toEqual(["NOT_DELIVERED", "NOT_DELIVERED"]);

    drive.before = null;
    const back = await queue();
    expect(await run(back)).toBe("succeeded");
    expect(await documents((await syncRow(back)).generation_id!)).toHaveLength(2);
    expect(await issueCodes()).toEqual({});
  });

  /** Ends the index job of each file named in `codes` with its code; the others run. */
  function failIndexing(codes: Record<string, string>) {
    const create = env.INGESTION_WORKFLOW.create.bind(env.INGESTION_WORKFLOW);
    vi.spyOn(env.INGESTION_WORKFLOW, "create").mockImplementation(async (options) => {
      const row = options!.id!.startsWith("sf-")
        ? await env.CORPUS_DB.prepare("SELECT file_name FROM upload_files WHERE id = ?").bind(options!.id).first<{ file_name: string }>()
        : null;
      const code = row ? codes[row.file_name] : undefined;
      if (!code) {
        return create(options);
      }
      await env.CORPUS_DB.prepare("UPDATE upload_files SET stage = 'failed', error_code = ? WHERE id = ?").bind(code, options!.id).run();
      return {} as never;
    });
  }
  const editBoth = async () => {
    drive.items.get(LEAVE)!.modifiedTime = "2026-12-02T09:00:00.000Z";
    drive.items.get(LEAVE)!.content = await docxBytes([{ heading: 1, text: "Leave policy" }, "Leave is thirty days a year."]);
    drive.file(DEPLOYS, "Deploys.md", "# Deploys\n\nDeploys go out on Thursdays.", { parent: SUBFOLDER });
  };

  it.each(["TIMED_OUT", "READ_FAILED", "INTERNAL", "NOT_RECEIVED"])(
    "skips one whose indexing ends in %s, keeps its live version and tries it again",
    async (code) => {
      await synced();
      await editBoth();
      failIndexing({ "Leave policy.docx": code });
      const first = await queue();
      expect(await run(first)).toBe("succeeded");
      const sync = await syncRow(first);
      const rows = await documents(sync.generation_id!);
      expect(rows.map((row) => row.file_name)).toEqual(["Engineering/Deploys.md", "Leave policy.docx"]);
      expect(rows[0]!.body).toContain("Thursdays");
      expect(rows[1]!.body).toContain("twenty five days");
      expect(sync.changes.map(({ kind, name }) => `${kind} ${name}`)).toEqual(["changed Engineering/Deploys.md"]);
      expect(await issueCodes()).toEqual({ "Leave policy.docx": code });
      const status = await driveFolderStatus(db(), (await getDriveFolder(db(), folderId))!, new Map());
      expect(status.issues[0]!.reason).toContain("The next check tries again.");
      const skipped = consoleLines.filter((line) => line.includes("drive-file-index"));
      expect(skipped).toHaveLength(1);
      expect(skipped[0]).toContain(code);
      expect(consoleLines.join("\n")).not.toContain("Leave policy");
      await promote(sync.generation_id!);

      vi.mocked(env.INGESTION_WORKFLOW.create).mockRestore();
      const second = await queue();
      expect(await run(second)).toBe("succeeded");
      expect((await documents((await syncRow(second)).generation_id!))[1]!.body).toContain("thirty days");
      expect(await issueCodes()).toEqual({});
    },
  );

  it.each([
    ["the search index is down for one", { "Leave policy.docx": "INDEX_UNAVAILABLE" }, "INDEX_UNAVAILABLE", "couldn't be read this time"],
    ["no model answers for one", { "Leave policy.docx": "MODELS_UNAVAILABLE" }, "MODELS_UNAVAILABLE", "The AI service wasn't available"],
    ["none of several can be read", { "Leave policy.docx": "TIMED_OUT", "Engineering/Deploys.md": "TIMED_OUT" }, "TIMED_OUT", "couldn't be read this time"],
  ])("stops the sync and changes nothing when %s", async (_case, codes, code, says) => {
    const live = await synced();
    await editBoth();
    failIndexing(codes);
    const id = await queue();
    expect(await run(id)).toBe("failed");
    const sync = await syncRow(id);
    expect([sync.error_code, sync.error_item === null]).toEqual([code, false]);
    expect(driveSyncErrorMessage(code, sync.error_item)).toContain(says);
    expect(await activeGenerationId(db())).toBe(live);
  });

  it("takes files again at the next sync, unchanged, when no model answered for them", async () => {
    await synced();
    await editBoth();
    failIndexing({ "Leave policy.docx": "MODELS_UNAVAILABLE", "Engineering/Deploys.md": "MODELS_UNAVAILABLE" });
    const first = await queue();
    expect(await run(first)).toBe("failed");
    expect(Object.values(await issueCodes())).toEqual(["MODELS_UNAVAILABLE", "MODELS_UNAVAILABLE"]);
    await claimDiscard(db(), (await syncRow(first)).generation_id!);

    vi.mocked(env.INGESTION_WORKFLOW.create).mockRestore();
    const second = await queue();
    expect(await run(second)).toBe("succeeded");
    const rows = await documents((await syncRow(second)).generation_id!);
    expect(rows[0]!.body).toContain("Thursdays");
    expect(rows[1]!.body).toContain("thirty days");
    expect(await issueCodes()).toEqual({});
  });

  it("goes on without a file no model could take twice in a row, and takes it again after that", async () => {
    await synced();
    await editBoth();
    failIndexing({ "Leave policy.docx": "MODELS_UNAVAILABLE" });
    const first = await queue();
    expect(await run(first)).toBe("failed");
    await claimDiscard(db(), (await syncRow(first)).generation_id!);
    const second = await queue();
    expect(await run(second)).toBe("succeeded");
    const { generation_id: draft, changes } = await syncRow(second);
    expect(changes.map(({ kind, name }) => `${kind} ${name}`)).toEqual(["changed Engineering/Deploys.md"]);
    expect(await issueCodes()).toEqual({ "Leave policy.docx": "MODELS_UNAVAILABLE" });
    await promote(draft!);

    vi.mocked(env.INGESTION_WORKFLOW.create).mockRestore();
    const third = await queue();
    expect(await run(third)).toBe("succeeded");
    expect((await documents((await syncRow(third)).generation_id!))[1]!.body).toContain("thirty days");
    expect(await issueCodes()).toEqual({});
  });

  const ONBOARDING = "1OnboardingMarkdown";

  it.each<[string, string, () => unknown]>([
    ["time out in indexing", "TIMED_OUT", () => failIndexing({ "Leave policy.docx": "TIMED_OUT", "Engineering/Deploys.md": "TIMED_OUT" })],
    [
      "are listed but answered with not found",
      "DRIVE_UNAVAILABLE",
      () => (drive.before = (url) => (url.pathname.endsWith("/export") || url.pathname.endsWith(DEPLOYS) && url.searchParams.get("alt") === "media" ? driveError(404, "notFound") : null)),
    ],
  ])("goes on without two files that %s from the second check, and removes a deleted one", async (_case, code, breakBoth) => {
    drive.file(ONBOARDING, "Onboarding.md", "# Onboarding\n\nPair with a buddy.");
    const live = await synced();
    await editBoth();
    drive.items.delete(ONBOARDING);
    breakBoth();
    const first = await queue();
    expect(await run(first)).toBe("failed");
    const failed = await syncRow(first);
    expect(failed.error_code).toBe(code);
    expect(driveSyncErrorMessage(code, failed.error_item)).toContain("move it out of the folder");
    // Nothing changed but the record of the two.
    expect(await activeGenerationId(db())).toBe(live);
    expect(Object.keys(await issueCodes()).sort()).toEqual(["Engineering/Deploys.md", "Leave policy.docx"]);
    if (failed.generation_id) await claimDiscard(db(), failed.generation_id);
    const second = await queue();
    expect(await run(second)).toBe("succeeded");
    const sync = await syncRow(second);
    expect(sync.changes.map(({ kind, name }) => `${kind} ${name}`)).toEqual(["removed Onboarding.md"]);
    expect((await documents(sync.generation_id!)).map((row) => row.file_name)).toEqual(["Engineering/Deploys.md", "Leave policy.docx"]);
  });

  it.each([false, true])("carries on from a fetch step stored before the deploy with moved: %s", async (moved) => {
    await synced();
    // One file to fetch: the stored step skips the download, so its original is missing when the old answer is false.
    drive.file(DEPLOYS, "Deploys.md", "# Deploys\n\nDeploys go out on Thursdays.", { parent: SUBFOLDER });
    const id = await queue();
    const outcome = await run(id, (m) => m.mockStepResult({ name: "drive-fetch-1-0" }, { failed: [], moved }));
    expect(outcome).not.toBe("failed");
    // One that had moved is fetched again in the next round.
    if (moved) expect(await documents((await syncRow(id)).generation_id!)).toHaveLength(2);
  });

  it("says the folder keeps changing, and records nothing, when files don't come while it does", async () => {
    let edits = 0;
    drive.before = (url) => {
      if (url.pathname.endsWith("/export")) return driveError(404, "notFound");
      if (url.searchParams.get("alt") !== "media") return null;
      drive.file(DEPLOYS, "Deploys.md", `# Deploys\n\nEdit ${(edits += 1)}.`, { parent: SUBFOLDER });
      return driveError(404, "notFound");
    };
    const id = await queue();
    expect(await run(id)).toBe("failed");
    expect((await syncRow(id)).error_code).toBe("FOLDER_CHANGING");
    expect(await issueCodes()).toEqual({});
  });

  it.each<[string, () => Response]>([
    ["Drive lists but says isn't there", () => driveError(404, "notFound")],
    ["always arrives with other bytes than listed", () => new Response("something else")],
  ])("leaves out a file that %s, brings in the rest and keeps its live version", async (_case, answer) => {
    await synced();
    drive.file(DEPLOYS, "Deploys.md", "# Deploys\n\nDeploys go out on Thursdays.", { parent: SUBFOLDER });
    drive.file("1OnboardingMarkdown", "Onboarding.md", "# Onboarding\n\nPair with a buddy.");
    drive.before = (url) => (url.pathname.endsWith(DEPLOYS) && url.searchParams.get("alt") === "media" ? answer() : null);
    const id = await queue();
    expect(await run(id)).toBe("succeeded");
    const rows = await documents((await syncRow(id)).generation_id!);
    expect(rows.map((row) => row.file_name)).toEqual(["Engineering/Deploys.md", "Leave policy.docx", "Onboarding.md"]);
    expect(rows[0]!.body).toContain("Tuesdays");
    expect(await issueCodes()).toEqual({ "Engineering/Deploys.md": "NOT_DELIVERED" });
    expect(consoleLines.some((line) => line.includes("drive-file-fetch") && line.includes("NOT_DELIVERED"))).toBe(true);
  });
});

describe("PDFs an older reader read", () => {
  const LEASE = "1LeaseScanDocument";
  /** The test Worker has no vision model, so a page that's only an image can't be read. */
  const UNREADABLE = imagePdf(1);
  const readable = (text: string) => imagePdf(1, { caption: text });
  const TEXT = "The Toronto lease ends in June 2029.";
  const putLease = (content: Uint8Array) => drive.put({ id: LEASE, name: "Lease.pdf", mimeType: "application/pdf", parent: ROOT, content });
  const leaseIn = async (generationId: string) => (await documents(generationId)).find((row) => row.file_name === "Lease.pdf");

  /** A live PDF as an older reader left it. `now` is what today's reader finds in the same file. */
  async function liveLease(now: { body?: string; original?: Uint8Array } = {}): Promise<string> {
    putLease(readable(TEXT));
    const live = await synced();
    const { document_id: id, metadata } = (await leaseIn(live))!;
    expect(JSON.parse(metadata)).toMatchObject({ pdf_reader: PDF_READER });
    await env.CORPUS_DB.prepare("UPDATE document_catalog SET metadata = json_remove(metadata, '$.pdf_reader') WHERE document_id = ?").bind(id).run();
    if (now.body) await env.CORPUS_DB.prepare("UPDATE document_bodies SET body = ? WHERE document_id = ?").bind(now.body, id).run();
    if (now.original) await env.SOURCES.put(syncedObjectKey(folderId, JSON.parse(metadata).source_sha), now.original);
    return live;
  }
  const reads = async () => (await env.CORPUS_DB.prepare("SELECT file_id, reader, failed_tries FROM drive_pdf_reads").all()).results;

  it("brings in the text one missed with the next hourly check, without asking Drive for the file", async () => {
    await liveLease({ body: "Only the cover sheet." });
    const id = await queue();
    expect(await run(id)).toBe("succeeded");
    const { generation_id: generationId, changes } = await syncRow(id);
    const lease = (await leaseIn(generationId!))!;
    expect(lease.body).toContain(TEXT);
    // So the next check leaves it alone.
    expect(JSON.parse(lease.metadata)).toMatchObject({ pdf_reader: PDF_READER });
    expect(changes.map(({ kind, name }) => `${kind} ${name}`)).toEqual(["changed Lease.pdf"]);
    expect(drive.count("download") + drive.count("export")).toBe(0);
  });

  it("opens no draft for one that reads the same, and doesn't read it again", async () => {
    await liveLease();
    const id = await queue();
    expect(await run(id)).toBe("no_changes");
    expect((await syncRow(id)).generation_id).toBeNull();
    expect(await reads()).toEqual([{ file_id: LEASE, reader: PDF_READER, failed_tries: 0 }]);
  });

  /** Leaves today with `today` check runs, and the ones before them on the day before. */
  async function checkRuns(today: number): Promise<void> {
    await env.CORPUS_DB.prepare("UPDATE draft_checks SET started_at = started_at - ?").bind(24 * 60 * 60 * 1000).run();
    for (let index = 0; index < today; index += 1) {
      const id = `g-runs-${crypto.randomUUID()}`;
      await ensureDraftGeneration(db(), id);
      await env.CORPUS_DB.prepare("INSERT INTO draft_checks (generation_id, status, started_at) VALUES (?, 'passed', ?)").bind(id, Date.now()).run();
    }
  }

  it("still reads one again after 5 of the day's check runs", async () => {
    await liveLease({ body: "Only the cover sheet." });
    await checkRuns(5);
    const id = await queue();
    expect(await run(id)).toBe("succeeded");
    expect((await leaseIn((await syncRow(id)).generation_id!))!.body).toContain(TEXT);
  });

  it("reads one again after 6 on a company's own install, which has ten times the runs", async () => {
    const settings = env as unknown as Record<string, unknown>;
    const runtimeEnv = settings.RUNTIME_ENV;
    await liveLease({ body: "Only the cover sheet." });
    await checkRuns(6);
    try {
      Object.assign(settings, { RUNTIME_ENV: "production", MODELS: fakeAi() });
      expect(await run(await queue())).toBe("succeeded");
    } finally {
      delete settings.MODELS;
      settings.RUNTIME_ENV = runtimeEnv;
    }
  });

  it("leaves it for the next day after 6, so an admin's upload is checked at once", async () => {
    await liveLease({ body: "Only the cover sheet." });
    await checkRuns(6);
    const id = await queue();
    expect(await run(id)).toBe("no_changes");
    expect((await syncRow(id)).generation_id).toBeNull();
    const { draft, created } = await ensureOpenDraft(db(), { kind: "upload", createdBy: "admin-test" });
    expect(created).toBe(true);
    await env.CORPUS_DB.prepare("UPDATE drafts SET finalize_owner = 'upload' WHERE generation_id = ?").bind(draft.generationId).run();
    expect(await reserveCheckRun(db(), draft.generationId, "upload")).toBe("started");
    // The next day it's read.
    await env.CORPUS_DB.prepare("UPDATE drafts SET closed_at = 1 WHERE generation_id = ?").bind(draft.generationId).run();
    await checkRuns(0);
    expect(await run(await queue())).toBe("succeeded");
  });

  it("brings in the folder's own changes after 6, and keeps why a waiting one failed before", async () => {
    putLease(UNREADABLE);
    await synced();
    await env.CORPUS_DB.prepare("UPDATE drive_pdf_reads SET reader = reader - 1").run();
    const [issue] = await driveFileIssues(db(), folderId);
    await env.SOURCES.put(syncedObjectKey(folderId, issue!.version), readable(TEXT));
    await checkRuns(6);
    drive.file(DEPLOYS, "Deploys.md", "# Deploys\n\nDeploys go out on Thursdays.", { parent: SUBFOLDER });
    const id = await queue();
    expect(await run(id)).toBe("succeeded");
    expect((await syncRow(id)).changes.map(({ kind, name }) => `${kind} ${name}`)).toEqual(["changed Engineering/Deploys.md"]);
    expect(await issueCodes()).toEqual({ "Lease.pdf": "NO_TEXT" });
  });

  it("brings in one that failed before, by itself", async () => {
    putLease(UNREADABLE);
    await synced();
    expect(await issueCodes()).toEqual({ "Lease.pdf": "NO_TEXT" });
    // An older reader's failure, of a file today's can read.
    await env.CORPUS_DB.prepare("UPDATE drive_pdf_reads SET reader = reader - 1").run();
    const [issue] = await driveFileIssues(db(), folderId);
    await env.SOURCES.put(syncedObjectKey(folderId, issue!.version), readable(TEXT));
    const id = await queue();
    expect(await run(id)).toBe("succeeded");
    expect((await leaseIn((await syncRow(id)).generation_id!))!.body).toContain(TEXT);
    expect(await issueCodes()).toEqual({});
  });

  it("keeps a live one that can't be read any more, without a draft, and says why", async () => {
    const live = await liveLease({ original: UNREADABLE });
    const id = await queue();
    expect(await run(id)).toBe("no_changes");
    expect((await syncRow(id)).generation_id).toBeNull();
    expect(await issueCodes()).toEqual({ "Lease.pdf": "NO_TEXT" });
    expect(await activeGenerationId(db())).toBe(live);
    expect((await leaseIn(live))!.body).toContain(TEXT);
  });

  it.each<[string, () => Promise<unknown>]>([
    ["can't be read any more", () => liveLease({ original: UNREADABLE })],
    ["has a new version that can't be read", async () => {
      await liveLease();
      putLease(UNREADABLE);
    }],
  ])("moves one that %s to the folder's new readers with the readable ones, and publishes it by itself", async (_case, setUp) => {
    await setUp();
    let folder = (await getDriveFolder(db(), folderId))!;
    await setDriveAutoPublish(db(), { id: folderId, expectedRevision: folder.revision, on: true, by: BY });
    folder = (await getDriveFolder(db(), folderId))!;
    expect(await setDriveReaders(db(), { id: folderId, expectedRevision: folder.revision, acl: HR, by: BY })).toBe("updated");
    const id = await queue();
    expect(await run(id)).toBe("succeeded");
    const { generation_id: generationId, changes } = await syncRow(id);
    expect(changes).toContainEqual(expect.objectContaining({ kind: "changed", name: "Lease.pdf" }));
    // The draft's own checks ran after the reader change, and found no leak.
    const checks = await vi.waitFor(
      async () => {
        const row = await env.CORPUS_DB.prepare("SELECT status, acl_leaks FROM draft_checks WHERE generation_id = ?").bind(generationId).first();
        expect(row?.status ?? "running").not.toBe("running");
        return row!;
      },
      { timeout: 15_000 },
    );
    expect(checks.acl_leaks).toBe(0);
    await passChecks(generationId!);
    expect(await autoPromoteDraft(db(), generationId!)).toBe(true);
    // Every live chunk of the folder, the unreadable file's old text included: only HR reads any of it.
    expect((await leaseIn(generationId!))!.body).toContain(TEXT);
    const readable = async (department: string) =>
      (
        await env.CORPUS_DB.prepare(
          `SELECT DISTINCT k.file_name FROM chunks c JOIN document_catalog k ON k.document_id = c.document_id AND k.generation_id = c.generation_id
           JOIN documents d ON d.id = c.document_id
           WHERE c.generation_id = ? AND d.source_id = ? AND c.allowed_departments = ? AND k.allowed_departments = c.allowed_departments
           ORDER BY k.file_name`,
        )
          .bind(await activeGenerationId(db()), sourceId, JSON.stringify([department]))
          .all<{ file_name: string }>()
      ).results.map((row) => row.file_name);
    expect(await readable("engineering")).toEqual([]);
    expect(await readable("hr")).toEqual(["Engineering/Deploys.md", "Lease.pdf", "Leave policy.docx"]);
    expect(await issueCodes()).toEqual({ "Lease.pdf": "NO_TEXT" });
  });

  it("reads an old one again only once no file from a chat is held, and lets no new one in meanwhile", async () => {
    await liveLease({ original: UNREADABLE });
    const release = (await holdForArrival(1, { waitMs: 0, holdMs: 60_000 }))!;
    let isDone = false;
    // Nothing else changed, so the second read is the only one of this sync.
    const sync = run(await queue()).then((outcome) => ((isDone = true), outcome));
    await vi.waitFor(async () => {
      const turn = await holdForReading({ waitMs: 0, holdMs: 1_000 });
      turn?.();
      expect(turn).toBeNull();
    }, { timeout: 15_000, interval: 20 });
    expect(isDone).toBe(false);
    release();
    expect(await sync).toBe("no_changes");
    expect(await issueCodes()).toEqual({ "Lease.pdf": "NO_TEXT" });
  });

  it("keeps a live one whose new version has no text, under the same readers", async () => {
    await liveLease();
    putLease(UNREADABLE);
    expect(await run(await queue())).toBe("no_changes");
    expect((await leaseIn((await activeGenerationId(db()))!))!.body).toContain(TEXT);
    expect(await issueCodes()).toEqual({ "Lease.pdf": "NO_TEXT" });
  });

  it.each([
    ["one can't be read this time", 1],
    ["half its time is used up", 0],
  ])("doesn't hold up the folder's own changes when %s", async (_case, tries) => {
    await liveLease();
    drive.items.delete(DEPLOYS);
    const id = await queue();
    if (tries === 0) await env.CORPUS_DB.prepare("UPDATE drive_syncs SET deadline_at = ? WHERE id = ?").bind(Date.now() + 30 * 60_000, id).run();
    const readFile = vi.fn(() => Promise.reject(new Error("vision model returned no text")));
    const host: DriveSyncHost = {
      db: db(),
      sources: env.SOURCES,
      serviceAccountKey: key,
      runtimeEnv: "staging",
      readFile,
      removeDocument: async () => {},
      finalizeDraft: async () => {},
      workflow: { create: async () => env.CORPUS_DB.prepare("UPDATE drafts SET base_copied_at = 1 WHERE closed_at IS NULL").run() },
    };
    const step = {
      sleep: async () => {},
      do: async (_name: string, _config: unknown, work: (ctx: { attempt: number }) => Promise<unknown>) => work({ attempt: 1 }),
    };
    expect(await runDriveSyncJob(host, step as never, id, "test")).toBe("succeeded");
    expect((await syncRow(id)).changes.map(({ kind, name }) => `${kind} ${name}`)).toEqual(["removed Engineering/Deploys.md"]);
    // The try is counted, and one it had no time for isn't a try.
    expect(await reads()).toEqual(tries ? [{ file_id: LEASE, reader: PDF_READER, failed_tries: 1 }] : []);
    expect(readFile).toHaveBeenCalledTimes(tries);
    // A read that failed is in the log.
    const logged = consoleLines.filter((line) => line.includes("drive-reread"));
    expect(logged).toHaveLength(tries);
    // It names the part that failed, and nothing of the file or the error's words.
    if (tries) expect(logged[0]).toContain('"operation":"drive-reread-read"');
    expect(consoleLines.join("\n")).not.toContain("vision model");
  });

  it("reads one again only in the last round while another file doesn't come", async () => {
    await liveLease({ body: "Only the cover sheet." });
    drive.file(DEPLOYS, "Deploys.md", "# Deploys\n\nDeploys go out on Thursdays.", { parent: SUBFOLDER });
    drive.before = (url) => (url.pathname.endsWith(DEPLOYS) && url.searchParams.get("alt") === "media" ? driveError(404, "notFound") : null);
    const names: string[] = [];
    const host: DriveSyncHost = {
      db: db(),
      sources: env.SOURCES,
      serviceAccountKey: key,
      readFile: async () => ({ text: TEXT }),
      removeDocument: async () => {},
      finalizeDraft: async () => {},
      workflow: {
        create: async () =>
          env.CORPUS_DB.batch([
            env.CORPUS_DB.prepare("UPDATE drafts SET base_copied_at = 1 WHERE closed_at IS NULL"),
            env.CORPUS_DB.prepare("UPDATE upload_files SET stage = 'ready' WHERE stage <> 'ready'"),
          ]),
      },
    };
    const step = {
      sleep: async () => {},
      do: async (name: string, _config: unknown, work: (ctx: { attempt: number }) => Promise<unknown>) => (names.push(name), work({ attempt: 1 })),
    };
    expect(await runDriveSyncJob(host, step as never, await queue(), "test")).toBe("succeeded");
    expect(names.filter((name) => name.startsWith("drive-reread"))).toEqual(["drive-reread-3-0"]);
  });

  it("counts no try for one whose file Drive didn't deliver", async () => {
    const live = await liveLease();
    const { metadata } = (await leaseIn(live))!;
    await env.SOURCES.delete(syncedObjectKey(folderId, JSON.parse(metadata).source_sha));
    drive.before = (url) => (url.pathname.endsWith(LEASE) && url.searchParams.get("alt") === "media" ? driveError(404, "notFound") : null);
    expect(await run(await queue())).toBe("no_changes");
    expect(await issueCodes()).toEqual({ "Lease.pdf": "NOT_DELIVERED" });
    expect(await reads()).toEqual([]);
  });

  it("counts a failed try once per sync, stops after three, and starts over for a new version or once it was read", async () => {
    const attempt = (syncId: string, version = "v1") => recordFailedPdfTry(db(), { syncId, folderId, file: { fileId: LEASE, version } });
    const tries = async () => (await drivePdfReads(db(), folderId)).map(({ failedTries }) => failedTries);
    await attempt("ds-1");
    await attempt("ds-1");
    expect(await tries()).toEqual([1]);
    await attempt("ds-2");
    await attempt("ds-3");
    expect(await tries()).toEqual([MAX_REREAD_TRIES]);
    await attempt("ds-4", "v2");
    expect(await tries()).toEqual([1]);
    const syncId = await queue();
    await recordDriveResult(db(), { syncId, folderId, changes: [], issues: [], read: [{ fileId: LEASE, version: "v2" }] });
    await attempt("ds-5", "v2");
    expect(await tries()).toEqual([0]);
  });

  it("stops reading one that keeps failing after three syncs, and leaves it live", async () => {
    const live = await liveLease();
    const readFile = vi.fn(() => Promise.reject(new Error("vision model returned no text")));
    const host = { db: db(), sources: env.SOURCES, serviceAccountKey: key, readFile } as unknown as DriveSyncHost;
    const step = {
      sleep: async () => {},
      do: async (_name: string, _config: unknown, work: (ctx: { attempt: number }) => Promise<unknown>) => work({ attempt: 1 }),
    };
    for (let hour = 0; hour < MAX_REREAD_TRIES + 2; hour += 1) {
      expect(await runDriveSyncJob(host, step as never, await queue(), "test")).toBe("no_changes");
    }
    expect(readFile).toHaveBeenCalledTimes(MAX_REREAD_TRIES);
    expect(await activeGenerationId(db())).toBe(live);
  });
});

describe("publishing without a click", () => {
  /** A finished sync's draft with every check passed, and publishing on. */
  async function readyDraft(): Promise<string> {
    const folder = (await getDriveFolder(db(), folderId))!;
    await setDriveAutoPublish(db(), { id: folderId, expectedRevision: folder.revision, on: true, by: BY });
    const id = await queue();
    expect(await run(id)).toBe("succeeded");
    const generationId = (await syncRow(id)).generation_id!;
    await passChecks(generationId);
    return generationId;
  }

  it("makes the sync's own draft live and records it as the sync's, under the admin who turned it on", async () => {
    const generationId = await readyDraft();
    expect(await autoPromoteDraft(db(), generationId)).toBe(true);
    // A retried step finds it done and changes nothing.
    expect(await autoPromoteDraft(db(), generationId)).toBe(true);
    expect(await activeGenerationId(db())).toBe(generationId);
    expect(await getOpenDraft(db())).toBeNull();
    const audit = await env.CORPUS_DB.prepare("SELECT admin_principal_id, after_json FROM admin_audit WHERE action = 'generation.auto_promote'").all<{
      admin_principal_id: string;
      after_json: string;
    }>();
    expect(audit.results).toHaveLength(1);
    expect(audit.results[0]!.admin_principal_id).toBe("admin-test");
    expect(JSON.parse(audit.results[0]!.after_json)).toMatchObject({ generationId, folder: "Brightwell handbook" });
  });

  it("runs as part of the sync's checks, and only once they pass", async () => {
    const folder = (await getDriveFolder(db(), folderId))!;
    await setDriveAutoPublish(db(), { id: folderId, expectedRevision: folder.revision, on: true, by: BY });
    const live = await activeGenerationId(db());
    const id = await queue();
    await run(id);
    // The test Worker has no index, so the draft's own checks can't pass.
    expect(await activeGenerationId(db())).toBe(live);
    expect((await getOpenDraft(db()))?.generationId).toBe((await syncRow(id)).generation_id);
  });

  const sql = (statement: string) => (generationId: string) =>
    env.CORPUS_DB.prepare(statement.replaceAll(":g", `'${generationId}'`)).run().then(() => undefined);
  it.each<[string, (generationId: string) => Promise<unknown>]>([
    ["publishing is off", async () => {
      const folder = (await getDriveFolder(db(), folderId))!;
      await setDriveAutoPublish(db(), { id: folderId, expectedRevision: folder.revision, on: false, by: BY });
    }],
    ["the admin who turned it on isn't one any more", sql("UPDATE drive_folders SET auto_publish_stopped = 1")],
    ["the folder is paused", () => setDriveFolderState(db(), { id: folderId, action: "pause", by: BY })],
    ["the readers were changed since", async () => {
      const folder = (await getDriveFolder(db(), folderId))!;
      expect(await setDriveReaders(db(), { id: folderId, expectedRevision: folder.revision, acl: HR as UploadAcl, by: BY })).toBe("updated");
    }],
    ["an upload joined the draft", sql(`INSERT INTO upload_batches (id, generation_id, created_by, access_scope, idempotency_key, created_at)
      VALUES ('ub-other', :g, 'someone', 'public', 'k-other', 1)`)],
    ["an admin changed a document in the draft", sql(`INSERT INTO draft_actions (id, generation_id, kind, document_id, status, requested_by, created_at)
      VALUES ('da-other', :g, 'remove', 'base-salary', 'pending', 'someone', 1)`)],
    ["an admin gave a document in the draft other readers", sql(`INSERT INTO draft_actions (id, generation_id, kind, document_id, access_scope,
        allowed_roles, allowed_departments, status, requested_by, created_at, finished_at)
      SELECT 'da-other', :g, 'readers', value ->> 'documentId', 'public', '[]', '[]', 'done', 'someone', 1, 2
      FROM drive_syncs, json_each(changes_json) WHERE generation_id = :g LIMIT 1`)],
    ["a check failed", sql("UPDATE draft_checks SET status = 'failed', error_code = 'RECALL_LOW' WHERE generation_id = :g")],
    ["the index wasn't reconciled", sql("UPDATE draft_checks SET reconciled = 0 WHERE generation_id = :g")],
    ["a document leaked", sql("UPDATE draft_checks SET acl_leaks = 1 WHERE generation_id = :g")],
    ["leaks were never counted", sql("UPDATE draft_checks SET acl_leaks = NULL WHERE generation_id = :g")],
    ["the draft was discarded", (generationId) => claimDiscard(db(), generationId)],
    ["the live documents moved on", async () => {
      const other = await seedCorpusDocuments({ db: db(), documents: ACTIVE_DOCUMENTS });
      await promoteGeneration(db(), other.generationId);
    }],
  ])("waits for a click when %s", async (_case, change) => {
    const generationId = await readyDraft();
    await change(generationId);
    const live = await activeGenerationId(db());
    expect(await autoPromoteDraft(db(), generationId)).toBe(false);
    expect(await activeGenerationId(db())).toBe(live);
    expect(live).not.toBe(generationId);
  });

  it("still publishes the removal of a text file its owner emptied", async () => {
    await synced();
    drive.file(DEPLOYS, "Deploys.md", "", { parent: SUBFOLDER });
    expect(await autoPromoteDraft(db(), await readyDraft())).toBe(true);
  });

  it("doesn't undo a rollback: the next draft waits for a click", async () => {
    const before = (await activeGenerationId(db()))!;
    const generationId = await readyDraft();
    expect(await autoPromoteDraft(db(), generationId)).toBe(true);
    await rollbackGeneration(db(), before, Date.now() + 1, BY);
    const id = await queue();
    expect(await run(id)).toBe("succeeded");
    const next = (await syncRow(id)).generation_id!;
    await passChecks(next);
    expect(await autoPromoteDraft(db(), next)).toBe(false);
    expect(await activeGenerationId(db())).toBe(before);
  });
});

