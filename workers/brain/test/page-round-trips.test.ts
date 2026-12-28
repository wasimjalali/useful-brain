import { createExecutionContext, waitOnExecutionContext } from "cloudflare:test";
import { env } from "cloudflare:workers";
import { beforeAll, describe, expect, it } from "vitest";

import { seedCorpusDocuments } from "../../../src/lib/store/corpus-seed";
import worker from "../src";
import { call, seedTurn } from "./admin-helpers";
import { createRoundTripMeter } from "./round-trips";
import { TICKET_ARGS } from "./ticket-helpers";
import { CORPUS_DOCUMENT_IDS, CORPUS_DOCUMENTS, seedCorpus, seedPersonas, seedPrincipals, seedSessionUser, type PersonaId } from "./seed";

const IncomingRequest = Request<unknown, IncomingRequestCfProperties>;
const meter = createRoundTripMeter();
const meteredEnv = {
  ...env,
  IDENTITY_MODE: "session",
  LOOPBACK_RUNTIME: "false",
  LOOPBACK_SUBJECT: "",
  OPERATIONS_DB: meter.wrap(env.OPERATIONS_DB),
  CORPUS_DB: meter.wrap(env.CORPUS_DB),
} as typeof env;

/** How many extra people the workspace has: enough that a per-person query would show. */
const EXTRA_PEOPLE = 24;

let cookies: Record<PersonaId, string>;

async function depthOf(path: string, cookie: string): Promise<{ depth: number; calls: number; statements: number }> {
  meter.reset();
  const ctx = createExecutionContext();
  const response = await worker.fetch(new IncomingRequest(`https://brain.internal${path}`, { headers: { cookie } }), meteredEnv, ctx);
  await waitOnExecutionContext(ctx);
  expect(response.status, `${path}: ${await response.clone().text()}`).toBe(200);
  await response.arrayBuffer();
  return { depth: meter.depth, calls: meter.calls, statements: meter.statements };
}

beforeAll(async () => {
  await seedPrincipals();
  cookies = await seedPersonas();
  await seedCorpus();
  for (let index = 0; index < EXTRA_PEOPLE; index += 1) {
    await seedSessionUser({
      id: `rt-person-${index}`,
      email: `rt${index}@brightwell.example`,
      name: `Round Trip ${index}`,
      roles: [index % 3 === 0 ? "manager" : "standard"],
      departments: [index % 2 === 0 ? "engineering" : "support"],
    });
  }
  // A real answered chat: cited evidence (its titles come from the corpus) and an approved action.
  await seedTurn({
    id: "rt-turn",
    owner: "member-jordan",
    question: "What is the leave policy?",
    at: Date.now() - 1000,
    evidenceDocuments: [CORPUS_DOCUMENT_IDS[0]!],
    approval: "approved",
  });
  // It quotes an older version of its document, so opening it also reads the live text to compare.
  const { generationId } = await seedCorpusDocuments({
    db: env.CORPUS_DB,
    documents: [{ ...CORPUS_DOCUMENTS[0]!, body: "SECRET EVIDENCE TEXT" }],
  });
  await env.OPERATIONS_DB.batch([
    env.OPERATIONS_DB.prepare(`UPDATE messages SET structured_paragraphs_json = ? WHERE id = 'rt-turn'`).bind(
      JSON.stringify([{ text: "SECRET EVIDENCE TEXT", citations: ["[1]"] }]),
    ),
    env.OPERATIONS_DB.prepare(`UPDATE evidence_snapshots SET generation_id = ? WHERE message_id = 'rt-turn'`).bind(generationId),
    env.OPERATIONS_DB.prepare(`UPDATE approvals SET display_arguments_json = ? WHERE run_id = 'run-rt-turn'`).bind(
      JSON.stringify(TICKET_ARGS),
    ),
    env.OPERATIONS_DB.prepare(
      `INSERT INTO tickets (idempotency_key, run_id, principal_id, desk, priority, customer, subject, created_at)
       VALUES ('key-rt-turn', 'run-rt-turn', 'member-jordan', ?, ?, ?, ?, ?)`,
    ).bind(TICKET_ARGS.desk, TICKET_ARGS.priority, TICKET_ARGS.customer, TICKET_ARGS.subject, Date.now()),
  ]);
});

/**
 * The most sequential D1 round trips each page-load route may take. One wave is the sign-in check; the rest are
 * the route's own reads. Each wave costs a network hop to the database, so a new wave is a slower page: raise a
 * budget only with a measured reason in the PR.
 */
const BUDGETS: Record<string, number> = {
  "/shell": 2,
  "/admin/people/count": 2,
  "/whoami": 2,
  "/admin/sources": 3,
  "/admin/sources/summary": 3,
  "/admin/people": 2,
  "/admin/people?q=round&offset=10": 2,
  "/admin/groups": 2,
  "/admin/invites": 2,
  "/admin/overview?range=7d": 3,
  "/admin/overview?range=30d": 3,
  // Sign-in, then what people asked, then the documents it names.
  "/admin/to-fix": 3,
  "/admin/to-fix/summary": 3,
  "/document-requests": 2,
  "/admin/health": 3,
  "/admin/evals/runs": 2,
  "/admin/activity": 3,
  "/library": 3,
  // Opening a chat with citations and an approved ticket: owner check and rows, then evidence and actions, then
  // cited titles and live texts (corpus) beside each action's view, which reads its ticket in the same query.
  "/conversations/conv-rt-turn": 4,
};

describe("D1 round trips on each page's critical path", () => {
  it.each(Object.entries(BUDGETS))("%s takes at most %i waves", async (path, budget) => {
    expect((await depthOf(path, cookies["member-jordan"])).depth).toBeLessThanOrEqual(budget);
  });

  it("opening the chat shows its cited title, its changed source and its ticket, so every wave above did its work", async () => {
    const response = await call("/conversations/conv-rt-turn", cookies["member-jordan"]);
    const body = JSON.stringify(await response.json());
    expect(body).toMatch(/"ticket":\{"id":"SUP-\d+"/);
    expect(body).toMatch(/"documentTitle":"[^"]+"/);
    expect(body).toContain(`"changedDocumentIds":["${CORPUS_DOCUMENT_IDS[0]}"]`);
  });

  it("People and Groups take the same waves and statements whatever the head count", async () => {
    const before = {
      people: await depthOf("/admin/people", cookies["member-jordan"]),
      groups: await depthOf("/admin/groups", cookies["member-jordan"]),
    };
    for (let index = 0; index < 10; index += 1) {
      await seedSessionUser({
        id: `rt-more-${index}`,
        email: `rt-more${index}@brightwell.example`,
        name: `More ${index}`,
        roles: [index % 3 === 0 ? "finance_manager" : "standard"],
        departments: [index % 2 === 0 ? "hr" : "finance"],
      });
    }
    const after = {
      people: await depthOf("/admin/people", cookies["member-jordan"]),
      groups: await depthOf("/admin/groups", cookies["member-jordan"]),
    };
    expect(after).toEqual(before);
    // Every readable count comes from one corpus statement, so neither page sends one per person or per group.
    expect(after.people.statements).toBeLessThanOrEqual(4);
    expect(after.groups.statements).toBeLessThanOrEqual(5);
  });
});
