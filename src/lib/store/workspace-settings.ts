import { DEFAULT_WORKSPACE_BRANDING, type WorkspaceBranding } from "../workspace-branding";
import type { OperationsDatabase } from "./conversations";

/** The stored names, or the defaults while no admin has saved any. */
export async function loadWorkspaceBranding(db: OperationsDatabase): Promise<WorkspaceBranding> {
  const row = await db
    .prepare(`SELECT company_name, product_name FROM workspace_settings WHERE id = 1`)
    .first<{ company_name: string; product_name: string }>();
  return row ? { companyName: row.company_name, productName: row.product_name } : DEFAULT_WORKSPACE_BRANDING;
}

/** Saves already-parsed names (`parseWorkspaceBranding`) as the one row, stamped with who saved them and when. */
export async function saveWorkspaceBranding(
  db: OperationsDatabase,
  input: WorkspaceBranding & { principalId: string; now: number },
): Promise<WorkspaceBranding> {
  const row = await db
    .prepare(
      `INSERT INTO workspace_settings (id, company_name, product_name, updated_at, updated_by)
       VALUES (1, ?, ?, ?, ?)
       ON CONFLICT (id) DO UPDATE SET
         company_name = excluded.company_name,
         product_name = excluded.product_name,
         updated_at = excluded.updated_at,
         updated_by = excluded.updated_by
       RETURNING company_name, product_name`,
    )
    .bind(input.companyName, input.productName, input.now, input.principalId)
    .first<{ company_name: string; product_name: string }>();
  if (!row) {
    throw new Error("saving the workspace names returned no row");
  }
  return { companyName: row.company_name, productName: row.product_name };
}
