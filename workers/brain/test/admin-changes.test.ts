import { env } from "cloudflare:workers";
import { beforeAll, beforeEach, describe, expect, it } from "vitest";

import { adminChangeSentence } from "../../../src/lib/admin-change-sentence";
import type { AdminChangesResponse } from "../../../src/lib/contracts/admin-changes";
import { promoteGeneration } from "../../../src/lib/store/corpus-d1";
import { seedCorpusDocuments } from "../../../src/lib/store/corpus-seed";
import { call, personaCookies } from "./admin-helpers";
import { CORPUS_DOCUMENTS, seedCorpus, seedSessionUser, type PersonaId } from "./seed";

type Database = typeof env.CORPUS_DB;
type Row = { action: string; target?: [type: string, id: string]; by?: string; before?: unknown; after?: unknown; at?: number; id?: string };

let cookies: Record<PersonaId, string>;
let generationId: string;
let serial = 0;

async function audit(db: Database, row: Row): Promise<void> {
  serial += 1;
  const [type, id] = row.target ?? ["draft", "none"];
  await db
    .prepare(
      `INSERT INTO admin_audit (id, admin_principal_id, action, target_type, target_id, before_json, after_json, request_id, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, 'req', ?)`,
    )
    .bind(
      row.id ?? `aa-${String(serial).padStart(6, "0")}`,
      row.by ?? "member-jordan",
      row.action,
      type,
      id,
      JSON.stringify(row.before ?? null),
      JSON.stringify(row.after ?? null),
      row.at ?? serial,
    )
    .run();
}

async function changes(query = "", overrides = {}): Promise<AdminChangesResponse> {
  const response = await call(`/admin/changes${query}`, cookies["member-jordan"], overrides);
  expect(response.status).toBe(200);
  expect(response.headers.get("cache-control")).toBe("no-store");
  return (await response.json()) as AdminChangesResponse;
}

const sentences = async (query = "") => (await changes(query)).changes.map(adminChangeSentence);

/** A whole new corpus made live, with some documents changed or left out. */
async function promoteCorpus(edit: (documents: typeof CORPUS_DOCUMENTS) => typeof CORPUS_DOCUMENTS): Promise<string> {
  const { generationId: next } = await seedCorpusDocuments({ db: env.CORPUS_DB, documents: edit(CORPUS_DOCUMENTS) });
  await promoteGeneration(env.CORPUS_DB, next);
  return next;
}

beforeAll(async () => {
  cookies = await personaCookies();
  generationId = (await seedCorpus()).generationId;
});

beforeEach(async () => {
  await env.CORPUS_DB.prepare("DELETE FROM admin_audit").run();
  await env.OPERATIONS_DB.prepare("DELETE FROM admin_audit").run();
});

describe("GET /admin/changes", () => {
  it("pages both databases as one list, newest first, with no row skipped or repeated when times are shared", async () => {
    const expected: Array<{ id: string; at: number }> = [];
    // 120 rows over 6 times, so every time is shared by both databases and by a page's edge.
    for (let index = 0; index < 120; index += 1) {
      const row = { id: `aa-${String((index * 77) % 120).padStart(3, "0")}`, at: 1000 + Math.floor(index / 20) };
      expected.push(row);
      await audit(index % 3 === 0 ? env.OPERATIONS_DB : env.CORPUS_DB, { action: "draft.reindex", ...row });
    }
    expected.sort((a, b) => b.at - a.at || (a.id < b.id ? 1 : -1));
    const seen: string[] = [];
    const sizes: number[] = [];
    let cursor: string | null = null;
    do {
      const page: AdminChangesResponse = await changes(cursor ? `?cursor=${encodeURIComponent(cursor)}` : "");
      seen.push(...page.changes.map((change) => change.id));
      sizes.push(page.changes.length);
      cursor = page.nextCursor;
    } while (cursor);
    expect(seen).toEqual(expected.map((row) => row.id));
    expect(sizes).toEqual([50, 50, 20]);
  });

  it("filters by kind, and shows an action it doesn't know only under All", async () => {
    await audit(env.CORPUS_DB, { action: "draft.reindex" });
    await audit(env.CORPUS_DB, { action: "drive.pause", target: ["drive_folder", "df-1"], after: { folder: "HR policies" } });
    await audit(env.OPERATIONS_DB, { action: "document_request.resolve", target: ["document_request", "dr-1"], before: { ids: ["dr-1"] }, after: { status: "declined" } });
    await audit(env.OPERATIONS_DB, { action: "person.remove", target: ["person", "member-priya"] });
    await audit(env.OPERATIONS_DB, { action: "billing.upgrade", target: ["plan", "secret-plan"], after: { plan: "secret-plan" } });
    const actions = async (query: string) => (await changes(query)).changes.map((change) => change.action);
    expect(await actions("?kind=documents")).toEqual(["document_request.resolve", "draft.reindex"]);
    expect(await actions("?kind=people")).toEqual(["person.remove"]);
    expect(await actions("?kind=settings")).toEqual(["drive.pause"]);
    const all = await changes();
    expect(all.changes).toHaveLength(5);
    expect(all.changes[0]).toEqual({ id: expect.any(String), at: expect.any(Number), actor: "Jordan Ellis", action: "billing.upgrade", target: null, details: {} });
  });

  it("matches a person as the one who made a change or the one it was about, and offers only people in the log", async () => {
    await seedSessionUser({ id: "member-lee", email: "lee@brightwell.example", name: "Lee Park", roles: ["standard"], departments: ["sales"] });
    await audit(env.CORPUS_DB, { action: "draft.reindex", by: "member-maya" });
    await audit(env.OPERATIONS_DB, { action: "person.role", target: ["person", "member-maya"], after: { role: "admin" } });
    await audit(env.OPERATIONS_DB, { action: "invite.create", target: ["invite", "i-1"], after: { email: "lee@brightwell.example", role: "standard", department: "sales" } });
    await audit(env.OPERATIONS_DB, { action: "invite.revoke", target: ["invite", "i-2"], before: { email: "gone@brightwell.example" } });
    expect(await sentences("?person=member-maya")).toEqual(["Jordan Ellis changed Maya Chen's role to admin", "Maya Chen started a re-index"]);
    expect(await sentences("?person=member-lee")).toEqual(["Jordan Ellis invited lee@brightwell.example as Standard in Sales"]);
    expect(await sentences("?person=member-maya&kind=people")).toHaveLength(1);
    expect(await sentences("?person=member-priya")).toEqual([]);
    expect((await changes("?person=member-priya")).people).toEqual([
      { id: "member-jordan", name: "Jordan Ellis" },
      { id: "member-lee", name: "Lee Park" },
      { id: "member-maya", name: "Maya Chen" },
    ]);
  });

  it.each(["?kind=secrets", "?person=../x", "?cursor=abc", "?cursor=1~", "?kind=people&cursor=-1~aa-1"])("%s is a 400", async (query) => {
    expect((await call(`/admin/changes${query}`, cookies["member-jordan"])).status).toBe(400);
  });

  it("shows in the demo, empty", async () => {
    expect(await changes("", { DEMO_MODE: "true" })).toEqual({ changes: [], people: [], nextCursor: null });
  });
});

describe("documents this admin can't read", () => {
  // Jordan reads what everyone reads, and Operations.
  const HIDDEN = ["doc-finance-policy", "doc-private-maya", "doc-never-indexed"];

  it("are never named, in a single change, an upload or a draft, and no stored value comes with them", async () => {
    for (const id of ["doc-ops-vendors", ...HIDDEN]) {
      await audit(env.CORPUS_DB, { action: "document.remove", target: ["document", id], after: { removed: true, canary: "raw-canary" } });
    }
    await audit(env.CORPUS_DB, {
      action: "upload.create",
      target: ["upload", "ub-1"],
      after: { files: ["doc-ops-vendors", ...HIDDEN].map((documentId) => ({ documentId, name: `stored-name-of-${documentId}` })) },
    });
    const response = await call("/admin/changes", cookies["member-jordan"]);
    const body = await response.text();
    expect((JSON.parse(body) as AdminChangesResponse).changes.map(adminChangeSentence)).toEqual([
      "Jordan Ellis uploaded 4 documents: Vendor List and 3 more",
      ...HIDDEN.map(() => "Jordan Ellis deleted a document in a draft"),
      "Jordan Ellis deleted Vendor List in a draft",
    ]);
    expect(body).not.toMatch(/Budget Approval|Maya Private|stored-name|raw-canary|doc-/);
  });

  it("follow the newest catalog row: narrowed readers hide the title, a removed document keeps its last readers", async () => {
    const targets = ["doc-public-handbook", "doc-finance-policy", "doc-ops-vendors", "doc-support-playbook"];
    for (const id of targets) {
      await audit(env.CORPUS_DB, { action: "document.remove", target: ["document", id] });
    }
    const titles = async () => (await changes()).changes.map((change) => change.target).reverse();
    expect(await titles()).toEqual(["Employee Handbook", null, "Vendor List", null]);

    // The handbook narrows to Finance, the budget policy opens to everyone, and two documents go.
    const next = await promoteCorpus((documents) =>
      documents
        .filter((item) => item.documentId !== "doc-ops-vendors" && item.documentId !== "doc-support-playbook")
        .map((item) => {
          if (item.documentId === "doc-public-handbook") return { ...item, accessScope: "department" as const, allowedDepartments: ["finance"] };
          if (item.documentId === "doc-finance-policy") return { ...item, accessScope: "public" as const, allowedRoles: [] };
          return item;
        }),
    );
    try {
      expect(await titles()).toEqual([null, "Budget Approval Policy", "Vendor List", null]);
      // A draft that would open the handbook again doesn't, until it's live.
      await seedCorpusDocuments({ db: env.CORPUS_DB, documents: CORPUS_DOCUMENTS });
      expect((await titles())[0]).toBeNull();
    } finally {
      await env.CORPUS_DB.batch([
        env.CORPUS_DB.prepare("UPDATE corpus_state SET active_generation_id = ? WHERE singleton = 1").bind(generationId),
        env.CORPUS_DB.prepare("UPDATE corpus_generations SET state = 'archived' WHERE id = ?").bind(next),
        env.CORPUS_DB.prepare("UPDATE corpus_generations SET state = 'active' WHERE id = ?").bind(generationId),
      ]);
    }
  });

  it("a deleted document whose versions were all emptied keeps its name, for whoever its last readers let in", async () => {
    const removed = async (title: string | undefined, readers: Record<string, unknown>, id = `doc-gone-${serial}`) =>
      audit(env.CORPUS_DB, {
        action: "document.remove",
        target: ["document", id],
        before: { title, allowedRoles: [], allowedDepartments: [], ...readers },
        after: { removed: true },
      });
    await removed("Parking Rules", { accessScope: "public" });
    await removed("Vendor Terms", { accessScope: "department", allowedDepartments: ["finance", "operations"] });
    await removed("Audit Plan", { accessScope: "department", allowedDepartments: ["finance"] });
    await removed("Pay Bands", { accessScope: "role", allowedRoles: ["director"] });
    await removed("Private Note", { accessScope: "private" });
    // Logged before titles were stored, and one with no readers at all.
    await removed(undefined, { accessScope: "public" });
    await removed("No Readers", {});
    // A whole version still has this one, and says Jordan can't read it.
    await removed("Budget Approval Policy", { accessScope: "public" }, "doc-finance-policy");
    const titles = async () => (await changes()).changes.map((change) => change.target).reverse();
    expect(await titles()).toEqual(["Parking Rules", "Vendor Terms", null, null, null, null, null, null]);

    // An emptied version that kept its catalog row for a chat doesn't count as one that has it.
    await env.CORPUS_DB.prepare("DELETE FROM admin_audit").run();
    await env.CORPUS_DB.batch([
      env.CORPUS_DB.prepare("INSERT INTO corpus_generations (id, state, created_at, updated_at, emptying_since) VALUES ('g-emptied', 'archived', 1, 1, 1)"),
      env.CORPUS_DB.prepare(
        `INSERT INTO document_catalog (document_id, generation_id, title, access_scope, chunk_count, file_name, updated_at)
         VALUES ('doc-cited-once', 'g-emptied', 'Travel Rules', 'public', 1, 'travel.md', 1)`,
      ),
    ]);
    await removed("Travel Rules", { accessScope: "public" }, "doc-cited-once");
    expect(await titles()).toEqual(["Travel Rules"]);
  });

  it("document requests are only counted: the question isn't shown", async () => {
    await env.OPERATIONS_DB.prepare(
      `INSERT INTO document_requests (id, principal_id, question, question_normalized, status, created_at)
       VALUES ('dr-secret', 'member-maya', 'Am I being laid off?', 'am i being laid off?', 'open', 1)`,
    ).run();
    await audit(env.OPERATIONS_DB, {
      action: "document_request.resolve",
      target: ["document_request", "dr-secret"],
      before: { status: "open", ids: ["dr-secret", "dr-2"] },
      after: { status: "answered" },
    });
    const page = await changes();
    expect(page.changes.map(adminChangeSentence)).toEqual(["Jordan Ellis marked 2 document requests as answered"]);
    expect(JSON.stringify(page)).not.toMatch(/laid off|dr-secret/);
    expect(page.people.map((person) => person.id)).toEqual(["member-jordan"]);
  });
});

describe("what a draft held", () => {
  const ACL = "'public', '[]', '[]'";

  async function draft(id: string, statements: string[] = []): Promise<void> {
    await env.CORPUS_DB.batch(
      [
        `INSERT INTO corpus_generations (id, state, embedding_model, embedding_dimensions, created_at, updated_at) VALUES ('${id}', 'archived', 'm', 1024, 1, 1)`,
        `INSERT INTO drafts (generation_id, kind, base_generation_id, created_by, closed_at, created_at) VALUES ('${id}', 'upload', '${generationId}', 'member-jordan', 2, 1)`,
        ...statements,
      ].map((sql) => env.CORPUS_DB.prepare(sql)),
    );
  }

  it("a Drive sync's draft gives the folder, every count and only readable names, and an automatic publish names who turned it on", async () => {
    const recorded = [
      { kind: "changed", documentId: "doc-ops-vendors", name: "Vendor List (new name in a hidden draft)" },
      { kind: "removed", documentId: "doc-finance-policy", name: "Budget.docx" },
      { kind: "added", documentId: "doc-new", name: "Salaries.docx" },
    ];
    await draft("g-drive", [
      `INSERT INTO sources (id, kind, display_name, config_json, created_at) VALUES ('src-drive', 'http', 'HR policies', '{"provider":"google-drive"}', 1)`,
      `INSERT INTO drive_folders (id, source_id, folder_id, name, access_scope, state, next_sync_at, created_by, updated_by, created_at, updated_at)
       VALUES ('df-1', 'src-drive', 'folder-1', 'HR policies', 'public', 'connected', 1, 'member-jordan', 'member-jordan', 1, 1)`,
      `INSERT INTO drive_syncs (id, drive_folder_id, idempotency_key, trigger_kind, status, access_scope, generation_id, changes_json, requested_by, deadline_at, created_at, updated_at, finished_at)
       VALUES ('ds-1', 'df-1', 'k-1', 'schedule', 'succeeded', 'public', 'g-drive', '${JSON.stringify(recorded)}', 'member-jordan', 9, 1, 1, 2)`,
      // The file row the sync itself wrote for a document it already counted.
      `INSERT INTO upload_batches (id, generation_id, created_by, access_scope, allowed_roles, allowed_departments, idempotency_key, created_at) VALUES ('ub-drive', 'g-drive', 'member-jordan', ${ACL}, 'k-drive', 1)`,
      `INSERT INTO upload_files (id, batch_id, file_name, byte_size, document_id, stage, created_at, updated_at) VALUES ('uf-drive', 'ub-drive', 'Salaries.docx', 1, 'doc-new', 'ready', 1, 1)`,
    ]);
    const held = "from HR policies: 1 added, 1 changed, 1 removed (Vendor List and 2 more)";
    await audit(env.CORPUS_DB, { action: "generation.promote", target: ["generation", "g-drive"], after: { generationId: "g-drive" } });
    await audit(env.CORPUS_DB, { action: "draft.discard", target: ["draft", "g-drive"], after: { discarded: true } });
    await audit(env.CORPUS_DB, { action: "generation.auto_promote", target: ["generation", "g-drive"], after: { generationId: "g-drive" }, by: "member-maya" });
    expect(await sentences()).toEqual([
      `Drive sync published changes ${held}. Maya Chen turned this on.`,
      `Jordan Ellis discarded a draft ${held}`,
      `Jordan Ellis promoted a draft ${held}`,
    ]);
    expect(JSON.stringify(await changes())).not.toMatch(/Salaries|Budget|hidden draft/);
  });

  it("an upload draft gives its files, deletions and reader changes, leaving out a file that failed", async () => {
    await draft("g-upload", [
      `INSERT INTO upload_batches (id, generation_id, created_by, access_scope, allowed_roles, allowed_departments, idempotency_key, created_at) VALUES ('ub-up', 'g-upload', 'member-jordan', ${ACL}, 'k-up', 1)`,
      ...[
        ["uf-1", "doc-public-security", "'ready', NULL"],
        ["uf-2", "doc-brand-new", "'ready', NULL"],
        ["uf-3", "doc-broken", "'failed', 'CORRUPT_FILE'"],
      ].map(
        ([id, documentId, stage]) =>
          `INSERT INTO upload_files (id, batch_id, file_name, byte_size, document_id, stage, error_code, created_at, updated_at) VALUES ('${id}', 'ub-up', 'f', 1, '${documentId}', ${stage}, 1, 1)`,
      ),
      `INSERT INTO draft_actions (id, generation_id, kind, document_id, status, requested_by, created_at, finished_at) VALUES ('da-1', 'g-upload', 'remove', 'doc-ops-vendors', 'done', 'member-jordan', 1, 2)`,
    ]);
    await audit(env.CORPUS_DB, { action: "generation.promote", target: ["generation", "g-upload"], after: { generationId: "g-upload" } });
    const [sentence] = await sentences();
    expect(sentence).toMatch(/^Jordan Ellis promoted a draft: 1 added, 1 changed, 1 removed \((Security Basics, Vendor List|Vendor List, Security Basics) and 1 more\)$/);

    // The version it was built on was emptied since, and noted which files it had: the counts stay.
    await env.CORPUS_DB.batch([
      env.CORPUS_DB.prepare("UPDATE upload_files SET in_base = (document_id = 'doc-public-security') WHERE batch_id = 'ub-up'"),
      env.CORPUS_DB.prepare("INSERT INTO corpus_generations (id, state, created_at, updated_at, emptying_since) VALUES ('g-gone', 'archived', 1, 1, 2)"),
      env.CORPUS_DB.prepare("UPDATE drafts SET base_generation_id = 'g-gone' WHERE generation_id = 'g-upload'"),
    ]);
    expect(await sentences()).toEqual([sentence]);
  });
});

describe("details", () => {
  it("say only what a change changed", async () => {
    const readers = { accessScope: "department", allowedRoles: [], allowedDepartments: ["operations"] };
    await audit(env.CORPUS_DB, {
      action: "document.readers",
      target: ["document", "doc-ops-vendors"],
      before: { ...readers, effectiveDate: null, reviewBy: null },
      after: { readers, dates: { effectiveDate: "2026-01-01", reviewBy: null } },
    });
    const github = { repository: "brightwell/handbook", branch: "main", pathPrefix: "docs", readers };
    await audit(env.CORPUS_DB, { action: "github.edit", target: ["github", "gh"], before: github, after: { ...github, branch: "release" } });
    await audit(env.OPERATIONS_DB, {
      action: "workspace.rename",
      target: ["workspace", "workspace"],
      before: { companyName: "Brightwell", productName: "Useful Brain" },
      after: { companyName: "Acme", productName: "Useful Brain" },
    });
    await audit(env.OPERATIONS_DB, { action: "connector.revoke", target: ["connector", "support-desk"] });
    expect(await sentences()).toEqual([
      "Jordan Ellis revoked Support desk",
      "Jordan Ellis renamed the company to Acme",
      "Jordan Ellis changed GitHub: the branch to release",
      "Jordan Ellis changed the dates of Vendor List in a draft",
    ]);
  });
});
