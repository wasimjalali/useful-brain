/**
 * The public demo's scripted questions. The demo has no model: each question
 * runs the real search over the Brightwell corpus, then answers with sentences
 * copied verbatim from the document that states them, each cited with the
 * evidence label search returned. Any other question gets the app's own
 * not-enough-evidence answer.
 */
export type DemoQuestion = {
  question: string;
  department: string;
  /** The Brightwell document that answers it, and the only one quoted. */
  documentId: string;
  /** The query the scripted model passes to search_knowledge. */
  searchQuery: string;
  /** Sentences copied verbatim from the document, one paragraph each. */
  quotes: string[];
};

export const DEMO_QUESTIONS: readonly DemoQuestion[] = [
  {
    question: "How much parental leave do I get, and when am I eligible?",
    department: "HR",
    documentId: "bw_hr_parental_leave_policy",
    searchQuery: "parental leave weeks eligibility",
    quotes: [
      "Each eligible parent receives 18 weeks of parental leave at full base pay.",
      "Eligibility requires 6 months of service before the leave starts.",
    ],
  },
  {
    question: "What is the first-response target for a P1 ticket?",
    department: "Support",
    documentId: "bw_support_support_sla_policy",
    searchQuery: "P1 ticket first response target",
    quotes: [
      "A P1 has a first response target of 2 hours and a resolution target of 1 business day, around the clock.",
    ],
  },
  {
    question: "How long are system logs kept?",
    department: "Engineering",
    documentId: "bw_engineering_log_retention_policy",
    searchQuery: "retention job removes application debug access security logs older than",
    quotes: [
      "The retention job removes application logs older than 30 days, debug logs older than 7 days, access logs older than 1 year and security logs older than 6 years.",
    ],
  },
  {
    question: "Can I keep my laptop when I leave the company?",
    department: "Operations",
    documentId: "bw_operations_equipment_return_policy",
    searchQuery: "leaver return box equipment not returned last working day",
    quotes: [
      "IT sends a prepaid return box to the leaver's home address before the last working day.",
      "Equipment that is not returned within 30 days of the leaver's last working day is referred to Finance for recovery.",
    ],
  },
  {
    question: "What expenses can I claim, and by when?",
    department: "Finance",
    documentId: "bw_finance_employee_expense_policy",
    searchQuery: "reimbursable expenses submit expense report within days",
    quotes: [
      "Reimbursable expenses are ordinary, necessary costs of doing your job.",
      "Submit each expense report within 45 days of the expense date.",
    ],
  },
  {
    question: "How does the on-call rotation work?",
    department: "Engineering",
    documentId: "bw_engineering_on_call_rotation",
    searchQuery: "on-call rotation weekly primary secondary handoff",
    quotes: [
      "The primary takes the first page.",
      "The secondary takes over when the primary does not acknowledge a page, or when the primary is already working an incident.",
      "The rotation is weekly.",
    ],
  },
];

/** Case, spacing, curly quotes and closing punctuation don't count. */
function normalizeDemoQuestion(text: string): string {
  return text
    .toLowerCase()
    .replace(/[‘’]/g, "'")
    .replace(/\s+/g, " ")
    .trim()
    .replace(/[\s?.!]+$/u, "");
}

export function matchDemoQuestion(text: string): DemoQuestion | null {
  const asked = normalizeDemoQuestion(text);
  return DEMO_QUESTIONS.find((item) => normalizeDemoQuestion(item.question) === asked) ?? null;
}
