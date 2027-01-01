import { createExecutionContext, waitOnExecutionContext } from "cloudflare:test";
import { env } from "cloudflare:workers";

import worker from "../src";
import type { DirectoryRecord } from "../../../src/lib/auth/principal";
import { addCitationLabels, PROMPT_VERSION } from "../../../src/lib/answer/contract";
import { promoteGeneration } from "../../../src/lib/store/corpus-d1";
import { completeTurn, createPendingTurn } from "../../../src/lib/store/conversations";
import { seedCorpusDocuments } from "../../../src/lib/store/corpus-seed";
import { CORPUS_DOCUMENTS } from "./seed";

const IncomingRequest = Request<unknown, IncomingRequestCfProperties>;

export const sessionEnv = {
  ...env,
  IDENTITY_MODE: "session",
  LOOPBACK_RUNTIME: "false",
  LOOPBACK_SUBJECT: "",
} as typeof env;

export async function call(
  path: string,
  cookie?: string,
  init: { method?: string; json?: unknown; rawBody?: string } = {},
): Promise<Response> {
  const ctx = createExecutionContext();
  const body = init.rawBody ?? (init.json === undefined ? undefined : JSON.stringify(init.json));
  const response = await worker.fetch(
    new IncomingRequest(`https://brain.internal${path}`, {
      method: init.method ?? (body === undefined ? "GET" : "POST"),
      headers: { ...(cookie ? { cookie } : {}), ...(body === undefined ? {} : { "content-type": "application/json" }) },
      body,
    }),
    sessionEnv,
    ctx,
  );
  await waitOnExecutionContext(ctx);
  return response;
}

export const MAYA: DirectoryRecord = {
  id: "member-maya",
  subject: "maya.chen@brightwell.example",
  kind: "user",
  roles: ["standard"],
  departments: ["engineering"],
};

export const PRIYA: DirectoryRecord = {
  id: "member-priya",
  subject: "priya.shah@brightwell.example",
  kind: "user",
  roles: ["standard"],
  departments: ["support"],
};

// ACLs here are test ACLs: equipment return is department-scoped on purpose so
// the suggestion filter has a restricted target for some personas.
const BW_DOCUMENTS = [
  bw("bw_hr_parental_leave_policy", "Parental Leave Policy", "public", [], "hr"),
  bw("bw_support_support_sla_policy", "Support SLA Policy", "public", [], "support"),
  bw("bw_engineering_log_retention_policy", "System Log Retention Policy", "department", ["engineering"], "engineering"),
  bw("bw_operations_equipment_return_policy", "Equipment Return Policy", "department", ["operations"], "operations"),
  bw("bw_hr_leave_and_time_off_policy", "Leave and Time Off Policy", "public", [], "hr"),
  bw("bw_hr_hybrid_and_remote_work_policy", "Remote Work and Flexible Hours", "public", [], "hr"),
  bw("bw_finance_employee_expense_policy", "Employee Expense Policy", "public", [], "finance"),
  bw("bw_engineering_on_call_rotation", "On-call Rotation", "public", [], "engineering"),
  bw("bw_legal_data_retention_policy", "Data Retention Policy", "public", [], "legal"),
];

function bw(
  documentId: string,
  title: string,
  accessScope: "public" | "department",
  departments: string[],
  department: string,
) {
  return {
    documentId,
    title,
    sourceName: title,
    sourcePath: `brightwell/${department}/${documentId}.md`,
    accessScope,
    allowedRoles: [],
    allowedDepartments: departments,
    body: `# ${title}\n\n## Summary\n\n${title} describes the synthetic procedure for refund, escalation and retention topics.`,
    metadata: { department, version: "1.0", effective_date: "2026-01-01" },
  };
}

export const CHAT_CORPUS_TOTAL = CORPUS_DOCUMENTS.length + BW_DOCUMENTS.length;

/** Seeds the small test corpus plus Brightwell-id documents, keyword-only, and promotes it. */
export async function seedChatCorpus(): Promise<{ generationId: string }> {
  const result = await seedCorpusDocuments({
    db: env.CORPUS_DB,
    documents: [...CORPUS_DOCUMENTS, ...BW_DOCUMENTS],
  });
  await promoteGeneration(env.CORPUS_DB, result.generationId);
  return { generationId: result.generationId };
}

/** Records every stage write while delegating to the real conversation lock. */
export function recordingLock(calls: Array<[string, number | undefined]>) {
  return (conversationId: string) => {
    const real = env.CONVERSATION.getByName(conversationId);
    return {
      acquire: (runId: string) => real.acquire(runId),
      cancelled: () => real.cancelled(),
      release: (runId: string) => real.release(runId),
      setStage: async (runId: string, stage: string, count?: number) => {
        calls.push([stage, count]);
        return real.setStage(runId, stage, count);
      },
    };
  };
}

/**
 * A completed grounded answer stored directly (the keyword-only faux model
 * never produces a verbatim-grounded one). Cites the handbook document.
 */
export async function seedGroundedAnswer(input: {
  owner: string;
  requestId: string;
  question?: string;
  conversationId?: string;
  generationId?: string;
}): Promise<{ conversationId: string; assistantMessageId: string }> {
  const pending = await createPendingTurn(env.OPERATIONS_DB, {
    ownerPrincipalId: input.owner,
    conversationId: input.conversationId,
    requestId: input.requestId,
    question: input.question ?? "How does leave work at Brightwell?",
    now: 2_000,
  });
  await completeTurn(env.OPERATIONS_DB, {
    ownerPrincipalId: input.owner,
    assistantMessageId: pending.assistantMessageId,
    requestId: input.requestId,
    rawModelJson: JSON.stringify({
      answerType: "grounded",
      paragraphs: [{ text: "Leave accrues monthly.", citations: ["[1]"] }],
    }),
    evidence: addCitationLabels([
      {
        rank: 1,
        score: 0.8,
        chunkId: "handbook__chunk_001",
        source: "employee-handbook.md",
        section: "Leave",
        text: "Leave accrues monthly.",
        tokenEstimate: 4,
        documentId: "doc-public-handbook",
      },
    ]),
    answerModel: "test-model",
    embeddingModel: "fake-embed",
    embeddingDimensions: 8,
    promptVersion: PROMPT_VERSION,
    retrievalConfigVersion: "fake-provider",
    corpusGenerationId: input.generationId ?? "gen-test",
    latencyMs: 1234,
    passagesRetrieved: 2,
    now: 2_001,
  });
  return { conversationId: pending.conversationId, assistantMessageId: pending.assistantMessageId };
}
