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
  const filter = aclFilterFor(principal);
  const catalogAcl = aclSqlAndParams(filter, "c");
  const chunkAcl = aclSqlAndParams(filter, "k");
  return {
    sql: `c.generation_id = ? AND ${catalogAcl.sql}
      AND EXISTS (SELECT 1 FROM document_bodies b0 WHERE b0.generation_id = c.generation_id AND b0.document_id = c.document_id)
      AND EXISTS (SELECT 1 FROM chunks k0 WHERE k0.generation_id = c.generation_id AND k0.document_id = c.document_id)
      AND NOT EXISTS (SELECT 1 FROM chunks k WHERE k.generation_id = c.generation_id AND k.document_id = c.document_id AND (${chunkAcl.sql}) IS NOT 1)`,
    params: [generationId, ...catalogAcl.params, ...chunkAcl.params],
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

type CountStatement = {
  bind(...values: Array<string | number>): CountStatement & { first<T>(): Promise<T | null> };
};

/**
 * The active generation and every user id that owns a private catalog row or chunk in it, read in one statement
 * so both come from the same snapshot. These are exactly the ids the private branch of the ACL predicate can
 * match: it needs `access_scope = 'private'` and a non-empty text `owner_user_id` equal to the asker.
 */
export async function activeGenerationWithPrivateOwners(db: {
  prepare(query: string): { first<T>(): Promise<T | null> };
}): Promise<{ generationId: string | null; privateOwners: Set<string> }> {
  const owners = (table: string) => `SELECT json_extract(metadata, '$.owner_user_id') AS owner FROM ${table}
      WHERE generation_id = s.active_generation_id AND access_scope = 'private'
        AND json_type(metadata, '$.owner_user_id') = 'text' AND json_extract(metadata, '$.owner_user_id') <> ''`;
  const row = await db
    .prepare(
      `SELECT s.active_generation_id AS generation_id,
              (SELECT json_group_array(owner) FROM (${owners("document_catalog")} UNION ${owners("chunks")})) AS owners
       FROM corpus_state s WHERE s.singleton = 1`,
    )
    .first<{ generation_id: string | null; owners: string | null }>();
  return {
    generationId: row?.generation_id ?? null,
    privateOwners: new Set(row?.owners ? (JSON.parse(row.owners) as string[]) : []),
  };
}

/**
 * `countReadableDocuments` for many principals in one round trip. The predicate reads the asker's id only in its
 * private branch, so a principal who owns no private row in the generation reads exactly what the same roles and
 * departments read with no id: those principals share one count. Each distinct case runs the unchanged predicate,
 * all in one D1 batch. `privateOwners` must come from `activeGenerationWithPrivateOwners` for the same generation.
 */
export async function countReadableDocumentsForEach(
  db: { prepare(query: string): CountStatement; batch(statements: unknown[]): Promise<unknown[]> },
  generationId: string,
  privateOwners: ReadonlySet<string>,
  principals: Principal[],
): Promise<number[]> {
  const keyed = principals.map((principal) => {
    const filter = aclFilterFor(principal);
    const asker: Principal = {
      userId: privateOwners.has(principal.userId) ? principal.userId : "",
      roles: [...filter.roles].sort(),
      departments: [...filter.departments].sort(),
    };
    return { key: JSON.stringify(asker), asker };
  });
  const distinct = [...new Map(keyed.map((entry) => [entry.key, entry.asker])).entries()];
  if (distinct.length === 0) {
    return [];
  }
  const results = (await db.batch(
    distinct.map(([, asker]) => {
      const { sql, params } = readableDocumentPredicate(generationId, asker);
      return db.prepare(`SELECT COUNT(*) AS n FROM document_catalog c WHERE ${sql}`).bind(...params);
    }),
  )) as Array<{ results?: Array<{ n: number }> }>;
  const counts = new Map<string, number>();
  distinct.forEach(([key], index) => {
    const row = results[index]?.results?.[0];
    if (!row) {
      throw new Error("readable document count returned no row");
    }
    counts.set(key, Number(row.n));
  });
  return keyed.map((entry) => counts.get(entry.key)!);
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
