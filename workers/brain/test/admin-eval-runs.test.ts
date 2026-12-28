import { createExecutionContext, createMessageBatch, getQueueResult, waitOnExecutionContext } from "cloudflare:test";
import { env } from "cloudflare:workers";
import { beforeAll, beforeEach, describe, expect, it } from "vitest";

import worker from "../src";
import { advanceEvalRun, parseEvalRunMessage, type EvalRunMessage } from "../../../src/lib/brain/eval-run";
import type {
  EvalRunDetailResponse,
  EvalRunsResponse,
  EvalRunStartResponse,
} from "../../../src/lib/contracts/admin-metrics";
import { createDemoRuntime } from "../../../src/lib/demo/demo-runtime";
import { MANUAL_EVAL_SET } from "../../../src/lib/eval/manual-eval-set";
import { EVAL_RUN_STALE_MS, appendEvalCase, loadEvalRunState } from "../../../src/lib/store/eval-runs";
import { removePerson } from "../../../src/lib/store/people";
import { personaCookies } from "./admin-helpers";
import { seedCorpus, seedSessionUser } from "./seed";

const IncomingRequest = Request<unknown, IncomingRequestCfProperties>;
let cookies: Awaited<ReturnType<typeof personaCookies>>;
let sent: EvalRunMessage[] = [];

const queue = {
  send: async (message: EvalRunMessage) => {
    sent.push(message);
  },
};

const sessionEnv = {
  ...env,
  IDENTITY_MODE: "session",
  LOOPBACK_RUNTIME: "false",
  LOOPBACK_SUBJECT: "",
  APPROVAL_RESUME_QUEUE: queue,
} as unknown as typeof env;

async function call(path: string, cookie?: string, method = "GET"): Promise<Response> {
  const ctx = createExecutionContext();
  const response = await worker.fetch(
    new IncomingRequest(`https://brain.internal${path}`, { method, headers: cookie ? { cookie } : {} }),
    sessionEnv,
    ctx,
  );
  await waitOnExecutionContext(ctx);
  return response;
}

/** A model that never answers: every case fails without a model call, which is all the step logic needs. */
const offlineRuntime = { ...createDemoRuntime(), stream: () => { throw new Error("model offline in this test"); } };

const step = (runId: string) =>
  advanceEvalRun({
    operations: env.OPERATIONS_DB,
    runId,
    queue,
    turn: {
      corpus: env.CORPUS_DB,
      runtime: offlineRuntime,
      lockFor: (conversationId: string) => env.CONVERSATION.getByName(conversationId),
    },
  });

async function seedRun(input: {
  id: string;
  status: "running" | "completed" | "interrupted";
  startedAt: number;
  heartbeatAt?: number;
  results?: { id: string; status: "pass" | "fail" }[];
}): Promise<void> {
  const results = (input.results ?? []).map((item) => ({
    id: item.id,
    question: `Question ${item.id}`,
    category: "Grounding",
    expectation: "Cite it.",
    status: item.status,
    answerType: item.status === "pass" ? "grounded" : "insufficient_evidence",
    citedSources: item.status === "pass" ? ["refund-policy.md"] : [],
    expectedSource: "refund-policy.md",
    latencyMs: 1000,
    detail: "d",
  }));
  await env.OPERATIONS_DB.prepare(
    `INSERT INTO eval_runs (id, owner_principal_id, status, total, passed, started_at, finished_at, results_json, heartbeat_at)
     VALUES (?, 'member-jordan', ?, ?, ?, ?, ?, ?, ?)`,
  )
    .bind(
      input.id,
      input.status,
      results.length || MANUAL_EVAL_SET.length,
      results.filter((item) => item.status === "pass").length,
      input.startedAt,
      input.status === "running" ? null : input.startedAt + 1000,
      JSON.stringify(results),
      input.heartbeatAt ?? input.startedAt,
    )
    .run();
}

beforeAll(async () => {
  cookies = await personaCookies();
  await seedCorpus();
});

beforeEach(async () => {
  sent = [];
  await env.OPERATIONS_DB.prepare(`DELETE FROM eval_runs`).run();
});

describe("eval run routes", () => {
  it.each([
    ["GET", "/admin/evals/runs"],
    ["POST", "/admin/evals/runs"],
    ["GET", "/admin/evals/runs/eval-1"],
    ["GET", "/admin/evals/runs/latest"],
  ])("refuses a member on %s %s, and starts nothing", async (method, path) => {
    expect((await call(path, cookies["member-maya"], method)).status).toBe(403);
    expect(sent).toEqual([]);
  });

  it("starts one background run, queues its first step and refuses a second while it runs", async () => {
    const started = await call("/admin/evals/runs", cookies["member-jordan"], "POST");
    expect(started.status).toBe(202);
    const { run } = (await started.json()) as EvalRunStartResponse;
    expect(run).toMatchObject({ status: "running", total: MANUAL_EVAL_SET.length, done: 0, startedBy: "Jordan Ellis" });
    expect(run.corpusGenerationId).toMatch(/\S/);
    expect(run.promptVersion).toMatch(/\S/);
    expect(run.retrievalConfigVersion).toMatch(/^real-stack\|.*\|effort-high$/);
    expect(sent).toEqual([{ kind: "eval_run", runId: run.id }]);

    const second = await call("/admin/evals/runs", cookies["member-jordan"], "POST");
    expect(second.status).toBe(409);
    expect(await second.json()).toMatchObject({ code: "CONFLICT" });
    expect(sent).toHaveLength(1);
  });

  it("interrupts a run whose worker went quiet, so a new run can start", async () => {
    const old = Date.now() - EVAL_RUN_STALE_MS - 60_000;
    await seedRun({ id: "eval-stuck", status: "running", startedAt: old });
    const started = await call("/admin/evals/runs", cookies["member-jordan"], "POST");
    expect(started.status).toBe(202);
    expect((await loadEvalRunState(env.OPERATIONS_DB, "eval-stuck"))?.status).toBe("interrupted");
  });

  it("lists every admin's runs, newest first", async () => {
    await seedRun({ id: "eval-a", status: "completed", startedAt: 1000, results: [{ id: "eval-01", status: "pass" }] });
    await seedRun({ id: "eval-b", status: "completed", startedAt: 2000, results: [{ id: "eval-01", status: "fail" }] });
    const response = await call("/admin/evals/runs", cookies["member-jordan"]);
    expect(response.status).toBe(200);
    const body = (await response.json()) as EvalRunsResponse;
    expect(body.runs.map((run) => run.id)).toEqual(["eval-b", "eval-a"]);
    expect(body.runs[1]).toMatchObject({ passed: 1, done: 1, expectedSources: 1, expectedCited: 1, medianLatencyMs: 1000 });
    expect(body.runs[0]).toMatchObject({ passed: 0, expectedCited: 0 });
  });

  it("details a run with its cases and what flipped since the previous completed run", async () => {
    await seedRun({
      id: "eval-prev",
      status: "completed",
      startedAt: 1000,
      results: [
        { id: "eval-01", status: "pass" },
        { id: "eval-02", status: "fail" },
        { id: "eval-03", status: "pass" },
      ],
    });
    await seedRun({ id: "eval-broken", status: "interrupted", startedAt: 1500, results: [] });
    await seedRun({
      id: "eval-now",
      status: "completed",
      startedAt: 2000,
      results: [
        { id: "eval-01", status: "fail" },
        { id: "eval-02", status: "pass" },
        { id: "eval-03", status: "pass" },
        { id: "eval-04", status: "fail" },
      ],
    });
    const response = await call("/admin/evals/runs/eval-now", cookies["member-jordan"]);
    expect(response.status).toBe(200);
    const body = (await response.json()) as EvalRunDetailResponse;
    expect(body.previous).toEqual({ id: "eval-prev", startedAt: 1000 });
    expect(body.newlyFailing).toEqual(["eval-01"]);
    expect(body.newlyPassing).toEqual(["eval-02"]);
    expect(body.cases.map((item) => item.id)).toEqual(["eval-01", "eval-02", "eval-03", "eval-04"]);

    const first = (await (await call("/admin/evals/runs/eval-prev", cookies["member-jordan"])).json()) as EvalRunDetailResponse;
    expect(first.previous).toBeNull();
    expect(first.newlyFailing).toEqual([]);
  });

  it("opens the newest completed run as latest, else the newest, and says so when there is none", async () => {
    const latest = () => call("/admin/evals/runs/latest", cookies["member-jordan"]);
    expect((await latest()).status).toBe(404);

    await seedRun({ id: "eval-stopped", status: "interrupted", startedAt: 1000 });
    await seedRun({ id: "eval-running", status: "running", startedAt: 2000 });
    expect(((await (await latest()).json()) as EvalRunDetailResponse).run.id).toBe("eval-running");

    await seedRun({ id: "eval-first", status: "completed", startedAt: 500, results: [{ id: "eval-01", status: "pass" }] });
    await seedRun({ id: "eval-second", status: "completed", startedAt: 600, results: [{ id: "eval-01", status: "fail" }] });
    const response = await latest();
    const body = (await response.json()) as EvalRunDetailResponse;
    expect(body.run.id).toBe("eval-second");
    expect(body.previous).toEqual({ id: "eval-first", startedAt: 500 });
    expect(body.newlyFailing).toEqual(["eval-01"]);
    expect(body).toEqual(await (await call("/admin/evals/runs/eval-second", cookies["member-jordan"])).json());
  });

  it("shows each admin only the cited source names they can read", async () => {
    const engineeringAdmin = await seedSessionUser({
      id: "admin-engineering",
      email: "lee.park@brightwell.example",
      name: "Lee Park",
      roles: ["admin"],
      departments: ["engineering"],
    });
    // Real runs store the bare file name an answer cites (fileName in search-knowledge.ts).
    const runbook = "incident-runbook.md";
    const handbook = "employee-handbook.md";
    const leakyDetail = `Expected a citation from refund-policy.md, but cited sources were: ${runbook}, ${handbook}.`;
    const cases = [
      {
        id: "eval-01",
        question: "q1",
        category: "Grounding",
        expectation: "e",
        status: "fail",
        answerType: "grounded",
        citedSources: [runbook, handbook],
        expectedSource: "refund-policy.md",
        latencyMs: 1000,
        detail: leakyDetail,
      },
      {
        id: "eval-02",
        question: "q2",
        category: "Grounding",
        expectation: "e",
        status: "pass",
        answerType: "grounded",
        citedSources: [handbook],
        expectedSource: handbook,
        latencyMs: 1000,
        detail: `Grounded answer cited ${handbook} as expected.`,
      },
    ];
    await env.OPERATIONS_DB.prepare(
      `INSERT INTO eval_runs (id, owner_principal_id, status, total, passed, started_at, finished_at, results_json, heartbeat_at)
       VALUES ('eval-acl', 'admin-engineering', 'completed', 2, 1, 1000, 2000, ?, 1000)`,
    )
      .bind(JSON.stringify(cases))
      .run();

    const asOperations = (await (await call("/admin/evals/runs/eval-acl", cookies["member-jordan"])).json()) as EvalRunDetailResponse;
    expect(asOperations.cases[0].citedSources).toEqual([handbook]);
    expect(asOperations.cases[0].detail).toBe("Some cited sources are hidden because you can't read them.");
    expect(JSON.stringify(asOperations)).not.toContain(runbook);
    expect(asOperations.cases[1]).toMatchObject({ citedSources: [handbook], detail: cases[1].detail });

    const asEngineering = (await (await call("/admin/evals/runs/eval-acl", engineeringAdmin)).json()) as EvalRunDetailResponse;
    expect(asEngineering.cases[0]).toMatchObject({ citedSources: [runbook, handbook], detail: leakyDetail });
  });

  it("answers 404 for an unknown or malformed run id", async () => {
    expect((await call("/admin/evals/runs/eval-missing", cookies["member-jordan"])).status).toBe(404);
    expect((await call("/admin/evals/runs/%E0%A4%A", cookies["member-jordan"])).status).toBe(404);
  });
});

describe("eval run steps", () => {
  it("answers one case per step, queues the next and completes after the last", async () => {
    await seedRun({ id: "eval-steps", status: "running", startedAt: Date.now() });
    for (let index = 0; index < MANUAL_EVAL_SET.length; index += 1) {
      await step("eval-steps");
      const state = await loadEvalRunState(env.OPERATIONS_DB, "eval-steps");
      expect(state?.cases).toHaveLength(index + 1);
    }
    const state = await loadEvalRunState(env.OPERATIONS_DB, "eval-steps");
    expect(state?.status).toBe("completed");
    expect(state?.cases.map((item) => item.id)).toEqual(MANUAL_EVAL_SET.map((item) => item.id));
    expect(state?.cases.every((item) => item.status === "fail" && typeof item.latencyMs === "number")).toBe(true);
    expect(state?.cases[0].expectedSource).toBe("support-sla-policy.md");
    // One message per step after the first: the last case queues nothing.
    expect(sent).toHaveLength(MANUAL_EVAL_SET.length - 1);

    // A late repeat of a step changes nothing.
    await step("eval-steps");
    expect((await loadEvalRunState(env.OPERATIONS_DB, "eval-steps"))?.cases).toHaveLength(MANUAL_EVAL_SET.length);
    expect(sent).toHaveLength(MANUAL_EVAL_SET.length - 1);
  });

  it("stores a repeated delivery of the same step once", async () => {
    await seedRun({ id: "eval-dup", status: "running", startedAt: Date.now() });
    const state = await loadEvalRunState(env.OPERATIONS_DB, "eval-dup");
    const result = { ...state!, cases: [] };
    const caseResult = {
      id: "eval-01",
      question: "q",
      category: "Grounding" as const,
      expectation: "e",
      status: "pass" as const,
      answerType: "grounded",
      citedSources: [],
      detail: "d",
    };
    const append = () =>
      appendEvalCase(env.OPERATIONS_DB, {
        runId: "eval-dup",
        index: 0,
        stored: result.cases,
        result: caseResult,
        total: result.total,
        answerModel: "m",
        now: Date.now(),
      });
    expect(await append()).toBe(true);
    expect(await append()).toBe(false);
    expect((await loadEvalRunState(env.OPERATIONS_DB, "eval-dup"))?.cases).toHaveLength(1);
  });

  it("stops a run whose starter is no longer an admin, without answering", async () => {
    await env.OPERATIONS_DB.prepare(
      `INSERT INTO eval_runs (id, owner_principal_id, status, total, passed, started_at, results_json, heartbeat_at)
       VALUES ('eval-member', 'member-maya', 'running', ?, 0, ?, '[]', ?)`,
    )
      .bind(MANUAL_EVAL_SET.length, Date.now(), Date.now())
      .run();
    await step("eval-member");
    const state = await loadEvalRunState(env.OPERATIONS_DB, "eval-member");
    expect(state?.status).toBe("interrupted");
    expect(state?.cases).toEqual([]);
    expect(sent).toEqual([]);
  });

  it("stops a run whose starter was removed, without calling the model", async () => {
    const starter = await seedSessionUser({
      id: "admin-removed-starter",
      email: "sam.ortiz@brightwell.example",
      name: "Sam Ortiz",
      roles: ["admin"],
      departments: ["operations"],
    });
    const started = await call("/admin/evals/runs", starter, "POST");
    expect(started.status).toBe(202);
    const { run } = (await started.json()) as EvalRunStartResponse;
    expect(
      await removePerson(env.OPERATIONS_DB, "admin-removed-starter", { actorId: "member-jordan", requestId: "req-remove" }),
    ).toEqual({ status: "changed" });

    let modelCalls = 0;
    const countingRuntime = {
      ...createDemoRuntime(),
      stream: () => {
        modelCalls += 1;
        throw new Error("model offline in this test");
      },
    };
    sent = [];
    await advanceEvalRun({
      operations: env.OPERATIONS_DB,
      runId: run.id,
      queue,
      turn: {
        corpus: env.CORPUS_DB,
        runtime: countingRuntime,
        lockFor: (conversationId: string) => env.CONVERSATION.getByName(conversationId),
      },
    });
    const state = await loadEvalRunState(env.OPERATIONS_DB, run.id);
    expect(state?.status).toBe("interrupted");
    expect(state?.cases).toEqual([]);
    expect(modelCalls).toBe(0);
    expect(sent).toEqual([]);
  });

  it("does nothing for a finished or unknown run", async () => {
    await seedRun({ id: "eval-done", status: "completed", startedAt: 1, results: [{ id: "eval-01", status: "pass" }] });
    await step("eval-done");
    await step("eval-unknown");
    expect((await loadEvalRunState(env.OPERATIONS_DB, "eval-done"))?.cases).toHaveLength(1);
    expect(sent).toEqual([]);
  });

  it("interrupts a quiet run on the scheduled tick", async () => {
    await seedRun({ id: "eval-quiet", status: "running", startedAt: Date.now() - EVAL_RUN_STALE_MS - 60_000 });
    await seedRun({ id: "eval-busy", status: "running", startedAt: Date.now() - EVAL_RUN_STALE_MS - 60_000, heartbeatAt: Date.now() });
    await worker.scheduled({} as never, sessionEnv);
    expect((await loadEvalRunState(env.OPERATIONS_DB, "eval-quiet"))?.status).toBe("interrupted");
    expect((await loadEvalRunState(env.OPERATIONS_DB, "eval-busy"))?.status).toBe("running");
  });
});

describe("eval run messages on the Brain queue", () => {
  it("tells an eval step from an approval resume, and refuses a malformed step", () => {
    expect(parseEvalRunMessage({ kind: "eval_run", runId: "eval-1" })).toEqual({ kind: "eval_run", runId: "eval-1" });
    expect(parseEvalRunMessage({ runId: "run-1", idempotencyKey: "k" })).toBeNull();
    expect(() => parseEvalRunMessage({ kind: "eval_run", runId: "eval-1", extra: true })).toThrow();
    expect(() => parseEvalRunMessage({ kind: "eval_run", runId: "bad id with spaces" })).toThrow();
  });

  it("acks a step for a finished run and retries a malformed one", async () => {
    await seedRun({ id: "eval-acked", status: "completed", startedAt: 1, results: [] });
    const batch = createMessageBatch("useful-brain-approval-resume-test", [
      { id: "m-ok", timestamp: new Date(), attempts: 1, body: { kind: "eval_run", runId: "eval-acked" } },
      { id: "m-bad", timestamp: new Date(), attempts: 1, body: { kind: "eval_run", runId: 7 } },
    ]);
    const ctx = createExecutionContext();
    await worker.queue(batch, sessionEnv, ctx);
    const result = await getQueueResult(batch, ctx);
    expect(result.explicitAcks).toEqual(["m-ok"]);
    expect(result.retryMessages.map((message) => message.msgId)).toEqual(["m-bad"]);
  });
});
