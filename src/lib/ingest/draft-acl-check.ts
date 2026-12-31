import { aclFilterFor, aclSqlAndParams, canAccessChunk, type Principal } from "../acl/access";
import { aclGroupKey, type AclShape } from "../acl/acl-group";
import { ADMIN_ROLE } from "../auth/admin";
import type { SqlExecutor } from "../store/corpus-d1";

/** Chunks per statement, so no statement grows with the library. D1 stops one after 30 seconds. */
const CHUNK_PAGE = 10_000;
/** Principals per statement: each binds at most 2 values, beside the page's 3, and D1 takes 100. */
const PRINCIPALS_PER_STATEMENT = 30;

/** The columns of `table` that say who may read a row, named with `prefix`. */
export const ruleColumns = (table: string, prefix = "") =>
  `${table}.access_scope AS ${prefix}scope, ${table}.allowed_roles AS ${prefix}roles,
   ${table}.allowed_departments AS ${prefix}departments,
   CASE WHEN json_type(${table}.metadata, '$.owner_user_id') = 'text'
        THEN json_extract(${table}.metadata, '$.owner_user_id') ELSE '' END AS ${prefix}owner`;

export type RuleRow = { scope: string; roles: string; departments: string; owner: string };

export function ruleOf(row: RuleRow): AclShape {
  return {
    accessScope: row.scope as AclShape["accessScope"],
    allowedRoles: JSON.parse(row.roles) as string[],
    allowedDepartments: JSON.parse(row.departments) as string[],
    ownerUserId: row.owner,
  };
}

/** Whether the check threw on stored readers that aren't JSON, read here or by SQLite. */
export function isMalformedReaders(error: unknown): boolean {
  return error instanceof SyntaxError || (error instanceof Error && error.message.includes("malformed JSON"));
}

/** People who should read nothing but public documents, then one for each department, role and owner a rule names. */
function principalsFor(rules: AclShape[]): Principal[] {
  const of = (scope: AclShape["accessScope"], values: (rule: AclShape) => string[]) => [
    ...new Set(rules.filter((rule) => rule.accessScope === scope).flatMap(values)),
  ];
  return [
    { userId: "check-outsider", roles: ["standard"], departments: [] },
    { userId: "", roles: [], departments: [] },
    { userId: "check-admin", roles: [ADMIN_ROLE], departments: [] },
    ...of("department", (rule) => rule.allowedDepartments).map((name) => ({ userId: "check-reader", roles: [], departments: [name] })),
    ...of("role", (rule) => rule.allowedRoles).map((name) => ({ userId: "check-reader", roles: [name], departments: [] })),
    ...of("private", (rule) => [rule.ownerUserId]).map((userId) => ({ userId, roles: [], departments: [] })),
  ];
}

type GroupRow = RuleRow & {
  acl_group: string;
  rule_scope: string | null;
  rule_roles: string;
  rule_departments: string;
  rule_owner: string;
  chunks: number;
  last_id: number;
} & Record<`p${number}`, number>;

/** One page of a draft's chunks, grouped by their readers and their document's, with how many each principal gets. */
export function pageStatement(principals: Principal[]): { sql: string; params: string[] } {
  // The predicate search itself uses, word for word.
  const acl = principals.map((principal) => aclSqlAndParams(aclFilterFor(principal), "c"));
  return {
    sql: `SELECT ${ruleColumns("c")}, c.acl_group, ${ruleColumns("k", "rule_")},
            COUNT(*) AS chunks, MAX(c.id) AS last_id, ${acl.map(({ sql }, index) => `SUM(${sql} IS 1) AS p${index}`).join(", ")}
          FROM (
            SELECT id, generation_id, document_id, access_scope, allowed_roles, allowed_departments, metadata, acl_group
            FROM chunks WHERE generation_id = ? AND id > ? ORDER BY id LIMIT ?
          ) c
          LEFT JOIN document_catalog k ON k.document_id = c.document_id AND k.generation_id = c.generation_id
          GROUP BY 1, 2, 3, 4, 5, 6, 7, 8, 9`,
    params: acl.flatMap(({ params }) => params),
  };
}

/**
 * Documents whose readers nobody chose in this draft must carry the readers they have live. Uploads, reader changes
 * and synced documents are left to `aclParityProbe` and `syncedSourceAclCheck`, which hold them to the choice made.
 */
async function unchosenReaders(db: SqlExecutor, generationId: string): Promise<number> {
  const rows = await db
    .prepare(
      `SELECT live.document_id AS live_id, ${ruleColumns("k")}, ${ruleColumns("live", "live_")}
       FROM drafts d JOIN document_catalog k ON k.generation_id = d.generation_id
       LEFT JOIN document_catalog live ON live.generation_id = d.base_generation_id AND live.document_id = k.document_id
       WHERE d.generation_id = ?
         AND k.document_id NOT IN (
           SELECT f.document_id FROM upload_files f JOIN upload_batches b ON b.id = f.batch_id
           WHERE b.generation_id = ? AND f.stage = 'ready'
           UNION SELECT document_id FROM draft_actions WHERE generation_id = ? AND kind = 'readers' AND status = 'done'
           UNION SELECT s.id FROM documents s JOIN source_syncs y ON y.source_id = s.source_id WHERE y.generation_id = ?
         )`,
    )
    .bind(generationId, generationId, generationId, generationId)
    .all<RuleRow & { live_id: string | null; live_scope: string; live_roles: string; live_departments: string; live_owner: string }>();
  let wrong = 0;
  for (const row of rows.results) {
    const live = { scope: row.live_scope, roles: row.live_roles, departments: row.live_departments, owner: row.live_owner };
    if (row.live_id === null || (await aclGroupKey(ruleOf(row))) !== (await aclGroupKey(ruleOf(live)))) {
      wrong += 1;
    }
  }
  return wrong;
}

/**
 * Checks who may read every chunk of a draft, whatever documents it holds and whoever they came from:
 *
 * 1. each chunk carries its document's readers, and the `acl_group` that stands for them in the vector index
 *    (reconciliation has compared the index with D1);
 * 2. for made-up principals, the SQL predicate search uses picks exactly the chunks `canAccessChunk` allows by the
 *    document's readers;
 * 3. a document nobody chose readers for in this draft has the ones it has live.
 *
 * A chunk someone gets and shouldn't, or whose readers are stored wrong, is a leak. One they should get and don't is a
 * parity error. Malformed readers throw (`isMalformedReaders`), and the caller fails the draft.
 */
export async function wholeDraftAclCheck(
  db: SqlExecutor,
  generationId: string,
  pageSize = CHUNK_PAGE,
): Promise<{ leaks: number; parityErrors: number; chunks: number }> {
  const rules = await db
    .prepare(`SELECT DISTINCT ${ruleColumns("k")} FROM document_catalog k WHERE k.generation_id = ?`)
    .bind(generationId)
    .all<RuleRow>();
  const principals = principalsFor(rules.results.map(ruleOf));
  let leaks = await unchosenReaders(db, generationId);
  let parityErrors = 0;
  let chunks = 0;
  for (let after = 0, more = true; more; ) {
    let last = after;
    for (let from = 0; from < principals.length; from += PRINCIPALS_PER_STATEMENT) {
      const asked = principals.slice(from, from + PRINCIPALS_PER_STATEMENT);
      const { sql, params } = pageStatement(asked);
      const groups = (
        await db
          .prepare(sql)
          .bind(...params, generationId, after, pageSize)
          .all<GroupRow>()
      ).results;
      for (const group of groups) {
        const rule =
          group.rule_scope === null
            ? null
            : ruleOf({ scope: group.rule_scope, roles: group.rule_roles, departments: group.rule_departments, owner: group.rule_owner });
        for (const [index, principal] of asked.entries()) {
          const wanted = rule && canAccessChunk(principal, rule).allowed ? group.chunks : 0;
          const got = group[`p${index}`];
          leaks += Math.max(0, got - wanted);
          parityErrors += Math.max(0, wanted - got);
        }
        // The rest of the page's statements read the same chunks.
        if (from === 0) {
          const key = await aclGroupKey(ruleOf(group));
          if (!rule || key !== group.acl_group || key !== (await aclGroupKey(rule))) {
            leaks += group.chunks;
          }
          last = Math.max(last, group.last_id);
          chunks += group.chunks;
        }
      }
      if (from === 0) {
        more = groups.reduce((sum, group) => sum + group.chunks, 0) === pageSize;
      }
    }
    after = last;
  }
  return { leaks, parityErrors, chunks };
}
