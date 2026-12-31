import { ADMIN_ROLE } from "../auth/admin";
import { aclGroupKey, ownerOf, type AccessScope, type AclShape } from "./acl-group";
import { MAX_CANDIDATE_LIMIT, type ChunkRecord } from "../retrieve/types";
import { VECTORIZE_FILTER_MAX_BYTES } from "../store/vectorize-projection";

export const MAX_FILTER_TERMS = 40;

export class AclTooWide extends Error {
  constructor(message: string) {
    super(message);
    this.name = "AclTooWide";
  }
}

export type Principal = {
  userId: string;
  roles: string[];
  departments: string[];
};

/**
 * What someone may read through public, department and role grants alone. It carries no user id, and no rule matches an
 * empty one, so a private document never passes, whoever owns it.
 */
export function withoutPrivate({ roles, departments }: Pick<Principal, "roles" | "departments">): Principal {
  return { userId: "", roles, departments };
}

export type AclFilter = {
  userId: string;
  roles: string[];
  departments: string[];
};

export type AccessControlled = {
  accessScope: AccessScope | string;
  allowedRoles: string[];
  allowedDepartments: string[];
  ownerUserId?: string;
  metadata?: Record<string, unknown>;
};

export function aclFilterFor(principal: Principal): AclFilter {
  // admin is an operator capability, never a document read grant.
  const roles = [...new Set(principal.roles)].filter((role) => role !== ADMIN_ROLE);
  const departments = [...new Set(principal.departments)];
  if (roles.length > MAX_FILTER_TERMS || departments.length > MAX_FILTER_TERMS) {
    throw new AclTooWide(
      `principal has ${roles.length} roles and ${departments.length} departments; the store-side filter carries at most ${MAX_FILTER_TERMS} of each`,
    );
  }
  return { userId: principal.userId, roles, departments };
}

function ownerFromControlled(item: AccessControlled): string {
  if (item.metadata && Object.prototype.hasOwnProperty.call(item.metadata, "owner_user_id")) {
    return ownerOf(item.metadata);
  }
  return typeof item.ownerUserId === "string" && item.ownerUserId.length > 0 ? item.ownerUserId : "";
}

export function canAccessChunk(
  principal: Principal,
  chunk: AccessControlled,
): { allowed: boolean; reason: string | null } {
  const scope = String(chunk.accessScope);
  if (scope === "public") {
    return { allowed: true, reason: null };
  }
  if (scope === "department") {
    if (!chunk.allowedDepartments.length) {
      return { allowed: false, reason: "department_scope_empty" };
    }
    if (chunk.allowedDepartments.some((department) => principal.departments.includes(department))) {
      return { allowed: true, reason: null };
    }
    return { allowed: false, reason: "department_denied" };
  }
  if (scope === "role") {
    if (!chunk.allowedRoles.length) {
      return { allowed: false, reason: "role_scope_empty" };
    }
    if (chunk.allowedRoles.some((role) => role !== ADMIN_ROLE && principal.roles.includes(role))) {
      return { allowed: true, reason: null };
    }
    return { allowed: false, reason: "role_denied" };
  }
  if (scope === "private") {
    const owner = ownerFromControlled(chunk);
    if (owner && owner === principal.userId) {
      return { allowed: true, reason: null };
    }
    return { allowed: false, reason: "private_denied" };
  }
  return { allowed: false, reason: "unknown_scope" };
}

export function chunkMatchesFilter(acl: AclFilter, chunk: AccessControlled): boolean {
  return canAccessChunk(
    { userId: acl.userId, roles: acl.roles, departments: acl.departments },
    chunk,
  ).allowed;
}

export function groupMatchesFilter(
  acl: AclFilter,
  group: { accessScope: string; allowedRoles: string[]; allowedDepartments: string[]; ownerUserId: string },
): boolean {
  return chunkMatchesFilter(acl, {
    accessScope: group.accessScope,
    allowedRoles: group.allowedRoles,
    allowedDepartments: group.allowedDepartments,
    ownerUserId: group.ownerUserId,
  });
}

export function filterChunks(
  principal: Principal,
  chunks: ChunkRecord[],
): { allowed: ChunkRecord[]; removals: Array<{ chunkId: string; reason: string }> } {
  const allowed: ChunkRecord[] = [];
  const removals: Array<{ chunkId: string; reason: string }> = [];
  for (const chunk of chunks) {
    const result = canAccessChunk(principal, chunk);
    if (result.allowed) {
      allowed.push(chunk);
    } else {
      removals.push({ chunkId: chunk.chunkId, reason: result.reason ?? "denied" });
    }
  }
  return { allowed, removals };
}

export async function aclShapeFor(chunk: AccessControlled): Promise<AclShape> {
  const accessScope = String(chunk.accessScope);
  if (!(["public", "department", "role", "private"] as string[]).includes(accessScope)) {
    throw new Error("chunk access scope is missing or invalid");
  }
  return {
    accessScope: accessScope as AccessScope,
    allowedRoles: [...chunk.allowedRoles].sort(),
    allowedDepartments: [...chunk.allowedDepartments].sort(),
    ownerUserId: ownerFromControlled(chunk),
  };
}

export async function enumerateAllowedAclGroups(
  acl: AclFilter,
  shapes: AclShape[],
): Promise<string[]> {
  const keys: string[] = [];
  const seen = new Set<string>();
  for (const shape of shapes) {
    if (!groupMatchesFilter(acl, {
      accessScope: shape.accessScope,
      allowedRoles: shape.allowedRoles,
      allowedDepartments: shape.allowedDepartments,
      ownerUserId: shape.ownerUserId,
    })) {
      continue;
    }
    const key = await aclGroupKey(shape);
    if (!seen.has(key)) {
      seen.add(key);
      keys.push(key);
    }
  }
  return keys.sort();
}

export function serializeAclGroupFilter(keys: string[]): string {
  return JSON.stringify({ acl_group: { $in: keys } });
}

export function assertSerializedFilterSize(serialized: string): void {
  const bytes = new TextEncoder().encode(serialized).byteLength;
  if (bytes >= VECTORIZE_FILTER_MAX_BYTES) {
    throw new AclTooWide(`serialized Vectorize filter is ${bytes} bytes; refuse at ${VECTORIZE_FILTER_MAX_BYTES}`);
  }
}

export function aclSqlAndParams(acl: AclFilter, alias = "c"): { sql: string; params: string[] } {
  const a = alias;
  const branches = [`${a}.access_scope = 'public'`];
  const params: string[] = [];
  if (acl.departments.length) {
    const placeholders = acl.departments.map(() => "?").join(",");
    branches.push(
      `(${a}.access_scope = 'department' AND EXISTS (SELECT 1 FROM json_each(${a}.allowed_departments) AS d WHERE d.value IN (${placeholders})))`,
    );
    params.push(...acl.departments);
  }
  if (acl.roles.length) {
    const placeholders = acl.roles.map(() => "?").join(",");
    branches.push(
      `(${a}.access_scope = 'role' AND EXISTS (SELECT 1 FROM json_each(${a}.allowed_roles) AS r WHERE r.value IN (${placeholders})))`,
    );
    params.push(...acl.roles);
  }
  branches.push(
    `(${a}.access_scope = 'private' AND json_type(${a}.metadata, '$.owner_user_id') = 'text' AND json_extract(${a}.metadata, '$.owner_user_id') <> '' AND json_extract(${a}.metadata, '$.owner_user_id') = ?)`,
  );
  params.push(acl.userId);
  return { sql: `(${branches.join(" OR ")})`, params };
}

/**
 * A document is readable when its catalog row passes the retrieval ACL
 * predicate, it has a body and chunks, and EVERY one of its chunks passes it
 * too, so a mixed document is rejected whole. The chunk test is written
 * `<acl> IS NOT 1` so a NULL result (a private chunk with no owner in its
 * metadata) counts as denied: missing ACL metadata fails closed.
 * document_bodies and document_catalog_fts carry no ACL, so every read of the
 * catalog goes through this predicate on `c`.
 */
export function readableDocumentPredicate(
  generationId: string,
  principal: Principal,
): { sql: string; params: string[] } {
  const readable = readableCatalogRow(principal);
  return { sql: `c.generation_id = ? AND ${readable.sql}`, params: [generationId, ...readable.params] };
}

/** `readableDocumentPredicate` without its generation term, for a caller that joins `c` to its generation. */
export function readableCatalogRow(principal: Principal): { sql: string; params: string[] } {
  const filter = aclFilterFor(principal);
  const catalogAcl = aclSqlAndParams(filter, "c");
  const chunkAcl = aclSqlAndParams(filter, "k");
  return {
    sql: `${catalogAcl.sql}
      AND EXISTS (SELECT 1 FROM document_bodies b0 WHERE b0.generation_id = c.generation_id AND b0.document_id = c.document_id)
      AND EXISTS (SELECT 1 FROM chunks k0 WHERE k0.generation_id = c.generation_id AND k0.document_id = c.document_id)
      AND NOT EXISTS (SELECT 1 FROM chunks k WHERE k.generation_id = c.generation_id AND k.document_id = c.document_id AND (${chunkAcl.sql}) IS NOT 1)`,
    params: [...catalogAcl.params, ...chunkAcl.params],
  };
}

/**
 * `readableCatalogRow` for the version a stored answer cites, which may have been emptied since: then its catalog row is
 * all that's left. Such a row only stayed if every chunk had its readers when the emptying began (`claimNext` in
 * src/lib/ingest/old-generations.ts), so its own readers are the whole answer. For stored quotes and dates only: an
 * emptied version has no text to open.
 */
export function readableCitedRow(principal: Principal): { sql: string; params: string[] } {
  const whole = readableCatalogRow(principal);
  const catalogAcl = aclSqlAndParams(aclFilterFor(principal), "c");
  return {
    sql: `((${whole.sql}) OR (${catalogAcl.sql} AND EXISTS (
      SELECT 1 FROM corpus_generations g0 WHERE g0.id = c.generation_id AND g0.emptying_since IS NOT NULL)))`,
    params: [...whole.params, ...catalogAcl.params],
  };
}

const FTS_CANDIDATE_OVERFETCH = 4;

const FTS_STOPWORDS = new Set([
  "a",
  "an",
  "and",
  "are",
  "as",
  "at",
  "be",
  "but",
  "by",
  "can",
  "could",
  "did",
  "do",
  "does",
  "for",
  "from",
  "had",
  "has",
  "have",
  "how",
  "i",
  "if",
  "in",
  "into",
  "is",
  "it",
  "its",
  "of",
  "on",
  "or",
  "should",
  "that",
  "the",
  "their",
  "then",
  "there",
  "these",
  "this",
  "those",
  "to",
  "was",
  "were",
  "what",
  "when",
  "where",
  "which",
  "who",
  "whom",
  "why",
  "will",
  "with",
  "would",
]);

export function ftsCandidateFetchLimit(candidateLimit: number): number {
  const requested = Math.max(1, candidateLimit);
  return Math.min(requested * FTS_CANDIDATE_OVERFETCH, MAX_CANDIDATE_LIMIT);
}

export function keywordSearchSql(aclSql: string): string {
  return `SELECT c.chunk_id AS chunk_id, 0.0 AS rank FROM chunks_fts JOIN chunks c ON c.id = chunks_fts.rowid WHERE chunks_fts MATCH ? AND c.generation_id = ? AND ${aclSql} ORDER BY bm25(chunks_fts), c.chunk_id LIMIT ?`;
}

/**
 * Documents of one generation the principal may read. Same predicate as the
 * Library, document route and search (readableDocumentPredicate), so the
 * number a person is shown equals what they can open.
 */
export async function countReadableDocuments(
  db: { prepare(query: string): { bind(...values: Array<string | number>): { first<T>(): Promise<T | null> } } },
  generationId: string,
  principal: Principal,
): Promise<number> {
  const { sql, params } = readableDocumentPredicate(generationId, principal);
  const row = await db
    .prepare(`SELECT COUNT(*) AS n FROM document_catalog c WHERE ${sql}`)
    .bind(...params)
    .first<{ n: number }>();
  if (!row) {
    throw new Error("readable document count returned no row");
  }
  return Number(row.n);
}

/**
 * What an admin's own readable count is out of: distinct documents with chunks in the active generation, the shared
 * ones and `viewerId`'s own private ones. Other people's private documents aren't in it. Never shown to a member. No
 * active generation reads as 0. `uploadedDocuments` leaves out what a connector synced (GitHub, Google Drive): their
 * sources have their own kind. It's what Sources lists, private ones included.
 */
export async function countActiveDocuments(
  db: { prepare(query: string): { bind(...values: string[]): { first<T>(): Promise<T | null> } } },
  viewerId: string,
): Promise<{ activeDocuments: number; uploadedDocuments: number }> {
  // A private row whose owner isn't non-empty text, or can't be read, is someone else's.
  const othersPrivate = (table: string) => `SELECT p.document_id FROM corpus_state a
       JOIN ${table} p ON p.generation_id = a.active_generation_id
       WHERE a.singleton = 1 AND p.access_scope = 'private'
         AND CASE WHEN json_valid(p.metadata) AND json_type(p.metadata, '$.owner_user_id') = 'text'
                  THEN json_extract(p.metadata, '$.owner_user_id') ELSE '' END NOT IN (SELECT ? WHERE ? <> '')`;
  const row = await db
    .prepare(
      `SELECT COUNT(DISTINCT CASE WHEN k.document_id NOT IN (${othersPrivate("chunks")} UNION ${othersPrivate("document_catalog")})
                             THEN k.document_id END) AS n, COUNT(DISTINCT CASE WHEN o.kind = 'upload' THEN k.document_id END) AS uploaded
       FROM corpus_state s JOIN chunks k ON k.generation_id = s.active_generation_id
       LEFT JOIN documents d ON d.id = k.document_id LEFT JOIN sources o ON o.id = d.source_id
       WHERE s.singleton = 1`,
    )
    .bind(viewerId, viewerId, viewerId, viewerId)
    .first<{ n: number; uploaded: number }>();
  if (!row) {
    throw new Error("active document count returned no row");
  }
  return { activeDocuments: Number(row.n), uploadedDocuments: Number(row.uploaded) };
}

/**
 * `countReadableDocuments` for the active generation in one statement: the generation is joined, not read first.
 * No active generation reads as 0.
 */
export async function countReadableActiveDocuments(
  db: { prepare(query: string): { bind(...values: Array<string | number>): { first<T>(): Promise<T | null> } } },
  principal: Principal,
): Promise<number> {
  const { sql, params } = readableCatalogRow(principal);
  const row = await db
    .prepare(
      `SELECT COUNT(*) AS n FROM corpus_state s JOIN document_catalog c ON c.generation_id = s.active_generation_id
       WHERE s.singleton = 1 AND ${sql}`,
    )
    .bind(...params)
    .first<{ n: number }>();
  if (!row) {
    throw new Error("readable document count returned no row");
  }
  return Number(row.n);
}

/**
 * One row's ACL as the predicate tests it: its scope, the values that scope tests (allowed departments, allowed
 * roles, or the private owner, empty when the owner isn't non-empty text), and whether each JSON field parses.
 */
type RowAcl = {
  scope: string;
  grants: string[];
  valid: { roles: boolean; departments: boolean; metadata: boolean };
};

/**
 * Everything the readable-document predicate reads in the active generation, without any text: each catalog
 * document's ACL and whether it has a body, the distinct ACLs of its chunks, and how many documents have chunks.
 * Read live on every request, so an in-place catalog backfill or a promotion shows on the next read.
 */
export type ReadableCorpus = {
  /** Distinct shared documents with chunks in the active generation: none with a private row. Never shown to a member. */
  activeDocuments: number;
  documents: Array<RowAcl & { hasBody: boolean; chunkShapes: RowAcl[] }>;
};

/**
 * The values `aclSqlAndParams` compares in a row of `alias`, parsed by SQLite's own JSON functions so they match it
 * exactly: text elements of the department or role list (json_each yields an array or object element as its JSON
 * text, and a number or null never equals a bound text), or the owner when `json_type` says text. `json_valid`
 * guards each parse inside a CASE (the one form SQLite promises to evaluate lazily), so a malformed field reads as
 * invalid instead of failing the statement. It accepts only canonical JSON, which every writer produces with
 * JSON.stringify; a JSON5 field reads as invalid, so it fails loud.
 */
function aclColumns(alias: string): string {
  const scope = `${alias}.access_scope`;
  const texts = (field: string) => `CASE WHEN json_valid(${field})
      THEN (SELECT json_group_array(j.value || '') FROM json_each(${field}) AS j WHERE j.type IN ('text', 'array', 'object'))
      ELSE '[]' END`;
  const metadata = `${alias}.metadata`;
  return `${scope} AS scope,
    CASE ${scope} WHEN 'department' THEN ${texts(`${alias}.allowed_departments`)}
      WHEN 'role' THEN ${texts(`${alias}.allowed_roles`)}
      WHEN 'private' THEN CASE WHEN json_valid(${metadata})
        THEN CASE WHEN json_type(${metadata}, '$.owner_user_id') = 'text' THEN json_array(json_extract(${metadata}, '$.owner_user_id')) ELSE '[]' END
        ELSE '[]' END
      ELSE '[]' END AS grants,
    json_valid(${alias}.allowed_roles) AS roles_valid,
    json_valid(${alias}.allowed_departments) AS departments_valid,
    json_valid(${metadata}) AS metadata_valid`;
}

const READABLE_CORPUS_SQL = `WITH active AS (SELECT active_generation_id AS id FROM corpus_state WHERE singleton = 1)
SELECT 'document' AS kind, c.document_id,
       EXISTS (SELECT 1 FROM document_bodies b WHERE b.generation_id = c.generation_id AND b.document_id = c.document_id) AS has_body,
       ${aclColumns("c")}
FROM document_catalog c WHERE c.generation_id = (SELECT id FROM active)
UNION ALL
SELECT DISTINCT 'chunk' AS kind, k.document_id, NULL AS has_body, ${aclColumns("k")}
FROM chunks k WHERE k.generation_id = (SELECT id FROM active)`;

type ReadableCorpusRow = {
  kind: "document" | "chunk";
  document_id: string;
  has_body: number | null;
  scope: string;
  grants: string;
  roles_valid: number;
  departments_valid: number;
  metadata_valid: number;
};

function rowAcl(row: ReadableCorpusRow): RowAcl {
  const grants: unknown = JSON.parse(row.grants);
  if (!Array.isArray(grants) || !grants.every((value) => typeof value === "string")) {
    throw new Error("readable corpus grants are not a list of text");
  }
  return {
    scope: String(row.scope),
    grants,
    valid: { roles: row.roles_valid === 1, departments: row.departments_valid === 1, metadata: row.metadata_valid === 1 },
  };
}

/** Reads the active generation's `ReadableCorpus` in one statement. */
export async function loadReadableCorpus(db: {
  prepare(query: string): { all<T>(): Promise<{ results: T[] }> };
}): Promise<ReadableCorpus> {
  const { results } = await db.prepare(READABLE_CORPUS_SQL).all<ReadableCorpusRow>();
  const documents = new Map<string, ReadableCorpus["documents"][number]>();
  const shapes = new Map<string, RowAcl[]>();
  for (const row of results) {
    if (row.kind === "document") {
      documents.set(row.document_id, { ...rowAcl(row), hasBody: row.has_body === 1, chunkShapes: [] });
    } else {
      shapes.set(row.document_id, [...(shapes.get(row.document_id) ?? []), rowAcl(row)]);
    }
  }
  for (const [documentId, document] of documents) {
    document.chunkShapes = shapes.get(documentId) ?? [];
  }
  const isShared = ([documentId, chunks]: [string, RowAcl[]]) =>
    documents.get(documentId)?.scope !== "private" && chunks.every(({ scope }) => scope !== "private");
  return { activeDocuments: [...shapes].filter(isShared).length, documents: [...documents.values()] };
}

function rowReadable(filter: AclFilter, row: RowAcl): boolean {
  // SQLite may parse every ACL field the predicate names in any row it reaches, whatever that row's scope, and
  // fails the statement on a malformed one. The predicate always names metadata (the private branch) and names
  // departments or roles when the asker has some, so those fail loud here in every row.
  if (
    !row.valid.metadata ||
    (filter.departments.length > 0 && !row.valid.departments) ||
    (filter.roles.length > 0 && !row.valid.roles)
  ) {
    throw new Error("an ACL field in the active generation is not valid JSON");
  }
  return chunkMatchesFilter(filter, {
    accessScope: row.scope,
    allowedDepartments: row.scope === "department" ? row.grants : [],
    allowedRoles: row.scope === "role" ? row.grants : [],
    ownerUserId: row.scope === "private" ? (row.grants[0] ?? "") : "",
  });
}

/**
 * `countReadableDocuments` evaluated in memory over a `ReadableCorpus`, so any number of principals cost one read.
 * It applies the same rule: the catalog row passes, there is a body and at least one chunk, and every chunk passes.
 * Every row of every document is tested with no early exit, so a malformed ACL field the SQL could reach in any
 * order throws here too.
 */
export function countReadable(corpus: ReadableCorpus, principal: Principal): number {
  const filter = aclFilterFor(principal);
  let readable = 0;
  for (const document of corpus.documents) {
    const catalog = rowReadable(filter, document);
    const chunks = document.chunkShapes.map((shape) => rowReadable(filter, shape));
    if (catalog && document.hasBody && chunks.length > 0 && chunks.every(Boolean)) {
      readable += 1;
    }
  }
  return readable;
}

function quoteFtsTerm(term: string): string {
  return `"${term.replaceAll('"', '""')}"`;
}

export function fts5MatchQuery(raw: string): string {
  const identifiers: string[] = [];
  let remaining = raw;
  for (const token of raw.match(/[A-Za-z0-9]+(?:-[A-Za-z0-9]+)+/g) ?? []) {
    if (/[0-9]/.test(token) && /[A-Za-z]/.test(token)) {
      identifiers.push(token);
      remaining = remaining.replaceAll(token, " ");
    }
  }
  const words = remaining.match(/[\p{L}\p{N}_]+/gu) ?? [];
  const content = words.filter((word) => !FTS_STOPWORDS.has(word.toLowerCase()));
  const terms = [...identifiers, ...content];
  if (terms.length === 0) {
    if (words.length === 0) {
      throw new Error("FTS query contains no searchable terms");
    }
    return words.map(quoteFtsTerm).join(" OR ");
  }
  return terms.map(quoteFtsTerm).join(" OR ");
}

export function principalHasFullDocumentAccess(principal: Principal, chunks: ChunkRecord[]): boolean {
  return chunks.length > 0 && chunks.every((chunk) => canAccessChunk(principal, chunk).allowed);
}
