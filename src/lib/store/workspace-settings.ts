import { DEFAULT_WORKSPACE_BRANDING, type WorkspaceBranding } from "../workspace-branding";
import { adminAuditStatement, AuditSql } from "./admin-audit";
import type { OperationsDatabase } from "./conversations";

/** The stored names, or the defaults while no admin has saved any. */
export async function loadWorkspaceBranding(db: OperationsDatabase): Promise<WorkspaceBranding> {
  const row = await db
    .prepare(`SELECT company_name, product_name FROM workspace_settings WHERE id = 1`)
    .first<{ company_name: string; product_name: string }>();
  return row ? { companyName: row.company_name, productName: row.product_name } : DEFAULT_WORKSPACE_BRANDING;
}

/**
 * Saves already-parsed names (`parseWorkspaceBranding`) as the one row, stamped with who saved them and when, with its
 * audit row in the same batch. Saving the names already stored changes nothing and writes no audit row.
 */
export async function saveWorkspaceBranding(
  db: OperationsDatabase,
  input: WorkspaceBranding & { principalId: string; requestId: string; now: number },
): Promise<WorkspaceBranding> {
  const names: WorkspaceBranding = { companyName: input.companyName, productName: input.productName };
  const audit = adminAuditStatement(
    db,
    {
      adminPrincipalId: input.principalId,
      action: "workspace.rename",
      targetType: "workspace",
      targetId: "workspace",
      before: new AuditSql(
        `SELECT COALESCE(
           (SELECT json_object('companyName', company_name, 'productName', product_name) FROM workspace_settings WHERE id = 1), ?)`,
        [JSON.stringify(DEFAULT_WORKSPACE_BRANDING)],
      ),
      after: names,
      requestId: input.requestId,
    },
    {
      sql: `NOT EXISTS (SELECT 1 FROM workspace_settings WHERE id = 1 AND company_name = ? AND product_name = ?)`,
      params: [names.companyName, names.productName],
    },
    input.now,
  );
  await db.batch([
    audit.statement,
    db
      .prepare(
        `INSERT INTO workspace_settings (id, company_name, product_name, updated_at, updated_by)
         SELECT 1, ?, ?, ?, ? WHERE ${audit.ifAudited.sql}
         ON CONFLICT (id) DO UPDATE SET
           company_name = excluded.company_name,
           product_name = excluded.product_name,
           updated_at = excluded.updated_at,
           updated_by = excluded.updated_by`,
      )
      .bind(names.companyName, names.productName, input.now, input.principalId, ...audit.ifAudited.params),
  ]);
  return names;
}
