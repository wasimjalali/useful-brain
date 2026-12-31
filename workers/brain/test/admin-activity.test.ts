import { env } from "cloudflare:workers";
import { beforeAll, describe, expect, it } from "vitest";

import type {
  ActivityResponse,
  ActivityTraceResponse,
} from "../../../src/lib/contracts/admin-metrics";
import { recordTurnSteps } from "../../../src/lib/store/turn-steps";
import { call, personaCookies, seedTurn } from "./admin-helpers";

const MIN = 60_000;
const now = Date.now();
let cookies: Awaited<ReturnType<typeof personaCookies>>;

async function page(query: string): Promise<ActivityResponse> {
  const response = await call(`/admin/activity?${query}`, cookies["member-jordan"]);
  expect(response.status).toBe(200);
  return (await response.json()) as ActivityResponse;
}

beforeAll(async () => {
  cookies = await personaCookies();
  // Ten turns, two sharing a timestamp so the tie-break matters.
  for (let index = 0; index < 8; index += 1) {
    await seedTurn({
      id: `ac-${index}`,
      at: now - (index + 1) * MIN,
      question: `question ${index}`,
      owner: index % 2 === 0 ? "member-maya" : "member-priya",
      evidenceDocuments: index === 0 ? ["doc-a", "doc-a", "doc-b", "doc-c"] : [],
      citedLabels: index === 0 ? ["[1]", "[2]", "[4]"] : undefined,
    });
  }
  await seedTurn({ id: "ac-tie-a", at: now - 10 * MIN, question: "tie a" });
  await seedTurn({ id: "ac-tie-b", at: now - 10 * MIN, question: "tie b" });
  await seedTurn({
    id: "ac-ne",
    at: now - 11 * MIN,
    question: "none",
    answerType: "insufficient_evidence",
    evidenceDocuments: ["doc-a"],
  });
  await seedTurn({ id: "ac-ok", at: now - 12 * MIN, question: "ticket", approval: "approved" });
  await seedTurn({ id: "ac-no", at: now - 13 * MIN, question: "ticket 2", approval: "rejected" });
  await seedTurn({ id: "ac-err", at: now - 14 * MIN, question: "boom", status: "failed", answerType: null });
  await seedTurn({ id: "ac-down", at: now - 15 * MIN, question: "down", answerType: "unavailable" });
  await seedTurn({ id: "ac-exp", at: now - 16 * MIN, question: "ticket 3", approval: "expired" });
  await seedTurn({ id: "ac-inv", at: now - 17 * MIN, question: "bad cite", answerType: "invalid_citation" });
  await seedTurn({ id: "ac-must", at: now - 18 * MIN, question: "no search", answerType: "must_retrieve" });
  await env.OPERATIONS_DB.batch([
    env.OPERATIONS_DB
      .prepare(`INSERT INTO message_feedback (message_id, principal_id, value, created_at) VALUES ('ac-0', 'member-maya', 'up', ?)`)
      .bind(now),
    env.OPERATIONS_DB
      .prepare(`INSERT INTO message_feedback (message_id, principal_id, value, created_at) VALUES ('ac-1', 'member-priya', 'down', ?)`)
      .bind(now),
    env.OPERATIONS_DB
      .prepare(
        `INSERT INTO message_feedback (message_id, principal_id, value, reason, created_at) VALUES ('ac-ne', 'member-maya', 'down', 'outdated', ?)`,
      )
      .bind(now),
  ]);
});

describe("GET /admin/activity", () => {
  it("needs a session", async () => {
    expect((await call("/admin/activity")).status).toBe(401);
  });

  it("refuses a member", async () => {
    expect((await call("/admin/activity", cookies["member-maya"])).status).toBe(403);
  });

  it("rejects an unknown outcome, feedback and a malformed cursor", async () => {
    expect((await call("/admin/activity?outcome=bogus", cookies["member-jordan"])).status).toBe(400);
    expect((await call("/admin/activity?feedback=meh", cookies["member-jordan"])).status).toBe(400);
    expect((await call("/admin/activity?cursor=nope", cookies["member-jordan"])).status).toBe(400);
    expect((await call("/admin/activity?limit=0", cookies["member-jordan"])).status).toBe(400);
  });

  it("derives outcomes, person, question, sources and latency", async () => {
    const body = await page("range=7d&limit=50");
    const byId = new Map(body.rows.map((row) => [row.messageId, row]));
    expect(byId.get("ac-ne")!.outcome).toBe("no_evidence");
    expect(byId.get("ac-ne")!.sources).toBe(0);
    expect(byId.get("ac-ok")!.outcome).toBe("approved");
    expect(byId.get("ac-no")!.outcome).toBe("denied");
    expect(byId.get("ac-err")!.outcome).toBe("error");
    expect(byId.get("ac-down")!.outcome).toBe("error");
    expect(byId.get("ac-1")!.outcome).toBe("answered");
    expect(byId.get("ac-exp")!.outcome).toBe("expired");
    expect(byId.get("ac-inv")!.outcome).toBe("invalid_citation");
    expect(byId.get("ac-must")!.outcome).toBe("must_retrieve");
    expect(byId.get("ac-0")).toMatchObject({
      person: "Maya Chen",
      question: "question 0",
      sources: 2,
      latencyMs: 2000,
    });
    expect(byId.get("ac-1")!.person).toBe("Priya Shah");
    expect(byId.get("ac-0")!.feedback).toBe("up");
    expect(byId.get("ac-1")!.feedback).toBe("down");
    expect(byId.get("ac-2")!.feedback).toBeNull();
    expect(body.total).toBe(Object.values(body.counts).reduce((sum, n) => sum + n, 0));
    expect(body.counts).toMatchObject({
      approved: 1,
      denied: 1,
      expired: 1,
      no_evidence: 1,
      invalid_citation: 1,
      must_retrieve: 1,
      error: 2,
    });
    expect(body.feedbackCounts).toEqual({ up: 1, down: 2, wrong: 0, outdated: 1, incomplete: 0, missing_source: 0 });
  });

  it("filters by feedback, and each facet's counts follow the other facet's filter", async () => {
    const down = await page("feedback=down");
    expect(down.rows.map((row) => row.messageId).sort()).toEqual(["ac-1", "ac-ne"]);
    expect(down.total).toBe(2);
    expect(down.counts).toMatchObject({ answered: 1, no_evidence: 1, error: 0 });
    const answered = await page("outcome=answered");
    expect(answered.feedbackCounts).toEqual({ up: 1, down: 1, wrong: 0, outdated: 0, incomplete: 0, missing_source: 0 });
    const both = await page("outcome=no_evidence&feedback=down");
    expect(both.rows.map((row) => row.messageId)).toEqual(["ac-ne"]);
  });

  it("filters by a reason, with counts that match what picking it shows", async () => {
    const all = await page("range=7d");
    const outdated = await page("feedback=outdated");
    expect(outdated.rows.map((row) => [row.messageId, row.feedback, row.feedbackReason])).toEqual([
      ["ac-ne", "down", "outdated"],
    ]);
    expect(outdated.total).toBe(all.feedbackCounts.outdated);
    expect(outdated.counts).toMatchObject({ no_evidence: 1, answered: 0 });
    expect((await page("outcome=answered&feedback=outdated")).rows).toEqual([]);
  });

  it("reads the last 30 days with range=30d", async () => {
    expect((await page("range=30d")).range).toBe("30d");
    expect((await call("/admin/activity?range=90d", cookies["member-jordan"])).status).toBe(400);
  });

  it("filters by outcome", async () => {
    const body = await page("outcome=error");
    expect(body.rows.map((row) => row.messageId).sort()).toEqual(["ac-down", "ac-err"]);
    expect(body.nextCursor).toBeNull();
  });

  it("pages by keyset without gaps or repeats, even when rows arrive mid-walk", async () => {
    const seen: string[] = [];
    let cursor: string | null = null;
    let inserted = false;
    do {
      const body: ActivityResponse = await page(`limit=4${cursor ? `&cursor=${encodeURIComponent(cursor)}` : ""}`);
      seen.push(...body.rows.map((row) => row.messageId));
      cursor = body.nextCursor;
      if (!inserted) {
        inserted = true;
        // Newer rows land after the first page was served.
        await seedTurn({ id: "ac-late-1", at: now + MIN, question: "late 1" });
        await seedTurn({ id: "ac-late-2", at: now + 2 * MIN, question: "late 2" });
      }
    } while (cursor);
    expect(new Set(seen).size).toBe(seen.length);
    expect(seen).toHaveLength(18);
    expect(seen).not.toContain("ac-late-1");
    const tieA = seen.indexOf("ac-tie-a");
    const tieB = seen.indexOf("ac-tie-b");
    expect(tieB).toBeLessThan(tieA);
  });
});

describe("recordTurnSteps and the trace", () => {
  it("is idempotent for the same message and sequence", async () => {
    const steps = [
      { step: "retrieve" as const, detail: { candidates: 12, passages: 5, topScore: 0.83 }, durationMs: 120 },
      { step: "generate" as const, detail: { model: "@cf/deepseek-ai/deepseek-v4.1-flash-1214", outputTokens: 300 }, durationMs: 900 },
    ];
    await recordTurnSteps(env.OPERATIONS_DB, "ac-0", steps);
    await recordTurnSteps(env.OPERATIONS_DB, "ac-0", steps);
    const rows = await env.OPERATIONS_DB.prepare(`SELECT COUNT(*) AS n FROM turn_steps WHERE message_id = 'ac-0'`).first<{ n: number }>();
    expect(rows!.n).toBe(2);
  });

  it("rejects free text, unknown steps and oversize traces", async () => {
    await expect(
      recordTurnSteps(env.OPERATIONS_DB, "ac-1", [
        { step: "retrieve", detail: { excerpt: "Employees accrue 20 days of leave per year" } },
      ]),
    ).rejects.toThrow();
    await expect(
      recordTurnSteps(env.OPERATIONS_DB, "ac-1", [{ step: "bogus" as never, detail: {} }]),
    ).rejects.toThrow();
    await expect(
      recordTurnSteps(
        env.OPERATIONS_DB,
        "ac-1",
        Array.from({ length: 25 }, () => ({ step: "result" as const, detail: {} })),
      ),
    ).rejects.toThrow();
    const rows = await env.OPERATIONS_DB.prepare(`SELECT COUNT(*) AS n FROM turn_steps WHERE message_id = 'ac-1'`).first<{ n: number }>();
    expect(rows!.n).toBe(0);
  });

  it("redacts secret-shaped keys in details", async () => {
    await recordTurnSteps(env.OPERATIONS_DB, "ac-2", [
      { step: "tool_call", detail: { tool: "create_ticket", token: "abc123" } },
    ]);
    const row = await env.OPERATIONS_DB.prepare(`SELECT detail_json FROM turn_steps WHERE message_id = 'ac-2'`).first<{ detail_json: string }>();
    expect(row!.detail_json).not.toContain("abc123");
  });

  it("names known tools only, also in an older trace", async () => {
    await recordTurnSteps(env.OPERATIONS_DB, "ac-5", [
      { step: "tool_call", detail: { tool: "create_ticket" } },
      { step: "tool_call", detail: { tool: "look_up_marigold" } },
      { step: "tool_call", detail: { tool: "constructor" } },
    ]);
    const response = await call("/admin/activity/ac-5", cookies["member-jordan"]);
    expect(((await response.json()) as ActivityTraceResponse).steps.map(({ detail }) => detail)).toEqual([{ tool: "create_ticket" }, { tool: "unknown" }, { tool: "unknown" }]);
  });

  it("needs admin and returns ordered steps with no evidence text", async () => {
    expect((await call("/admin/activity/ac-0")).status).toBe(401);
    expect((await call("/admin/activity/ac-0", cookies["member-maya"])).status).toBe(403);
    const response = await call("/admin/activity/ac-0", cookies["member-jordan"]);
    expect(response.status).toBe(200);
    const text = await response.text();
    expect(text).not.toContain("SECRET EVIDENCE TEXT");
    const body = JSON.parse(text) as ActivityTraceResponse;
    expect(body.steps.map((step) => step.step)).toEqual(["retrieve", "generate"]);
    expect(body.steps[0]).toMatchObject({ seq: 1, durationMs: 120, detail: { candidates: 12, passages: 5 } });
  });

  it("shows the approval's current status on the trace's approval step", async () => {
    const steps = [
      { step: "generate" as const, detail: { citations: 1 } },
      { step: "tool_call" as const, detail: { tool: "create_ticket" } },
      { step: "approval" as const, detail: { state: "pending" } },
      { step: "result" as const, detail: { answerType: "grounded" } },
    ];
    for (const id of ["ac-ok", "ac-no", "ac-exp", "ac-4"]) {
      await recordTurnSteps(env.OPERATIONS_DB, id, steps);
    }
    const state = async (id: string) => {
      const body = (await (await call(`/admin/activity/${id}`, cookies["member-jordan"])).json()) as ActivityTraceResponse;
      return body.steps.find((item) => item.step === "approval")?.detail.state;
    };
    expect(await state("ac-ok")).toBe("approved");
    expect(await state("ac-no")).toBe("rejected");
    expect(await state("ac-exp")).toBe("expired");
    // No approvals row: the recorded step stands.
    expect(await state("ac-4")).toBe("pending");
  });

  it("returns an empty trace for a turn without steps and 404 for an unknown or user message", async () => {
    const empty = (await (await call("/admin/activity/ac-3", cookies["member-jordan"])).json()) as ActivityTraceResponse;
    expect(empty.steps).toEqual([]);
    expect((await call("/admin/activity/nope", cookies["member-jordan"])).status).toBe(404);
    expect((await call("/admin/activity/ac-3-q", cookies["member-jordan"])).status).toBe(404);
  });
});
