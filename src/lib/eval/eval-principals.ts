// Named eval principals for loopback-only ACL demos. Mirrors the
// `principals` block in content/brightwell/questions.json (the frozen
// Northwind set uses the same fifteen); a test keeps them in sync because this
// module must stay importable in the browser, where the questions file cannot be read.
export type EvalPrincipal = {
  key: string;
  userId: string;
  roles: string[];
  departments: string[];
};

export const EVAL_PRINCIPALS: EvalPrincipal[] = [
  { key: "eng_ic", userId: "eng_ic", roles: ["standard"], departments: ["engineering"] },
  { key: "eng_lead", userId: "eng_lead", roles: ["manager"], departments: ["engineering"] },
  { key: "eng_dir", userId: "eng_dir", roles: ["director"], departments: ["engineering"] },
  { key: "hr_generalist", userId: "hr_generalist", roles: ["standard"], departments: ["hr"] },
  { key: "hr_manager", userId: "hr_manager", roles: ["hr_manager"], departments: ["hr"] },
  { key: "fin_analyst", userId: "fin_analyst", roles: ["standard"], departments: ["finance"] },
  { key: "fin_manager", userId: "fin_manager", roles: ["finance_manager"], departments: ["finance"] },
  { key: "cfo", userId: "cfo", roles: ["executive"], departments: ["executive", "finance"] },
  { key: "sales_rep", userId: "sales_rep", roles: ["standard"], departments: ["sales"] },
  { key: "sales_manager", userId: "sales_manager", roles: ["sales_manager"], departments: ["sales"] },
  { key: "support_agent", userId: "support_agent", roles: ["standard"], departments: ["support"] },
  {
    key: "support_manager",
    userId: "support_manager",
    roles: ["support_manager"],
    departments: ["support"],
  },
  { key: "legal_counsel", userId: "legal_counsel", roles: ["standard"], departments: ["legal"] },
  { key: "ops_coord", userId: "ops_coord", roles: ["standard"], departments: ["operations"] },
  { key: "ops_manager", userId: "ops_manager", roles: ["manager"], departments: ["operations"] },
];

/** The one person content/policy-dates asks as. Not one of the fifteen, so the chat's demo list leaves it out. */
const POLICY_DATES_PRINCIPAL: EvalPrincipal = {
  key: "staff",
  userId: "staff",
  roles: ["standard"],
  departments: ["support"],
};

/** Everyone a loopback turn may be asked as (`parseAssumedPrincipal`). A question set with a new person adds it here. */
export const LOOPBACK_ASSUMABLE_PRINCIPALS: readonly EvalPrincipal[] = [...EVAL_PRINCIPALS, POLICY_DATES_PRINCIPAL];
