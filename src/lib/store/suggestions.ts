import { aclFilterFor, aclSqlAndParams, type Principal } from "../acl/access";
import type { Suggestion } from "../contracts/chat";
import type { SqlExecutor } from "./corpus-d1";

const MAX_SUGGESTIONS = 4;

/**
 * Curated starter questions, each tied to the Brightwell document that answers
 * it. The first four are the redesign handoff's questions; the rest are
 * fallbacks so a member who cannot read some targets still sees four. Only the
 * text and department label ever leave the server.
 */
export const CURATED_SUGGESTIONS: ReadonlyArray<{
  text: string;
  department: string;
  documentId: string;
}> = [
  {
    text: "How much parental leave do I get, and when am I eligible?",
    department: "HR",
    documentId: "bw_hr_parental_leave_policy",
  },
  {
    text: "What is the first-response target for a P1 ticket?",
    department: "Support",
    documentId: "bw_support_support_sla_policy",
  },
  {
    text: "How long are system logs kept?",
    department: "Engineering",
    documentId: "bw_engineering_log_retention_policy",
  },
  {
    text: "Can I keep my laptop when I leave the company?",
    department: "Operations",
    documentId: "bw_operations_equipment_return_policy",
  },
  {
    text: "How many days of annual leave do I get each year?",
    department: "HR",
    documentId: "bw_hr_leave_and_time_off_policy",
  },
  {
    text: "Can I work remotely, and what are the core hours?",
    department: "HR",
    documentId: "bw_hr_hybrid_and_remote_work_policy",
  },
  {
    text: "What expenses can I claim, and by when?",
    department: "Finance",
    documentId: "bw_finance_employee_expense_policy",
  },
  {
    text: "How does the on-call rotation work?",
    department: "Engineering",
    documentId: "bw_engineering_on_call_rotation",
  },
  {
    text: "How long is customer data kept after a contract ends?",
    department: "Legal",
    documentId: "bw_legal_data_retention_policy",
  },
];

/**
 * Up to four curated questions whose target document the principal can read in
 * the active generation. Readability comes from the document catalog through
 * the same ACL predicate retrieval uses, so a suggestion can never name a
 * document the asker could not retrieve.
 */
export async function loadSuggestions(
  db: SqlExecutor,
  generationId: string,
  principal: Principal,
  options: {
    curated: ReadonlyArray<{ text: string; department: string; documentId: string }>;
    max: number;
  } = { curated: CURATED_SUGGESTIONS, max: MAX_SUGGESTIONS },
): Promise<Suggestion[]> {
  const { sql, params } = aclSqlAndParams(aclFilterFor(principal));
  const ids = options.curated.map((item) => item.documentId);
  const rows = await db
    .prepare(
      `SELECT c.document_id FROM document_catalog c
       WHERE c.generation_id = ? AND c.document_id IN (${ids.map(() => "?").join(",")}) AND ${sql}`,
    )
    .bind(generationId, ...ids, ...params)
    .all<{ document_id: string }>();
  const readable = new Set(rows.results.map((row) => row.document_id));
  return options.curated.filter((item) => readable.has(item.documentId))
    .slice(0, options.max)
    .map(({ text, department }) => ({ text, department }));
}
