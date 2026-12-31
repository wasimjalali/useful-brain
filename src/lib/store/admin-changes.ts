import { aclFilterFor, aclSqlAndParams, readableCatalogRow, type Principal } from "../acl/access";
import {
  CHANGE_KIND_ACTIONS,
  CHANGE_NAMES_MAX,
  CHANGES_PAGE_SIZE,
  type AdminChange,
  type AdminChangesResponse,
  type ChangeDetails,
  type ChangedDocuments,
  type ChangeKind,
  type ChangePerson,
  type DraftContents,
} from "../contracts/admin-changes";
import { SUPPORT_DESK_CONNECTOR_ID } from "../contracts/brain-config";
import { CHAT_FILES_ID, CHAT_FILES_NAME } from "../contracts/chat-files";
import { isChatRetention } from "../contracts/chat-retention";
import { CONNECTED_APPS_ID, CONNECTED_APPS_NAME } from "../contracts/connected-apps";
import { REMOVED_PERSON } from "../contracts/people";
import type { UploadReaders } from "../contracts/sources";
import { aclToReaders } from "../ingest/upload-validation";
import type { SqlCondition } from "./admin-audit";
import { encodeActivityCursor, type ActivityCursor } from "./admin-metrics";
import type { OperationsDatabase } from "./conversations";
import type { SqlExecutor } from "./corpus-d1";

/**
 * The admin change log: the `admin_audit` tables of both databases, read as one list. The stored before and after
 * values stay here. An entry carries only the fields its sentence needs, and a document's title only when this admin
 * can read that document now.
 */

type AuditRow = {
  id: string;
  admin_principal_id: string;
  action: string;
  target_type: string;
  target_id: string;
  before_json: string | null;
  after_json: string | null;
  created_at: number;
};

type Json = Record<string, unknown>;

function record(value: unknown): Json {
  return value && typeof value === "object" && !Array.isArray(value) ? (value as Json) : {};
}

function parsed(json: string | null): Json {
  return record(json === null ? null : JSON.parse(json));
}

const text = (value: unknown): string | undefined => (typeof value === "string" ? value : undefined);
const texts = (value: unknown): string[] =>
  Array.isArray(value) ? value.filter((item): item is string => typeof item === "string") : [];

/** The email an invite's row names: a new invite has it after, a revoked one before. */
const INVITE_EMAIL = `COALESCE(json_extract(after_json, '$.email'), json_extract(before_json, '$.email'))`;

function auditQuery(kind: ChangeKind | null, cursor: ActivityCursor | null, person: SqlCondition | null) {
  const conditions: SqlCondition[] = [];
  if (kind) {
    const words = CHANGE_KIND_ACTIONS[kind];
    conditions.push({
      sql: `substr(action, 1, instr(action, '.') - 1) IN (${words.map(() => "?").join(", ")})`,
      params: [...words],
    });
  }
  if (person) {
    conditions.push(person);
  }
  if (cursor) {
    conditions.push({
      sql: `(created_at < ? OR (created_at = ? AND id < ?))`,
      params: [cursor.createdAt, cursor.createdAt, cursor.id],
    });
  }
  return {
    sql: `SELECT id, admin_principal_id, action, target_type, target_id, before_json, after_json, created_at
          FROM admin_audit ${conditions.length > 0 ? `WHERE ${conditions.map(({ sql }) => sql).join(" AND ")}` : ""}
          ORDER BY created_at DESC, id DESC LIMIT ?`,
    params: [...conditions.flatMap(({ params }) => params), CHANGES_PAGE_SIZE + 1] as Array<string | number>,
  };
}

/** Both tables order by (created_at, id), so the cursor holds in each and a page is the newest of the two. */
async function loadRows(
  corpus: SqlExecutor,
  operations: OperationsDatabase,
  { kind, person, cursor }: { kind: ChangeKind | null; person: string | null; cursor: ActivityCursor | null },
): Promise<AuditRow[]> {
  const inCorpus = auditQuery(kind, cursor, person ? { sql: `admin_principal_id = ?`, params: [person] } : null);
  const inOperations = auditQuery(
    kind,
    cursor,
    person
      ? {
          sql: `(admin_principal_id = ? OR (target_type = 'person' AND target_id = ?)
                 OR (target_type = 'invite' AND ${INVITE_EMAIL} = (SELECT email FROM auth_users WHERE id = ?)))`,
          params: [person, person, person],
        }
      : null,
  );
  const [corpusRows, operationsRows] = await Promise.all([
    corpus.prepare(inCorpus.sql).bind(...inCorpus.params).all<AuditRow>(),
    operations.prepare(inOperations.sql).bind(...inOperations.params).all<AuditRow>(),
  ]);
  // Ids are ASCII, so this order is SQLite's own.
  return [...corpusRows.results, ...operationsRows.results].sort(
    (a, b) => b.created_at - a.created_at || (a.id < b.id ? 1 : -1),
  );
}

/**
 * Everyone in the log: who made a change, whom one was about, and whoever joined from a logged invite. Erased people
 * can't be told apart, so they're not offered.
 */
async function loadPeople(corpus: SqlExecutor, operations: OperationsDatabase): Promise<ChangePerson[]> {
  const actors = await corpus.prepare(`SELECT DISTINCT admin_principal_id AS id FROM admin_audit`).all<{ id: string }>();
  const { results } = await operations
    .prepare(
      `SELECT p.id AS id, COALESCE(u.name, p.subject) AS name
       FROM principals p LEFT JOIN auth_users u ON u.id = p.id
       WHERE u.erased_at IS NULL AND (p.id IN (
           SELECT admin_principal_id FROM admin_audit
           UNION SELECT target_id FROM admin_audit WHERE target_type = 'person'
           UNION SELECT value FROM json_each(?)
         )
         OR u.email IN (SELECT ${INVITE_EMAIL} FROM admin_audit WHERE target_type = 'invite'))
       ORDER BY name COLLATE NOCASE, p.id`,
    )
    .bind(JSON.stringify(actors.results.map((row) => row.id)))
    .all<ChangePerson>();
  return results;
}

/**
 * The titles of the given documents this admin can read now. A document is judged on its newest catalog row: the
 * active generation's if it has one, else the newest generation's that still has one. One that's private, unreadable
 * or gone is left out, and so is never named. The title is that same row's, never the name the log stored: a file
 * renamed in a draft this admin can't read would show through.
 */
async function readableTitles(corpus: SqlExecutor, principal: Principal, documentIds: string[]): Promise<Map<string, string>> {
  if (documentIds.length === 0) {
    return new Map();
  }
  const readable = readableCatalogRow(principal);
  const { results } = await corpus
    .prepare(
      `WITH newest AS (
         SELECT k.id, ROW_NUMBER() OVER (
           PARTITION BY k.document_id
           ORDER BY k.generation_id IS (SELECT active_generation_id FROM corpus_state WHERE singleton = 1) DESC,
                    g.created_at DESC, k.generation_id DESC
         ) AS place
         FROM document_catalog k LEFT JOIN corpus_generations g ON g.id = k.generation_id
         WHERE k.document_id IN (SELECT value FROM json_each(?))
       )
       SELECT c.document_id, c.title FROM newest n JOIN document_catalog c ON c.id = n.id
       WHERE n.place = 1 AND c.access_scope <> 'private' AND ${readable.sql}`,
    )
    .bind(JSON.stringify([...new Set(documentIds)]), ...readable.params)
    .all<{ document_id: string; title: string }>();
  return new Map(results.map((row) => [row.document_id, row.title]));
}

/**
 * The titles of deleted documents whose every version was emptied (decision 0034), by the id of the row that logged
 * the deletion. That row holds the title and the readers of the version that was live then: whoever those readers let
 * in sees the name. While any whole version has the document, `readableTitles` alone decides.
 */
async function deletedTitles(corpus: SqlExecutor, principal: Principal, rowIds: string[]): Promise<Map<string, string>> {
  if (rowIds.length === 0) {
    return new Map();
  }
  const readable = aclSqlAndParams(aclFilterFor(principal), "c");
  const { results } = await corpus
    .prepare(
      `SELECT c.id, c.title FROM (
         SELECT id, target_id, json_extract(before_json, '$.title') AS title,
           json_extract(before_json, '$.accessScope') AS access_scope, json_extract(before_json, '$.allowedRoles') AS allowed_roles,
           json_extract(before_json, '$.allowedDepartments') AS allowed_departments, '{}' AS metadata
         FROM admin_audit WHERE id IN (SELECT value FROM json_each(?))
       ) c
       WHERE c.title IS NOT NULL AND ${readable.sql} AND NOT EXISTS (
         SELECT 1 FROM document_catalog k JOIN corpus_generations g ON g.id = k.generation_id
         WHERE k.document_id = c.target_id AND g.emptying_since IS NULL
       )`,
    )
    .bind(JSON.stringify(rowIds), ...readable.params)
    .all<{ id: string; title: string }>();
  return new Map(results.map((row) => [row.id, row.title]));
}

type DraftChange = "added" | "changed" | "removed";
/** What a draft held, by document, and the Drive folder it came from. */
type Draft = { folder?: string; documents: Map<string, DraftChange> };

const isDraftChange = (value: unknown): value is DraftChange => value === "added" || value === "changed" || value === "removed";

/**
 * What each draft held: the changes its Drive sync recorded, plus what admins uploaded, deleted or gave new readers in
 * it. A GitHub sync records no removals, so its drafts are left out rather than counted wrong.
 */
async function loadDrafts(corpus: SqlExecutor, generationIds: string[]): Promise<Map<string, Draft>> {
  const drafts = new Map<string, Draft>();
  if (generationIds.length === 0) {
    return drafts;
  }
  const ids = JSON.stringify([...new Set(generationIds)]);
  const notFromGithub = `NOT EXISTS (SELECT 1 FROM connector_syncs s WHERE s.generation_id = d.generation_id)`;
  const [syncs, documents] = await Promise.all([
    corpus
      .prepare(
        `SELECT s.generation_id, f.name AS folder, s.changes_json
         FROM drive_syncs s JOIN drive_folders f ON f.id = s.drive_folder_id
         WHERE s.generation_id IN (SELECT value FROM json_each(?)) ORDER BY s.created_at, s.id`,
      )
      .bind(ids)
      .all<{ generation_id: string; folder: string; changes_json: string }>(),
    // A file or change the discard itself ended was still in the draft.
    corpus
      .prepare(
        `SELECT d.generation_id, f.document_id,
                CASE WHEN COALESCE(f.in_base, EXISTS (
                  SELECT 1 FROM document_catalog k WHERE k.generation_id = d.base_generation_id AND k.document_id = f.document_id
                )) THEN 'changed' ELSE 'added' END AS change
         FROM drafts d JOIN upload_batches b ON b.generation_id = d.generation_id JOIN upload_files f ON f.batch_id = b.id
         WHERE d.generation_id IN (SELECT value FROM json_each(?)) AND ${notFromGithub}
           AND (f.stage = 'ready' OR f.error_code = 'DRAFT_CLOSED')
         UNION ALL
         SELECT d.generation_id, a.document_id, CASE a.kind WHEN 'remove' THEN 'removed' ELSE 'changed' END
         FROM drafts d JOIN draft_actions a ON a.generation_id = d.generation_id
         WHERE d.generation_id IN (SELECT value FROM json_each(?)) AND ${notFromGithub}
           AND a.document_id IS NOT NULL AND (a.status = 'done' OR a.error_code = 'DISCARDED')`,
      )
      .bind(ids, ids)
      .all<{ generation_id: string; document_id: string; change: DraftChange }>(),
  ]);
  const draftOf = (generationId: string): Draft => {
    const draft = drafts.get(generationId) ?? { documents: new Map<string, DraftChange>() };
    drafts.set(generationId, draft);
    return draft;
  };
  for (const row of documents.results) {
    draftOf(row.generation_id).documents.set(row.document_id, row.change);
  }
  // Last, so the sync's own word on a document wins over the file row it wrote for it.
  for (const row of syncs.results) {
    const draft = draftOf(row.generation_id);
    draft.folder = row.folder;
    const changes: unknown = JSON.parse(row.changes_json);
    for (const change of Array.isArray(changes) ? changes.map(record) : []) {
      const documentId = text(change.documentId);
      if (documentId && isDraftChange(change.kind)) {
        draft.documents.set(documentId, change.kind);
      }
    }
  }
  return drafts;
}

async function loadNames(operations: OperationsDatabase, principalIds: string[]): Promise<Map<string, string>> {
  const { results } = await operations
    .prepare(
      `SELECT p.id AS id, COALESCE(u.name, p.subject) AS name FROM principals p LEFT JOIN auth_users u ON u.id = p.id
       WHERE p.id IN (SELECT value FROM json_each(?))`,
    )
    .bind(JSON.stringify([...new Set(principalIds)]))
    .all<ChangePerson>();
  return new Map(results.map((row) => [row.id, row.name]));
}

const CONNECTOR_NAMES: Record<string, string> = {
  [SUPPORT_DESK_CONNECTOR_ID]: "Support desk",
  [CHAT_FILES_ID]: CHAT_FILES_NAME,
  [CONNECTED_APPS_ID]: CONNECTED_APPS_NAME,
};

/** The actions about a whole draft. A discard names it only as its target. */
const DRAFT_ACTIONS = new Set(["generation.promote", "generation.auto_promote", "draft.discard"]);

function draftId(row: AuditRow): string | null {
  return DRAFT_ACTIONS.has(row.action) ? (text(parsed(row.after_json).generationId) ?? row.target_id) : null;
}

function uploadedIds(row: AuditRow): string[] {
  const { files } = parsed(row.after_json);
  return Array.isArray(files) ? files.flatMap((file) => text(record(file).documentId) ?? []) : [];
}

/** Stored readers as the app words them, or undefined for anything that isn't a document's readers. */
function readersOf(value: unknown): UploadReaders | undefined {
  const { accessScope, allowedRoles, allowedDepartments } = record(value);
  if (accessScope !== "public" && accessScope !== "department" && accessScope !== "role") {
    return undefined;
  }
  return aclToReaders({
    accessScope,
    allowedRoles: texts(allowedRoles).sort(),
    allowedDepartments: texts(allowedDepartments).sort(),
  });
}

/** The readers after a change, unless they're the ones from before it. */
function newReaders(before: unknown, after: unknown): Pick<ChangeDetails, "readers"> {
  const readers = readersOf(after);
  return readers && JSON.stringify(readers) !== JSON.stringify(readersOf(before)) ? { readers } : {};
}

/** The text fields that differ from before. */
function changedFields<Field extends string>(before: Json, after: Json, fields: readonly Field[]): Partial<Record<Field, string>> {
  const changed: Partial<Record<Field, string>> = {};
  for (const field of fields) {
    const value = text(after[field]);
    if (value !== undefined && value !== before[field]) {
      changed[field] = value;
    }
  }
  return changed;
}

type Lookups = { names: Map<string, string>; titles: Map<string, string>; deleted: Map<string, string>; drafts: Map<string, Draft> };

function documentsOf(documentIds: string[], titles: Map<string, string>): ChangedDocuments {
  return {
    total: documentIds.length,
    names: documentIds.flatMap((id) => titles.get(id) ?? []).slice(0, CHANGE_NAMES_MAX),
  };
}

function draftContents({ documents }: Draft, titles: Map<string, string>): DraftContents {
  const totals = { added: 0, changed: 0, removed: 0 };
  for (const change of documents.values()) {
    totals[change] += 1;
  }
  return { ...totals, ...documentsOf([...documents.keys()], titles) };
}

/** Whom or what a row was about, and the details its sentence uses. A row of an unknown action gives neither. */
function described(row: AuditRow, { names, titles, deleted, drafts }: Lookups): Pick<AdminChange, "target" | "details"> {
  const before = parsed(row.before_json);
  const after = parsed(row.after_json);
  const [family] = row.action.split(".");
  if (DRAFT_ACTIONS.has(row.action)) {
    const draft = drafts.get(draftId(row)!);
    const folder = text(after.folder) ?? draft?.folder;
    return {
      target: null,
      details: {
        ...(folder ? { folder } : {}),
        ...(draft && draft.documents.size > 0 ? { draft: draftContents(draft, titles) } : {}),
      },
    };
  }
  switch (family) {
    case "person": {
      const { role } = after;
      const name = names.get(row.target_id);
      return {
        // An erased person reads as "someone": "removed Removed person" says nothing.
        target: name === undefined || name === REMOVED_PERSON ? null : name,
        details: {
          ...(role === "admin" || role === "member" ? { role } : {}),
          ...(row.action === "person.access"
            ? { access: { roles: texts(after.roles), departments: texts(after.departments) } }
            : {}),
        },
      };
    }
    case "invite": {
      const role = text(after.role);
      const department = text(after.department);
      return {
        target: text(after.email) ?? text(before.email) ?? null,
        details: role && department ? { access: { roles: [role], departments: [department] } } : {},
      };
    }
    case "upload":
      return { target: null, details: { files: documentsOf(uploadedIds(row), titles) } };
    case "document": {
      const dates = record(after.dates);
      const datesChanged =
        after.dates !== undefined &&
        ((dates.effectiveDate ?? null) !== (before.effectiveDate ?? null) || (dates.reviewBy ?? null) !== (before.reviewBy ?? null));
      return {
        target: titles.get(row.target_id) ?? deleted.get(row.id) ?? null,
        details: { ...newReaders(before, after.readers), ...(datesChanged ? { dates: true as const } : {}) },
      };
    }
    // Never the question: Overview shows admins only the ones still open.
    case "document_request": {
      const { status } = after;
      return {
        target: null,
        details: {
          requests: texts(before.ids).length,
          ...(status === "answered" || status === "declined" ? { outcome: status } : {}),
        },
      };
    }
    case "workspace":
      if (row.action === "workspace.chat_retention") {
        const { months } = after;
        return { target: null, details: isChatRetention(months) ? { keepChats: months } : {} };
      }
      return { target: null, details: { workspace: changedFields(before, after, ["companyName", "productName"]) } };
    case "connector":
      return { target: CONNECTOR_NAMES[row.target_id] ?? null, details: {} };
    case "github":
      return {
        target: text(after.repository) ?? text(before.repository) ?? null,
        details:
          row.action === "github.edit"
            ? {
                github: changedFields(before, after, ["repository", "branch", "pathPrefix"]),
                ...newReaders(before.readers, after.readers),
              }
            : {},
      };
    case "drive": {
      const readers = row.action === "drive.readers" ? readersOf(after.readers) : undefined;
      return { target: text(after.folder) ?? text(before.folder) ?? null, details: readers ? { readers } : {} };
    }
    default:
      return { target: null, details: {} };
  }
}

export async function loadAdminChanges(
  corpus: SqlExecutor,
  operations: OperationsDatabase,
  principal: Principal,
  filters: { kind: ChangeKind | null; person: string | null; cursor: ActivityCursor | null },
): Promise<AdminChangesResponse> {
  const [rows, people] = await Promise.all([loadRows(corpus, operations, filters), loadPeople(corpus, operations)]);
  const page = rows.slice(0, CHANGES_PAGE_SIZE);
  const [names, drafts] = await Promise.all([
    loadNames(
      operations,
      page.flatMap((row) => (row.target_type === "person" ? [row.admin_principal_id, row.target_id] : [row.admin_principal_id])),
    ),
    loadDrafts(corpus, page.flatMap((row) => draftId(row) ?? [])),
  ]);
  const [titles, deleted] = await Promise.all([
    readableTitles(corpus, principal, [
      ...page.flatMap((row) => (row.target_type === "document" ? [row.target_id] : uploadedIds(row))),
      ...[...drafts.values()].flatMap((draft) => [...draft.documents.keys()]),
    ]),
    deletedTitles(corpus, principal, page.flatMap((row) => (row.action === "document.remove" ? [row.id] : []))),
  ]);
  return {
    changes: page.map((row) => ({
      id: row.id,
      at: row.created_at,
      actor: names.get(row.admin_principal_id) ?? null,
      action: row.action,
      ...described(row, { names, titles, deleted, drafts }),
    })),
    people,
    nextCursor: rows.length > page.length ? encodeActivityCursor(page[page.length - 1]) : null,
  };
}
