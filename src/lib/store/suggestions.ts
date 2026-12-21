import { aclFilterFor, aclSqlAndParams, type Principal } from "../acl/access";
import type { Suggestion } from "../contracts/chat";
import type { SqlExecutor } from "./corpus-d1";

/**
 * The starter questions, each tied to the one Brightwell document that answers it
 * (suggestions.test.ts holds the passage). Everyone gets the ones they can read;
 * a new chat deals four at a time. Only the text and department label ever leave
 * the server.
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
  {
    text: "Which holidays and closure days do we have in 2027?",
    department: "HR",
    documentId: "bw_hr_office_closure_calendar_2027",
  },
  {
    text: "Which perks and allowances can I claim?",
    department: "HR",
    documentId: "bw_hr_perks_and_allowances",
  },
  {
    text: "Who reports to the CTO?",
    department: "HR",
    documentId: "bw_hr_org_chart",
  },
  {
    text: "How can customers contact support?",
    department: "Support",
    documentId: "bw_support_support_channels_and_hours",
  },
  {
    text: "What makes a good knowledge base article?",
    department: "Support",
    documentId: "bw_support_knowledge_base_guidelines",
  },
  {
    text: "How do I get access to a production system?",
    department: "Engineering",
    documentId: "bw_engineering_production_access_requests",
  },
  {
    text: "When can a normal change go to production?",
    department: "Engineering",
    documentId: "bw_engineering_change_management_policy",
  },
  {
    text: "How do I book a desk or a meeting room?",
    department: "Operations",
    documentId: "bw_operations_office_and_facilities_guide",
  },
  {
    text: "What do I do when the fire alarm sounds?",
    department: "Operations",
    documentId: "bw_operations_fire_and_emergency_procedures",
  },
  {
    text: "When is payday in my office?",
    department: "Finance",
    documentId: "bw_finance_payroll_and_tax_withholding",
  },
  {
    text: "Which flight class can I book for a work trip?",
    department: "Finance",
    documentId: "bw_finance_travel_policy",
  },
  {
    text: "What can't I paste into an AI tool?",
    department: "Legal",
    documentId: "bw_legal_ai_tools_acceptable_use",
  },
  {
    text: "Which vendors process our customers' data?",
    department: "Legal",
    documentId: "bw_legal_subprocessor_register",
  },
  {
    text: "What do I earn for referring a new customer?",
    department: "Sales",
    documentId: "bw_sales_customer_referral_program",
  },
  {
    text: "Who approves a discount on a deal?",
    department: "Sales",
    documentId: "bw_sales_discount_approval_policy",
  },
  {
    text: "What does each Hub plan cost?",
    department: "Sales",
    documentId: "bw_sales_price_list_2027",
  },
  {
    text: "What are our three priorities for 2027?",
    department: "Executive",
    documentId: "bw_executive_company_priorities_2027",
  },
];

/**
 * Every curated question whose target document the principal can read in the
 * active generation, so the client can shuffle without another call.
 * Readability comes from the document catalog through the same ACL predicate
 * retrieval uses, so a suggestion can never name a document the asker could
 * not retrieve.
 */
export async function loadSuggestions(
  db: SqlExecutor,
  generationId: string,
  principal: Principal,
  curated: ReadonlyArray<{ text: string; department: string; documentId: string }> = CURATED_SUGGESTIONS,
): Promise<Suggestion[]> {
  const { sql, params } = aclSqlAndParams(aclFilterFor(principal));
  const ids = curated.map((item) => item.documentId);
  const rows = await db
    .prepare(
      `SELECT c.document_id FROM document_catalog c
       WHERE c.generation_id = ? AND c.document_id IN (${ids.map(() => "?").join(",")}) AND ${sql}`,
    )
    .bind(generationId, ...ids, ...params)
    .all<{ document_id: string }>();
  const readable = new Set(rows.results.map((row) => row.document_id));
  return curated
    .filter((item) => readable.has(item.documentId))
    .map(({ text, department }) => ({ text, department }));
}
