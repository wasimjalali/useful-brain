import { countReadable, loadReadableCorpus, withoutPrivate } from "../acl/access";
import {
  ACCESS_DEPARTMENTS,
  isReadRole,
  ACCESS_ROLES,
  PEOPLE_PAGE_SIZE,
  type GroupView,
  type PeopleChangeReason,
  type PeopleResponse,
  type PersonView,
} from "../contracts/people";
import { ADMIN_ROLE } from "../auth/admin";
import { foldForSearch } from "../search/fold";
import { adminAuditStatement, audited, AuditSql, type SqlCondition } from "./admin-audit";
import { disconnectStatement } from "./connected-apps";
import type { OperationsDatabase } from "./conversations";
import { DEMO_VISITOR_ID_PREFIX } from "../auth/session-account";

/** Demo visitors are sessions, not people: People and its counts leave them out. */
function notDemoVisitor(column: string): string {
  return `${column} NOT LIKE '${DEMO_VISITOR_ID_PREFIX}%'`;
}

/** An erased account (`erased_at`) is only a nameless row that old records point at, not a person any more. */
const NOT_ERASED = "erased_at IS NULL";

type CorpusCounter = Parameters<typeof loadReadableCorpus>[0];

type PersonRow = {
  id: string;
  email: string;
  name: string;
  roles: string;
  departments: string;
  last_active: number | null;
  disabled_at: number | null;
};

/**
 * Whether the search text is in a person's name, email or a department, ignoring case and accents. SQLite folds ASCII
 * only and D1 caps how deep `replace` calls can nest, so the text is compared here, not in SQL.
 */
function matchesText(row: PersonRow, needle: string): boolean {
  return [row.name, row.email, ...(JSON.parse(row.departments) as string[])].some((text) => foldForSearch(text).includes(needle));
}

/** An admin who can sign in (`p` is the person, `u` their account). A removed admin keeps the role for a re-enable. */
const IS_ADMIN = `(u.disabled_at IS NULL AND EXISTS (SELECT 1 FROM roles r WHERE r.principal_id = p.id AND r.role = '${ADMIN_ROLE}'))`;

export async function listPeople(
  operations: OperationsDatabase,
  corpus: CorpusCounter | undefined,
  viewerId: string,
  { query = "", offset = 0, admins = false }: { query?: string; offset?: number; admins?: boolean } = {},
): Promise<PeopleResponse> {
  const match = admins ? condition(IS_ADMIN) : condition("1");
  // A search reads every row the filter keeps and pages them here, so it costs no extra round trip.
  const needle = foldForSearch(query);
  // One round trip whatever the head count: the page, the totals and the corpus's ACLs together. Every readable
  // count is then worked out in memory from that one corpus read.
  const [rows, counts, readableCorpus] = await Promise.all([
    operations
      .prepare(
        `SELECT p.id AS id, u.email AS email, u.name AS name,
                COALESCE((SELECT json_group_array(role) FROM roles WHERE principal_id = p.id), '[]') AS roles,
                COALESCE((SELECT json_group_array(department) FROM departments WHERE principal_id = p.id), '[]') AS departments,
                MAX(
                  COALESCE((SELECT MAX(created_at) FROM auth_sessions WHERE user_id = p.id), 0),
                  -- CROSS JOIN fixes the join order: the person's chats first, never every user message once per person.
                  COALESCE((SELECT MAX(m.created_at) FROM conversations c
                            CROSS JOIN messages m ON m.conversation_id = c.id
                            WHERE c.owner_principal_id = p.id AND m.role = 'user'), 0)
                ) AS last_active,
                u.disabled_at AS disabled_at
         FROM principals p JOIN auth_users u ON u.id = p.id
         WHERE p.kind = 'user' AND u.${NOT_ERASED} AND ${notDemoVisitor("p.id")} AND (${match.sql})
         ORDER BY u.disabled_at IS NOT NULL, u.name COLLATE NOCASE, u.email, p.id
         ${needle ? "" : "LIMIT ? OFFSET ?"}`,
      )
      .bind(...match.params, ...(needle ? [] : [PEOPLE_PAGE_SIZE, offset]))
      .all<PersonRow>(),
    countPeople(operations, match),
    corpus ? loadReadableCorpus(corpus) : null,
  ]);
  const found = needle ? rows.results.filter((row) => matchesText(row, needle)) : null;
  const page = found ? found.slice(offset, offset + PEOPLE_PAGE_SIZE) : rows.results;
  const parsed = page.map((row) => ({
    row,
    roles: JSON.parse(row.roles) as string[],
    departments: (JSON.parse(row.departments) as string[]).sort(),
  }));
  const people: PersonView[] = parsed.map(({ row, roles, departments }) => ({
    id: row.id,
    name: row.name,
    email: row.email,
    role: roles.includes(ADMIN_ROLE) ? "admin" : "member",
    roles: roles.filter(isReadRole).sort(),
    departments,
    // As View as counts them: private documents are in neither, for anyone.
    readableDocuments: readableCorpus ? countReadable(readableCorpus, withoutPrivate({ roles, departments })) : 0,
    lastActive: row.last_active && row.last_active > 0 ? row.last_active : null,
    removedAt: row.disabled_at ?? null,
    self: row.id === viewerId,
  }));
  return {
    people,
    matched: found ? found.length : counts.matched,
    total: counts.total,
    enabledTotal: counts.enabled,
    adminTotal: counts.admins,
    activeDocuments: readableCorpus?.activeDocuments ?? 0,
  };
}

/** How many people the workspace has, how many can sign in and how many of those are admins. Demo visitors aren't people. */
export async function countPeople(
  operations: OperationsDatabase,
  match: SqlCondition = condition("1"),
): Promise<{ total: number; enabled: number; admins: number; matched: number }> {
  const row = await operations
    .prepare(
      `SELECT COUNT(*) AS n, COUNT(*) FILTER (WHERE u.disabled_at IS NULL) AS enabled,
              COUNT(*) FILTER (WHERE ${IS_ADMIN}) AS admins,
              COUNT(*) FILTER (WHERE ${match.sql}) AS matched
       FROM principals p JOIN auth_users u ON u.id = p.id WHERE p.kind = 'user' AND u.${NOT_ERASED} AND ${notDemoVisitor("p.id")}`,
    )
    .bind(...match.params)
    .first<{ n: number; enabled: number; admins: number; matched: number }>();
  if (!row) {
    throw new Error("people count returned no row");
  }
  return { total: Number(row.n), enabled: Number(row.enabled), admins: Number(row.admins), matched: Number(row.matched) };
}

/** Groups are derived: the built-in Everyone, every department and every non-standard role. Removed people aren't counted. */
export async function listGroups(
  operations: OperationsDatabase,
  corpus: CorpusCounter | undefined,
): Promise<GroupView[]> {
  const roles = ACCESS_ROLES.filter((role) => role !== "standard");
  const probes = [
    { roles: [], departments: [] },
    ...ACCESS_DEPARTMENTS.map((department) => ({ roles: [], departments: [department] })),
    ...roles.map((role) => ({ roles: [role], departments: [] })),
  ].map(withoutPrivate);
  const [readableCorpus, totalRow, departmentRows, roleRows] = await Promise.all([
    corpus ? loadReadableCorpus(corpus) : null,
    operations
      .prepare(
        `SELECT COUNT(*) AS n FROM principals p JOIN auth_users u ON u.id = p.id
         WHERE p.kind = 'user' AND u.disabled_at IS NULL AND ${notDemoVisitor("p.id")}`,
      )
      .first<{ n: number }>(),
    operations
      .prepare(
        `SELECT d.department AS key, COUNT(DISTINCT d.principal_id) AS n
         FROM departments d JOIN auth_users u ON u.id = d.principal_id
         WHERE u.disabled_at IS NULL AND ${notDemoVisitor("d.principal_id")} GROUP BY d.department`,
      )
      .all<{ key: string; n: number }>(),
    operations
      .prepare(
        `SELECT r.role AS key, COUNT(DISTINCT r.principal_id) AS n
         FROM roles r JOIN auth_users u ON u.id = r.principal_id
         WHERE u.disabled_at IS NULL AND ${notDemoVisitor("r.principal_id")} GROUP BY r.role`,
      )
      .all<{ key: string; n: number }>(),
  ]);
  const counts = probes.map((probe) => (readableCorpus ? countReadable(readableCorpus, probe) : 0));
  const everyone = counts[0]!;
  const deptCount = new Map(departmentRows.results.map((row) => [row.key, Number(row.n)]));
  const roleCount = new Map(roleRows.results.map((row) => [row.key, Number(row.n)]));
  return [
    {
      id: "everyone",
      name: "Everyone",
      type: "built_in",
      people: Number(totalRow?.n ?? 0),
      addsDocuments: everyone,
      rule: "all members",
    },
    ...ACCESS_DEPARTMENTS.map(
      (department, index): GroupView => ({
        id: `department:${department}`,
        name: department,
        type: "department",
        people: deptCount.get(department) ?? 0,
        addsDocuments: counts[1 + index]! - everyone,
        rule: `department = ${department}`,
      }),
    ),
    ...roles.map(
      (role, index): GroupView => ({
        id: `role:${role}`,
        name: role,
        type: "role",
        people: roleCount.get(role) ?? 0,
        addsDocuments: counts[1 + ACCESS_DEPARTMENTS.length + index]! - everyone,
        rule: `role = ${role}`,
      }),
    ),
  ];
}

/**
 * People changes. Each is one D1 batch: the admin_audit row first, written only when
 * the change's guard holds in SQL, then every write conditioned on that row. So the
 * guards (still an admin, never yourself, never the last enabled admin) can't race,
 * and a change never lands without its audit row. Roles are re-read on every
 * request, so a change takes effect on the person's next request.
 */
export type PeopleChangeOutcome =
  | { status: "changed" }
  | { status: "unchanged" }
  | { status: "refused"; reason: PeopleChangeReason | "stale" }
  | { status: "not_found" }
  | { status: "forbidden" };

export type PeopleChangeContext = { actorId: string; requestId: string; now?: number };

function condition(sql: string, ...params: unknown[]): SqlCondition {
  return { sql, params };
}

function all(...parts: SqlCondition[]): SqlCondition {
  return { sql: parts.map((part) => `(${part.sql})`).join(" AND "), params: parts.flatMap((part) => part.params) };
}

/** The acting admin still holds admin and hasn't been removed, checked inside the batch. */
function actorIsAdmin(actorId: string): SqlCondition {
  return condition(
    `EXISTS (SELECT 1 FROM roles WHERE principal_id = ? AND role = '${ADMIN_ROLE}')
     AND NOT EXISTS (SELECT 1 FROM auth_users WHERE id = ? AND disabled_at IS NOT NULL)`,
    actorId,
    actorId,
  );
}

function personEnabled(id: string): SqlCondition {
  return condition(
    `EXISTS (SELECT 1 FROM auth_users WHERE id = ? AND disabled_at IS NULL AND ${notDemoVisitor("id")})`,
    id,
  );
}

function personRemoved(id: string): SqlCondition {
  return condition(`EXISTS (SELECT 1 FROM auth_users WHERE id = ? AND disabled_at IS NOT NULL AND ${NOT_ERASED})`, id);
}

function holdsAdmin(id: string): SqlCondition {
  return condition(`EXISTS (SELECT 1 FROM roles WHERE principal_id = ? AND role = '${ADMIN_ROLE}')`, id);
}

/** Admins who can still act: user principals, not removed, not demo visitors. A user with no account row (loopback, Access) counts; a service token doesn't. */
/** The read roles an access edit replaces; other roles (admin, operator) are never touched. Static list, not user input. */
const READ_ROLE_SQL = `role IN (${ACCESS_ROLES.map((role) => `'${role}'`).join(", ")})`;

const ENABLED_ADMINS = `(SELECT COUNT(*) FROM roles r LEFT JOIN auth_users u ON u.id = r.principal_id
  WHERE r.role = '${ADMIN_ROLE}' AND u.disabled_at IS NULL AND ${notDemoVisitor("r.principal_id")}
  AND r.principal_id IN (SELECT id FROM principals WHERE kind = 'user'))`;

const anotherAdminStays = condition(`${ENABLED_ADMINS} > 1`);

function accessJson(id: string): AuditSql {
  return new AuditSql(
    `json_object(
       'roles', (SELECT json_group_array(role) FROM roles WHERE principal_id = ? AND ${READ_ROLE_SQL}),
       'departments', (SELECT json_group_array(department) FROM departments WHERE principal_id = ?)
     )`,
    [id, id],
  );
}

function stateJson(id: string): AuditSql {
  return new AuditSql(
    `json_object(
       'role', CASE WHEN EXISTS (SELECT 1 FROM roles WHERE principal_id = ? AND role = '${ADMIN_ROLE}') THEN 'admin' ELSE 'member' END,
       'removedAt', (SELECT disabled_at FROM auth_users WHERE id = ?)
     )`,
    [id, id],
  );
}

type PersonState = { found: boolean; removed: boolean; erased: boolean; admin: boolean; actorAdmin: boolean; enabledAdmins: number };

/** Read only to say why a guarded batch wrote nothing; never to decide whether to write. */
export async function personState(db: OperationsDatabase, id: string, actorId: string): Promise<PersonState> {
  const row = await db
    .prepare(
      `SELECT
         (SELECT disabled_at IS NOT NULL FROM auth_users WHERE id = ? AND ${NOT_ERASED} AND ${notDemoVisitor("id")}) AS removed,
         EXISTS (SELECT 1 FROM auth_users WHERE id = ? AND NOT ${NOT_ERASED}) AS erased,
         EXISTS (SELECT 1 FROM roles WHERE principal_id = ? AND role = '${ADMIN_ROLE}') AS admin,
         (${actorIsAdmin(actorId).sql}) AS actor_admin,
         ${ENABLED_ADMINS} AS enabled_admins`,
    )
    .bind(id, id, id, ...actorIsAdmin(actorId).params)
    .first<{ removed: number | null; erased: number; admin: number; actor_admin: number; enabled_admins: number }>();
  if (!row) {
    throw new Error("person state query returned no row");
  }
  return {
    found: row.removed !== null,
    removed: row.removed === 1,
    erased: row.erased === 1,
    admin: row.admin === 1,
    actorAdmin: row.actor_admin === 1,
    enabledAdmins: Number(row.enabled_admins),
  };
}

function refused(reason: PeopleChangeReason | "stale"): PeopleChangeOutcome {
  return { status: "refused", reason };
}

/** Closes the open invites and reset links a person made, the way a revoke does: the row goes. Accepted invites stay. */
function closeSentLinks(db: OperationsDatabase, personId: string, when: SqlCondition) {
  return [
    db
      .prepare(`DELETE FROM invites WHERE created_by = ? AND accepted_at IS NULL AND ${when.sql}`)
      .bind(personId, ...when.params),
    db.prepare(`DELETE FROM password_resets WHERE created_by = ? AND ${when.sql}`).bind(personId, ...when.params),
  ];
}

/**
 * Makes someone an admin or a member. Never yourself, never the last enabled admin. Admin adds no read rights.
 * Making them a member also closes the open invites and reset links they made.
 */
export async function setPersonRole(
  db: OperationsDatabase,
  input: { personId: string; role: "admin" | "member" },
  context: PeopleChangeContext,
): Promise<PeopleChangeOutcome> {
  const { personId, role } = input;
  const { actorId } = context;
  if (personId === actorId) {
    return refused("self");
  }
  const guard = all(
    actorIsAdmin(actorId),
    condition(`? != ?`, personId, actorId),
    personEnabled(personId),
    role === "admin"
      ? condition(`NOT ${holdsAdmin(personId).sql}`, ...holdsAdmin(personId).params)
      : all(holdsAdmin(personId), anotherAdminStays),
  );
  const audit = adminAuditStatement(
    db,
    {
      adminPrincipalId: actorId,
      action: "person.role",
      targetType: "person",
      targetId: personId,
      before: { role: role === "admin" ? "member" : "admin" },
      after: { role },
      requestId: context.requestId,
    },
    guard,
    context.now,
  );
  const writes =
    role === "admin"
      ? [
          db
            .prepare(`INSERT INTO roles (principal_id, role) SELECT ?, '${ADMIN_ROLE}' WHERE ${audit.ifAudited.sql}`)
            .bind(personId, ...audit.ifAudited.params),
        ]
      : [
          db
            .prepare(`DELETE FROM roles WHERE principal_id = ? AND role = '${ADMIN_ROLE}' AND ${audit.ifAudited.sql}`)
            .bind(personId, ...audit.ifAudited.params),
          ...closeSentLinks(db, personId, audit.ifAudited),
        ];
  if (audited(await db.batch([audit.statement, ...writes]))) {
    return { status: "changed" };
  }
  const state = await personState(db, personId, actorId);
  if (!state.actorAdmin) return { status: "forbidden" };
  if (!state.found) return { status: "not_found" };
  if (state.removed) return refused("removed");
  if (state.admin === (role === "admin")) return { status: "unchanged" };
  if (role === "member" && state.enabledAdmins <= 1) return refused("last_admin");
  return refused("stale");
}

/**
 * Replaces a person's read access: their read roles (never admin, which stays as it is)
 * and departments. Callers validate both lists against the access vocabulary first.
 */
export async function setPersonAccess(
  db: OperationsDatabase,
  input: { personId: string; roles: readonly string[]; departments: readonly string[] },
  context: PeopleChangeContext,
): Promise<PeopleChangeOutcome> {
  const { personId, actorId } = { ...input, ...context };
  const roles = [...new Set(input.roles)].sort();
  const departments = [...new Set(input.departments)].sort();
  if (roles.includes(ADMIN_ROLE)) {
    throw new Error("admin is not a read role");
  }
  const current = await db
    .prepare(
      `SELECT
         (SELECT json_group_array(role) FROM roles WHERE principal_id = ? AND ${READ_ROLE_SQL}) AS roles,
         (SELECT json_group_array(department) FROM departments WHERE principal_id = ?) AS departments`,
    )
    .bind(personId, personId)
    .first<{ roles: string; departments: string }>();
  const same = (stored: string | undefined, next: string[]) =>
    JSON.stringify((JSON.parse(stored ?? "[]") as string[]).sort()) === JSON.stringify(next);
  const unchanged = same(current?.roles, roles) && same(current?.departments, departments);
  const guard = all(actorIsAdmin(actorId), personEnabled(personId));
  if (!unchanged) {
    const audit = adminAuditStatement(
      db,
      {
        adminPrincipalId: actorId,
        action: "person.access",
        targetType: "person",
        targetId: personId,
        before: accessJson(personId),
        after: { roles, departments },
        requestId: context.requestId,
      },
      guard,
      context.now,
    );
    const ok = audit.ifAudited;
    const results = await db.batch([
      audit.statement,
      db
        .prepare(`DELETE FROM roles WHERE principal_id = ? AND ${READ_ROLE_SQL} AND ${ok.sql}`)
        .bind(personId, ...ok.params),
      ...roles.map((role) =>
        db.prepare(`INSERT INTO roles (principal_id, role) SELECT ?, ? WHERE ${ok.sql}`).bind(personId, role, ...ok.params),
      ),
      db.prepare(`DELETE FROM departments WHERE principal_id = ? AND ${ok.sql}`).bind(personId, ...ok.params),
      ...departments.map((department) =>
        db
          .prepare(`INSERT INTO departments (principal_id, department) SELECT ?, ? WHERE ${ok.sql}`)
          .bind(personId, department, ...ok.params),
      ),
    ]);
    if (audited(results)) {
      return { status: "changed" };
    }
  }
  const state = await personState(db, personId, actorId);
  if (!state.actorAdmin) return { status: "forbidden" };
  if (!state.found) return { status: "not_found" };
  if (state.removed) return refused("removed");
  return unchanged ? { status: "unchanged" } : refused("stale");
}

/**
 * Removes a person: they can't sign in, and their sessions, connected apps and the open invites and reset links they made end now.
 * Their grants, chats and activity stay, so re-enabling restores them as they were. Never yourself, never
 * the last enabled admin.
 */
export async function removePerson(
  db: OperationsDatabase,
  personId: string,
  context: PeopleChangeContext,
): Promise<PeopleChangeOutcome> {
  const { actorId } = context;
  if (personId === actorId) {
    return refused("self");
  }
  const now = context.now ?? Date.now();
  const guard = all(
    actorIsAdmin(actorId),
    condition(`? != ?`, personId, actorId),
    personEnabled(personId),
    condition(`NOT ${holdsAdmin(personId).sql} OR ${anotherAdminStays.sql}`, ...holdsAdmin(personId).params),
  );
  const audit = adminAuditStatement(
    db,
    {
      adminPrincipalId: actorId,
      action: "person.remove",
      targetType: "person",
      targetId: personId,
      before: stateJson(personId),
      after: { removedAt: now },
      requestId: context.requestId,
    },
    guard,
    now,
  );
  const ok = audit.ifAudited;
  const results = await db.batch([
    audit.statement,
    // Before the account closes, while its connected apps still count as live: re-enabling it must not bring them back.
    disconnectStatement(db, all(condition(`c.principal_id = ?`, personId), ok), now),
    db
      .prepare(`UPDATE auth_users SET disabled_at = ?, disabled_by = ?, updated_at = ? WHERE id = ? AND ${ok.sql}`)
      .bind(now, actorId, now, personId, ...ok.params),
    db.prepare(`DELETE FROM auth_sessions WHERE user_id = ? AND ${ok.sql}`).bind(personId, ...ok.params),
    ...closeSentLinks(db, personId, ok),
    // Their own reset link too, so re-enabling them doesn't bring it back.
    db.prepare(`DELETE FROM password_resets WHERE user_id = ? AND ${ok.sql}`).bind(personId, ...ok.params),
  ]);
  if (audited(results)) {
    return { status: "changed" };
  }
  const state = await personState(db, personId, actorId);
  if (!state.actorAdmin) return { status: "forbidden" };
  if (!state.found) return { status: "not_found" };
  if (state.removed) return { status: "unchanged" };
  if (state.admin && state.enabledAdmins <= 1) return refused("last_admin");
  return refused("stale");
}

/** Lets a removed person sign in again, with the grants they had. */
export async function reenablePerson(
  db: OperationsDatabase,
  personId: string,
  context: PeopleChangeContext,
): Promise<PeopleChangeOutcome> {
  const { actorId } = context;
  const now = context.now ?? Date.now();
  const audit = adminAuditStatement(
    db,
    {
      adminPrincipalId: actorId,
      action: "person.reenable",
      targetType: "person",
      targetId: personId,
      before: stateJson(personId),
      after: { removedAt: null },
      requestId: context.requestId,
    },
    all(actorIsAdmin(actorId), personRemoved(personId)),
    now,
  );
  const ok = audit.ifAudited;
  const results = await db.batch([
    audit.statement,
    db
      .prepare(`UPDATE auth_users SET disabled_at = NULL, disabled_by = NULL, updated_at = ? WHERE id = ? AND ${ok.sql}`)
      .bind(now, personId, ...ok.params),
  ]);
  if (audited(results)) {
    return { status: "changed" };
  }
  const state = await personState(db, personId, actorId);
  if (!state.actorAdmin) return { status: "forbidden" };
  if (!state.found) return { status: "not_found" };
  return { status: "unchanged" };
}
