import { createExecutionContext, createMessageBatch, getQueueResult, waitOnExecutionContext } from "cloudflare:test";
import { env } from "cloudflare:workers";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import worker from "../src";
import {
  EVAL_EXTRA_ASKS_PER_RUN,
  EVAL_QUESTION_TRIES,
  EVAL_STEP_DELAY_SECONDS,
  advanceEvalRun,
  parseEvalRunMessage,
  type EvalRunMessage,
  type EvalRunQueue,
} from "../../../src/lib/brain/eval-run";
import { AGENT_BUDGETS } from "../../../src/lib/agent/budgets";
import { EMBEDDING_MODEL } from "../../../src/lib/embeddings/instructions";
import { RERANKER_MODEL } from "../../../src/lib/retrieve/rerank";
import { PROMPT_VERSION } from "../../../src/lib/answer/contract";
import {
  EVAL_RUNS_PER_DAY,
  type EvalRunDetailResponse,
  type EvalRunsResponse,
  type EvalRunStartResponse,
} from "../../../src/lib/contracts/admin-metrics";
import { DEMO_MODEL_ID, createDemoRuntime } from "../../../src/lib/demo/demo-runtime";
import { answerConfigVersion } from "../../../src/lib/models/answer-model";
import { CHAT_MODEL_ID } from "../../../src/lib/models/selection";
import { askedQuestion, withAnswerKey } from "../../../src/lib/eval/asked-questions";
import { brightwellSeedDocuments } from "../../../src/lib/eval/brightwell-seed";
import { activeGenerationId, promoteGeneration } from "../../../src/lib/store/corpus-d1";
import { seedCorpusDocuments } from "../../../src/lib/store/corpus-seed";
import {
  EVAL_RUN_STALE_MS,
  appendEvalCase,
  loadEvalRunState,
  type StoredEvalCase,
} from "../../../src/lib/store/eval-runs";
import { removePerson } from "../../../src/lib/store/people";
import { personaCookies } from "./admin-helpers";
import { seedSessionUser } from "./seed";

const IncomingRequest = Request<unknown, IncomingRequestCfProperties>;
let cookies: Awaited<ReturnType<typeof personaCookies>>;
let engineering: string;
let generationId: string;
let sent: EvalRunMessage[] = [];
let delays: (number | undefined)[] = [];

const queue = {
  send: async (message: EvalRunMessage, options?: { delaySeconds: number }) => {
    sent.push(message);
    delays.push(options?.delaySeconds);
  },
};

const RELEASE_NOTES = "bw_engineering_hub_release_notes_2026"; // everyone: bw001 and bw002
const MAINTENANCE = "bw_operations_scheduled_maintenance_policy"; // Operations and Engineering: bw050
const ARCHITECTURE = "bw_engineering_platform_architecture_overview"; // Engineering only: bw003

/** The 11 questions no document covers, which every run asks. */
const UNCOVERED = ["bw109", "bw110", "bw111", "bw112", "bw113", "bw114", "bw115", "bw116", "bw118", "bw119", "bw120"];
/** What Jordan, an admin in Operations, can be asked over the three documents, in the set's order. */
const JORDANS = ["bw001", "bw002", "bw050", ...UNCOVERED];

const sessionEnv = {
  ...env,
  IDENTITY_MODE: "session",
  LOOPBACK_RUNTIME: "false",
  LOOPBACK_SUBJECT: "",
  APPROVAL_RESUME_QUEUE: queue,
} as unknown as typeof env;

async function call(path: string, cookie?: string, method = "GET", over: Record<string, unknown> = {}): Promise<Response> {
  const ctx = createExecutionContext();
  const response = await worker.fetch(
    new IncomingRequest(`https://brain.internal${path}`, { method, headers: cookie ? { cookie } : {} }),
    { ...sessionEnv, ...over },
    ctx,
  );
  await waitOnExecutionContext(ctx);
  return response;
}

/** A model that never answers: every case fails without a model call, which is all the step logic needs. */
const offlineRuntime = { ...createDemoRuntime(), stream: () => { throw new Error("model offline in this test"); } };

const step = (runId: string, index: number | null = 0, runtime: unknown = offlineRuntime, on: EvalRunQueue = queue) =>
  advanceEvalRun({
    operations: env.OPERATIONS_DB,
    corpus: env.CORPUS_DB,
    runId,
    index,
    attempt: 1,
    queue: on,
    turn: {
      corpus: env.CORPUS_DB,
      runtime: runtime as typeof offlineRuntime,
      lockFor: (conversationId: string) => env.CONVERSATION.getByName(conversationId),
    },
  });

/** A stored result: it cites what its question needs when it passes, and nothing when it fails. */
function result(id: string, status: StoredEvalCase["status"] = "pass", over: Partial<StoredEvalCase> = {}): StoredEvalCase {
  const { category, expectedDocumentIds } = askedQuestion(id);
  const refuses = category === "unanswerable";
  return {
    id,
    category,
    status,
    answerType: refuses === (status === "pass") ? "insufficient_evidence" : "grounded",
    citedDocumentIds: status === "pass" ? expectedDocumentIds : [],
    latencyMs: 1000,
    ...over,
  };
}

async function seedRun(input: {
  id: string;
  status: "running" | "completed" | "interrupted";
  startedAt: number;
  heartbeatAt?: number;
  owner?: string;
  total?: number;
  results?: { status: string }[];
}): Promise<void> {
  const results = input.results ?? [];
  await env.OPERATIONS_DB.prepare(
    `INSERT INTO eval_runs (id, owner_principal_id, status, total, passed, started_at, finished_at, results_json, corpus_generation_id, heartbeat_at, prompt_version, retrieval_config_version)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  )
    .bind(
      input.id,
      input.owner ?? "member-jordan",
      input.status,
      input.total ?? (results.length || JORDANS.length),
      results.filter((item) => item.status === "pass").length,
      input.startedAt,
      input.status === "running" ? null : input.startedAt + 1000,
      JSON.stringify(results),
      generationId,
      input.heartbeatAt ?? input.startedAt,
      PROMPT_VERSION,
      withAnswerKey(answerConfigVersion({})),
    )
    .run();
}

const open = async (id: string, cookie = cookies["member-jordan"]) =>
  (await (await call(`/admin/evals/runs/${id}`, cookie)).json()) as EvalRunDetailResponse;

beforeAll(async () => {
  cookies = await personaCookies();
  engineering = await seedSessionUser({
    id: "admin-engineering",
    email: "lee.park@brightwell.example",
    name: "Lee Park",
    roles: ["admin"],
    departments: ["engineering"],
  });
  const documents = brightwellSeedDocuments().filter((document) =>
    [RELEASE_NOTES, MAINTENANCE, ARCHITECTURE].includes(document.documentId),
  );
  await promoteGeneration(env.CORPUS_DB, (await seedCorpusDocuments({ db: env.CORPUS_DB, documents })).generationId);
  generationId = (await activeGenerationId(env.CORPUS_DB))!;
});

beforeEach(async () => {
  sent = [];
  delays = [];
  await env.OPERATIONS_DB.prepare(`DELETE FROM eval_runs`).run();
});

/** Stops the clock, so a run that starts just before midnight UTC stays on one day. */
const stopClock = () => vi.useFakeTimers({ toFake: ["Date"] });
afterEach(() => {
  vi.useRealTimers();
});

it.each([
  ["GET", "/admin/evals/runs"],
  ["GET", "/admin/evals/runs/latest"],
  ["POST", "/admin/evals/runs"],
])("a company's own install has no evals: %s %s is a 404", async (method, path) => {
  expect((await call(path, cookies["member-jordan"], method, { RUNTIME_ENV: "production", RESOURCES_PROVISIONED: "true", MODELS: {} })).status).toBe(404);
  expect(sent).toEqual([]);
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
    expect(run).toMatchObject({ status: "running", total: JORDANS.length, done: 0, startedBy: "Jordan Ellis" });
    expect(run.corpusGenerationId).toMatch(/\S/);
    expect(run.promptVersion).toMatch(/\S/);
    expect(run.retrievalConfigVersion).toMatch(/^real-stack\|.*\|effort-high\|key-[0-9a-f]{12}$/);
    expect(sent).toEqual([{ kind: "eval_run", runId: run.id, index: 0 }]);

    const second = await call("/admin/evals/runs", cookies["member-jordan"], "POST");
    expect(second.status).toBe(409);
    expect(await second.json()).toMatchObject({ code: "CONFLICT" });
    expect(sent).toHaveLength(1);
  });

  it("asks each admin only about documents they can read, and tells them how many questions that is", async () => {
    const askable = async (cookie: string) =>
      ((await (await call("/admin/evals/runs", cookie)).json()) as EvalRunsResponse).askable;
    expect(await askable(cookies["member-jordan"])).toBe(JORDANS.length);
    // Lee also reads the architecture overview, which one more question needs.
    expect(await askable(engineering)).toBe(JORDANS.length + 1);
  });

  it("refuses an admin who can read none of the documents, instead of scoring refusals only", async () => {
    await env.CORPUS_DB.prepare(`UPDATE corpus_state SET active_generation_id = NULL`).run();
    try {
      const refused = await call("/admin/evals/runs", cookies["member-jordan"], "POST");
      expect(refused.status).toBe(409);
      expect(await refused.json()).toMatchObject({ message: expect.stringContaining("aren't in the library or that you can't read") });
      expect(sent).toEqual([]);
    } finally {
      await env.CORPUS_DB.prepare(`UPDATE corpus_state SET active_generation_id = ?`).bind(generationId).run();
    }
  });

  it("starts a few runs a day at most, whoever asks, and doesn't count one that never got an answer", async () => {
    stopClock();
    const midnight = Date.now() - (Date.now() % 86_400_000);
    await seedRun({ id: "eval-yesterday", status: "completed", startedAt: midnight - 1, results: [result("bw001")] });
    await seedRun({ id: "eval-unasked", status: "interrupted", startedAt: midnight });
    for (let index = 0; index < EVAL_RUNS_PER_DAY; index += 1) {
      const started = await call("/admin/evals/runs", index % 2 ? engineering : cookies["member-jordan"], "POST");
      expect(started.status).toBe(202);
      const { run } = (await started.json()) as EvalRunStartResponse;
      await env.OPERATIONS_DB.prepare(`UPDATE eval_runs SET status = 'completed' WHERE id = ?`).bind(run.id).run();
    }
    sent = [];
    const refused = await call("/admin/evals/runs", engineering, "POST");
    expect(refused.status).toBe(429);
    expect(await refused.json()).toMatchObject({ code: "RATE_LIMITED", message: expect.stringContaining("3 times a day") });
    expect(sent).toEqual([]);
  });

  it("interrupts a run whose worker went quiet, so a new run can start", async () => {
    const old = Date.now() - EVAL_RUN_STALE_MS - 60_000;
    await seedRun({ id: "eval-stuck", status: "running", startedAt: old });
    const started = await call("/admin/evals/runs", cookies["member-jordan"], "POST");
    expect(started.status).toBe(202);
    expect((await loadEvalRunState(env.OPERATIONS_DB, "eval-stuck"))?.status).toBe("interrupted");
  });

  it("lists every admin's runs, newest first, with what each answered", async () => {
    await seedRun({ id: "eval-a", status: "completed", startedAt: 1000, total: 12, results: [result("bw001"), result("bw109")] });
    await seedRun({ id: "eval-b", status: "completed", startedAt: 2000, total: 12, results: [result("bw001", "fail"), result("bw109")] });
    const response = await call("/admin/evals/runs", engineering);
    expect(response.status).toBe(200);
    const body = (await response.json()) as EvalRunsResponse;
    expect(body.runs.map((run) => run.id)).toEqual(["eval-b", "eval-a"]);
    // Only the question a document covers has a document to cite.
    expect(body.runs[1]).toMatchObject({ passed: 2, done: 2, expectedSources: 1, expectedCited: 1, medianLatencyMs: 1000 });
    expect(body.runs[0]).toMatchObject({ passed: 1, expectedSources: 1, expectedCited: 0, previousId: "eval-a" });
  });

  it("never lists, opens or compares a run of the old set of 10, and keeps its row", async () => {
    const old = Array.from({ length: 10 }, (_, index) => ({
      id: `eval-${String(index + 1).padStart(2, "0")}`,
      question: "What is the refund window?",
      category: "Grounding",
      expectation: "Cite it.",
      status: "pass",
      answerType: "grounded",
      citedSources: ["refund-policy.md"],
      detail: "d",
    }));
    await seedRun({ id: "eval-old", status: "completed", startedAt: 1000, results: old });
    await seedRun({ id: "eval-old-stopped", status: "interrupted", startedAt: 1500, total: 10 });
    expect((await call("/admin/evals/runs/latest", cookies["member-jordan"])).status).toBe(404);
    await seedRun({ id: "eval-new", status: "completed", startedAt: 2000, results: JORDANS.map((id) => result(id)) });
    await seedRun({ id: "eval-old-newest", status: "completed", startedAt: 2500, results: old });
    expect((await open("latest")).run.id).toBe("eval-new");
    const { runs } = (await (await call("/admin/evals/runs", cookies["member-jordan"])).json()) as EvalRunsResponse;
    expect(runs.map((run) => [run.id, run.previousId])).toEqual([["eval-new", null]]);
    expect((await open("eval-new")).previous).toBeNull();
    expect((await call("/admin/evals/runs/eval-old", cookies["member-jordan"])).status).toBe(404);
    expect(await env.OPERATIONS_DB.prepare(`SELECT COUNT(*) AS n FROM eval_runs`).first()).toEqual({ n: 4 });
  });

  it("opens the newest completed run as latest, else the newest, and says so when there is none", async () => {
    const latest = () => call("/admin/evals/runs/latest", cookies["member-jordan"]);
    expect((await latest()).status).toBe(404);

    await seedRun({ id: "eval-stopped", status: "interrupted", startedAt: 1000 });
    await seedRun({ id: "eval-running", status: "running", startedAt: 2000 });
    expect(((await (await latest()).json()) as EvalRunDetailResponse).run.id).toBe("eval-running");

    await seedRun({ id: "eval-first", status: "completed", startedAt: 500, results: JORDANS.map((id) => result(id)) });
    // As many questions, one of them another: newer than eval-first, but not what the latest run is compared with.
    const others = JORDANS.map((id) => result(id === "bw050" ? "bw003" : id));
    await seedRun({ id: "eval-other", status: "completed", startedAt: 550, results: others });
    const second = JORDANS.map((id) => result(id, id === "bw001" ? "fail" : "pass"));
    await seedRun({ id: "eval-second", status: "completed", startedAt: 600, results: second });
    const body = (await (await latest()).json()) as EvalRunDetailResponse;
    expect(body.run.id).toBe("eval-second");
    expect(body.previous).toEqual({ id: "eval-first", startedAt: 500 });
    expect(body.newlyFailing).toEqual(["bw001"]);
    expect(body).toEqual(await open("eval-second"));
  });

  it("details a run with what flipped since the last completed run that asked the same questions", async () => {
    const all = (failing: string[], ids = JORDANS) => ids.map((id) => result(id, failing.includes(id) ? "fail" : "pass"));
    const others = JORDANS.map((id) => (id === "bw050" ? "bw003" : id)).sort();
    await seedRun({ id: "eval-prev", status: "completed", startedAt: 1000, results: all(["bw002"]) });
    await seedRun({ id: "eval-broken", status: "interrupted", startedAt: 1500, total: JORDANS.length, results: all([]).slice(0, 2) });
    // As many questions, one of them another: nothing to compare with.
    await seedRun({ id: "eval-other", status: "completed", startedAt: 1800, results: all([], others) });
    await seedRun({ id: "eval-now", status: "completed", startedAt: 2000, results: all(["bw001"]) });
    const body = await open("eval-now");
    expect(body.previous).toEqual({ id: "eval-prev", startedAt: 1000 });
    expect(body.run.previousId).toBe("eval-prev");
    expect(body.newlyFailing).toEqual(["bw001"]);
    expect(body.newlyPassing).toEqual(["bw002"]);
    expect(body.cases.map((item) => item.id)).toEqual(JORDANS);

    const first = await open("eval-prev");
    expect(first.previous).toBeNull();
    expect(first.newlyFailing).toEqual([]);
    expect((await open("eval-other")).previous).toBeNull();
    // Only a finished run is compared, however far another one got.
    await seedRun({ id: "eval-unanswered", status: "running", startedAt: 3000, total: JORDANS.length });
    await seedRun({ id: "eval-partial", status: "interrupted", startedAt: 3001, total: JORDANS.length, results: all(["bw001"]).slice(0, 2) });
    for (const id of ["eval-unanswered", "eval-partial"]) {
      expect(await open(id)).toMatchObject({ previous: null, newlyFailing: [], newlyPassing: [], fullCheckPassed: null });
    }
    await env.OPERATIONS_DB.prepare(`DELETE FROM eval_runs WHERE started_at >= 3000`).run();
    const { runs } = (await (await call("/admin/evals/runs", cookies["member-jordan"])).json()) as EvalRunsResponse;
    expect(runs.map((run) => run.previousId)).toEqual(["eval-prev", null, null, null]);
  });

  it("never compares a run with one scored by another answer key, or with the full check when its key is older", async () => {
    const scoredBy = async (id: string, startedAt: number, config: string) => {
      await seedRun({ id, status: "completed", startedAt, results: JORDANS.map((question) => result(question)) });
      await env.OPERATIONS_DB.prepare(`UPDATE eval_runs SET retrieval_config_version = ? WHERE id = ?`).bind(config, id).run();
    };
    const settings = answerConfigVersion({});
    await scoredBy("eval-no-key-1", 1000, settings);
    await scoredBy("eval-no-key-2", 2000, settings);
    await scoredBy("eval-other-key", 3000, `${settings}|key-0123456789ab`);
    await scoredBy("eval-now-1", 4000, withAnswerKey(settings));
    await scoredBy("eval-now-2", 5000, withAnswerKey("other-settings"));
    const { runs } = (await (await call("/admin/evals/runs", cookies["member-jordan"])).json()) as EvalRunsResponse;
    expect(runs.map((run) => [run.id, run.previousId])).toEqual([
      ["eval-now-2", "eval-now-1"],
      ["eval-now-1", null],
      ["eval-other-key", null],
      ["eval-no-key-2", "eval-no-key-1"],
      ["eval-no-key-1", null],
    ]);
    expect(await open("eval-now-1")).toMatchObject({ previous: null, newlyFailing: [], newlyPassing: [] });
    expect((await open("eval-now-2")).previous?.id).toBe("eval-now-1");
    expect((await open("eval-now-1")).fullCheckPassed).toBe(JORDANS.length);
    expect((await open("eval-other-key")).fullCheckPassed).toBeNull();
    expect((await open("eval-no-key-2")).fullCheckPassed).toBeNull();
  });

  it("counts the questions an admin can't read, and says nothing else about them", async () => {
    const ids = ["bw001", "bw003", "bw109"];
    await seedRun({ id: "eval-before", owner: "admin-engineering", status: "completed", startedAt: 500, total: 15, results: ids.map((id) => result(id)) });
    const results = [
      result("bw001", "fail", { answerType: "grounded", citedDocumentIds: [RELEASE_NOTES, ARCHITECTURE] }),
      result("bw003", "fail", { latencyMs: 7777 }),
      result("bw109", "fail", { citedDocumentIds: [ARCHITECTURE] }),
    ];
    await seedRun({ id: "eval-acl", owner: "admin-engineering", status: "completed", startedAt: 1000, total: 15, results });

    const mine = await open("eval-acl", engineering);
    expect(mine.cases.map((item) => item.id)).toEqual(ids);
    expect(mine.hidden).toBe(0);
    expect(mine.newlyFailing).toEqual(ids);
    const [notes, overview] = [mine.cases[0].cited[0], mine.cases[1].expected[0]];
    expect(mine.cases[0]).toMatchObject({ question: askedQuestion("bw001").query, cited: [notes, overview], citedHidden: false });

    const theirs = await open("eval-acl");
    expect(theirs.cases.map((item) => item.id)).toEqual(["bw001", "bw109"]);
    expect(theirs.hidden).toBe(1);
    expect(theirs.newlyFailing).toEqual(["bw001", "bw109"]);
    expect(theirs.cases[0]).toMatchObject({ cited: [notes], citedHidden: true });
    expect(theirs.cases[1]).toMatchObject({ question: askedQuestion("bw109").query, cited: [], citedHidden: true });
    expect([theirs.run.done, theirs.run.scored, theirs.run.passed, theirs.fullCheckPassed]).toEqual([3, 2, 0, 2]);
    const text = JSON.stringify(theirs);
    for (const hidden of [overview, ARCHITECTURE, "bw003", askedQuestion("bw003").query, "7777"]) {
      expect(text).not.toContain(hidden);
    }
  });

  it.each(["running", "interrupted", "completed"] as const)(
    "sends the same %s run whatever became of a question the admin can't read",
    async (status) => {
      const read = async (hidden: StoredEvalCase) => {
        await env.OPERATIONS_DB.prepare(`DELETE FROM eval_runs`).run();
        const results = [result("bw001"), hidden, result("bw109")];
        const before = [result("bw001"), result("bw003"), result("bw109")];
        await seedRun({ id: "eval-before", owner: "admin-engineering", status: "completed", startedAt: 500, total: 15, results: before });
        await seedRun({ id: "eval-now", owner: "admin-engineering", status, startedAt: 1000, total: 15, results });
        const list = (await (await call("/admin/evals/runs", cookies["member-jordan"])).json()) as EvalRunsResponse;
        return { list, detail: await open("eval-now") };
      };
      const passed = await read(result("bw003"));
      expect(passed.detail.run).toMatchObject({ done: 3, scored: 2, unchecked: 0, passed: 2, expectedSources: 1, expectedCited: 1 });
      expect(passed.list.runs[0]).toEqual(passed.detail.run);
      expect(await read(result("bw003", "fail", { answerType: "error", latencyMs: 9000 }))).toEqual(passed);
      expect(await read(result("bw003", "unchecked", { citedDocumentIds: [], latencyMs: 9000, tries: 3 }))).toEqual(passed);
    },
  );

  it("answers 404 for an unknown or malformed run id", async () => {
    expect((await call("/admin/evals/runs/eval-missing", cookies["member-jordan"])).status).toBe(404);
    expect((await call("/admin/evals/runs/%E0%A4%A", cookies["member-jordan"])).status).toBe(404);
  });
});

describe("eval run steps", () => {
  it("answers one question per step as its starter, waits before the next and completes after the last", async () => {
    await seedRun({ id: "eval-steps", status: "running", startedAt: Date.now() });
    for (let index = 0; index < JORDANS.length; index += 1) {
      await step("eval-steps", index);
      const state = await loadEvalRunState(env.OPERATIONS_DB, "eval-steps");
      expect(state?.cases).toHaveLength(index + 1);
    }
    const state = await loadEvalRunState(env.OPERATIONS_DB, "eval-steps");
    expect(state?.status).toBe("completed");
    expect(state?.cases.map((item) => item.id)).toEqual(JORDANS);
    expect(state?.cases.every((item) => item.status === "fail" && typeof item.latencyMs === "number")).toBe(true);
    // A row holds ids and outcomes only: no question, answer or error text that a later reader would have to be kept from.
    expect(Object.keys(state!.cases[0]).sort()).toEqual(["answerType", "category", "citedDocumentIds", "id", "latencyMs", "status"]);
    // One message per step after the first: the last case queues nothing.
    expect(sent.map((message) => message.index)).toEqual(JORDANS.map((_, index) => index).slice(1));
    expect(delays).toEqual(Array.from({ length: JORDANS.length - 1 }, () => EVAL_STEP_DELAY_SECONDS));

    // A late repeat of a step changes nothing.
    await step("eval-steps", JORDANS.length - 1);
    expect((await loadEvalRunState(env.OPERATIONS_DB, "eval-steps"))?.cases).toHaveLength(JORDANS.length);
    expect(sent).toHaveLength(JORDANS.length - 1);
  });

  it("asks a question once however often its step is delivered, and still waits before the next", async () => {
    await seedRun({ id: "eval-twice", status: "running", startedAt: Date.now() });
    const answered = async () => (await loadEvalRunState(env.OPERATIONS_DB, "eval-twice"))!.cases.map((item) => item.id);
    await step("eval-twice", 0);
    await step("eval-twice", 0);
    expect(await answered()).toEqual(["bw001"]);
    await step("eval-twice", 1);
    await step("eval-twice", 1);
    expect(await answered()).toEqual(["bw001", "bw002"]);
    expect(sent.map((message) => message.index)).toEqual([1, 1, 2, 2]);
    expect(new Set(delays)).toEqual(new Set([EVAL_STEP_DELAY_SECONDS]));

    // A step further back than the last answer has nothing left to do.
    sent = [];
    await step("eval-twice", 0);
    expect(await answered()).toEqual(["bw001", "bw002"]);
    expect(sent).toEqual([]);
  });

  it("carries on after a failed send, without asking the answered question again", async () => {
    await seedRun({ id: "eval-unsent", status: "running", startedAt: Date.now() });
    const down: EvalRunQueue = { send: async () => { throw new Error("queue down"); } };
    await expect(step("eval-unsent", 0, offlineRuntime, down)).rejects.toThrow("queue down");
    await step("eval-unsent", 0);
    expect((await loadEvalRunState(env.OPERATIONS_DB, "eval-unsent"))?.cases).toHaveLength(1);
    expect(sent).toEqual([{ kind: "eval_run", runId: "eval-unsent", index: 1 }]);
  });

  it("stops a run whose step came from the code before steps had an index", async () => {
    await seedRun({ id: "eval-deployed", status: "running", startedAt: Date.now(), total: 10 });
    await step("eval-deployed", null);
    expect(await loadEvalRunState(env.OPERATIONS_DB, "eval-deployed")).toMatchObject({ status: "interrupted", cases: [] });
    expect(sent).toEqual([]);
  });

  it("stores a repeated delivery of the same step once", async () => {
    await seedRun({ id: "eval-dup", status: "running", startedAt: Date.now() });
    const state = await loadEvalRunState(env.OPERATIONS_DB, "eval-dup");
    const append = () =>
      appendEvalCase(env.OPERATIONS_DB, {
        runId: "eval-dup",
        index: 0,
        stored: [],
        result: result("bw001"),
        total: state!.total,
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
      .bind(JORDANS.length, Date.now(), Date.now())
      .run();
    await step("eval-member");
    const state = await loadEvalRunState(env.OPERATIONS_DB, "eval-member");
    expect(state?.status).toBe("interrupted");
    expect(state?.cases).toEqual([]);
    expect(sent).toEqual([]);
  });

  it("stops a run when what its starter can read changed, without asking anything more", async () => {
    await seedRun({ id: "eval-widened", owner: "admin-engineering", status: "running", startedAt: Date.now(), total: JORDANS.length });
    await step("eval-widened");
    expect(await loadEvalRunState(env.OPERATIONS_DB, "eval-widened")).toMatchObject({ status: "interrupted", cases: [] });
    expect(sent).toEqual([]);
  });

  it("stops a run when another generation went live, so no run mixes two", async () => {
    await seedRun({ id: "eval-moved", status: "running", startedAt: Date.now() });
    await env.OPERATIONS_DB.prepare(`UPDATE eval_runs SET corpus_generation_id = 'g-before' WHERE id = 'eval-moved'`).run();
    await step("eval-moved");
    expect(await loadEvalRunState(env.OPERATIONS_DB, "eval-moved")).toMatchObject({ status: "interrupted", cases: [] });
  });

  it.each([
    ["prompt", "prompt_version", "grounded-answer.before"],
    ["retrieval settings", "retrieval_config_version", "real-stack-before"],
    ["model's reasoning effort", "retrieval_config_version", withAnswerKey(answerConfigVersion({}).replace("effort-high", "effort-low"))],
    ["answer key", "retrieval_config_version", answerConfigVersion({})],
    ["answer model", "answer_model", "another-model"],
  ])("stops a run when the %s changed, so no run mixes two versions of the app", async (_name, column, value) => {
    await seedRun({ id: "eval-redeployed", status: "running", startedAt: Date.now(), total: JORDANS.length, results: [result("bw001")] });
    await env.OPERATIONS_DB.prepare(`UPDATE eval_runs SET ${column} = ? WHERE id = 'eval-redeployed'`).bind(value).run();
    await step("eval-redeployed", 1);
    const state = await loadEvalRunState(env.OPERATIONS_DB, "eval-redeployed");
    expect(state?.status).toBe("interrupted");
    expect(state?.cases).toHaveLength(1);
    expect(sent).toEqual([]);
  });

  it("goes on when the answer model is the one it started with", async () => {
    await seedRun({ id: "eval-same", status: "running", startedAt: Date.now(), total: JORDANS.length, results: [result("bw001")] });
    await env.OPERATIONS_DB.prepare(`UPDATE eval_runs SET answer_model = ? WHERE id = 'eval-same'`).bind(DEMO_MODEL_ID).run();
    await step("eval-same", 1);
    expect(await loadEvalRunState(env.OPERATIONS_DB, "eval-same")).toMatchObject({ status: "running" });
    expect(sent).toHaveLength(1);
  });

  it("keeps the model it started with, so a run whose answers all errored stops when the model changes", async () => {
    const started = await call("/admin/evals/runs", cookies["member-jordan"], "POST", { MODELS: {} });
    const { run } = (await started.json()) as EvalRunStartResponse;
    expect((await loadEvalRunState(env.OPERATIONS_DB, run.id))?.answerModel).toBe(CHAT_MODEL_ID);
    const failingOn = (id: string) => ({ ...offlineRuntime, model: { ...offlineRuntime.model, id } });

    await step(run.id, 0, failingOn(CHAT_MODEL_ID));
    await step(run.id, 1, failingOn(CHAT_MODEL_ID));
    expect(await loadEvalRunState(env.OPERATIONS_DB, run.id)).toMatchObject({ status: "running", cases: [{}, {}] });
    // No question got an answer, so the page names no model.
    expect((await open(run.id)).run.answerModel).toBeNull();

    await step(run.id, 2, failingOn("another-model"));
    expect(await loadEvalRunState(env.OPERATIONS_DB, run.id)).toMatchObject({ status: "interrupted", cases: [{}, {}] });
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
    await step(run.id, 0, countingRuntime);
    const state = await loadEvalRunState(env.OPERATIONS_DB, run.id);
    expect(state?.status).toBe("interrupted");
    expect(state?.cases).toEqual([]);
    expect(modelCalls).toBe(0);
    expect(sent).toEqual([]);
  });

  it("does nothing for a finished or unknown run", async () => {
    await seedRun({ id: "eval-done", status: "completed", startedAt: 1, total: 14, results: [result("bw001")] });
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

/**
 * The models for one turn: it searches, drafts an answer with no citation, and the repair of that draft (the third chat
 * call) is refused while `limited`. Brain keeps the draft, so only the response's failed-call count shows it.
 */
function repairLimitedAi(limited: boolean) {
  let chatCalls = 0;
  return {
    run: async (_model: string, input: Record<string, unknown>) => {
      if (typeof input.query === "string" && "documents" in input) {
        return { results: (input.documents as unknown[]).map((_, index) => ({ index, relevance_score: 0.9 })) };
      }
      chatCalls += 1;
      if (chatCalls === 3 && limited) {
        throw new Error("3040: Capacity temporarily exceeded, please try again.");
      }
      const search = { id: "call-1", type: "function", function: { name: "search_knowledge", arguments: '{"query":"release notes 2026"}' } };
      const first = chatCalls === 1;
      return {
        choices: [
          {
            finish_reason: first ? "tool_calls" : "stop",
            message: first ? { content: null, tool_calls: [search] } : { content: "The release notes cover 2026." },
          },
        ],
      };
    },
  };
}

const d1Down = async (): Promise<never> => {
  throw new Error("D1_ERROR: network connection lost");
};

/** The seeded corpus, but reads for a search with this word in its query end as `read` does. */
function corpusFailingOn(word: string, read: () => Promise<never>): typeof env.CORPUS_DB {
  return {
    batch: env.CORPUS_DB.batch.bind(env.CORPUS_DB),
    prepare: (sql: string) => {
      const statement = env.CORPUS_DB.prepare(sql);
      return {
        bind: (...values: unknown[]) =>
          values.some((value) => typeof value === "string" && value.includes(word))
            ? { all: read, first: read, run: read }
            : statement.bind(...values),
        all: () => statement.all(),
        first: () => statement.first(),
        run: () => statement.run(),
      };
    },
  } as unknown as typeof env.CORPUS_DB;
}

describe("a question whose turn had a failed model call", () => {
  const ask = (runId: string, index: number, attempt: number, limited = true) =>
    advanceEvalRun({
      operations: env.OPERATIONS_DB,
      corpus: env.CORPUS_DB,
      runId,
      index,
      attempt,
      queue,
      turn: { corpus: env.CORPUS_DB, ai: repairLimitedAi(limited), lockFor: (id: string) => env.CONVERSATION.getByName(id) },
    });
  const cases = async (runId: string) => (await loadEvalRunState(env.OPERATIONS_DB, runId))!.cases;

  it("isn't scored: it's asked again, and after the last try kept out of the score as unchecked", async () => {
    await seedRun({ id: "eval-limited", status: "running", startedAt: Date.now() });
    for (let attempt = 1; attempt < EVAL_QUESTION_TRIES; attempt += 1) {
      expect(await ask("eval-limited", 0, attempt)).toBe("ask_again");
    }
    expect(await cases("eval-limited")).toEqual([]);
    expect(sent).toEqual([]);

    expect(await ask("eval-limited", 0, EVAL_QUESTION_TRIES)).toBe("done");
    expect(await cases("eval-limited")).toMatchObject([
      { id: "bw001", status: "unchecked", citedDocumentIds: [], tries: EVAL_QUESTION_TRIES },
    ]);
    expect(sent.map((message) => message.index)).toEqual([1]);
    // The same delivery again asks nothing.
    await ask("eval-limited", 0, EVAL_QUESTION_TRIES);
    expect(await cases("eval-limited")).toHaveLength(1);
  });

  it("is scored as usual when a later try goes through", async () => {
    await seedRun({ id: "eval-recovered", status: "running", startedAt: Date.now() });
    expect(await ask("eval-recovered", 0, 1)).toBe("ask_again");
    expect(await ask("eval-recovered", 0, 2, false)).toBe("done");
    const [first] = await cases("eval-recovered");
    expect(first.status).not.toBe("unchecked");
    expect(first.tries).toBe(2);
  });

  it("stops asking again once the run has used its extra tries, and still finishes", async () => {
    const spent = EVAL_EXTRA_ASKS_PER_RUN - 1;
    const earlier = [result("bw001", "pass", { tries: spent + 1 })];
    await seedRun({ id: "eval-spent", status: "running", startedAt: Date.now(), total: JORDANS.length, results: earlier });
    expect(await ask("eval-spent", 1, 1)).toBe("ask_again");
    expect(await ask("eval-spent", 1, 2)).toBe("done");
    expect(await ask("eval-spent", 2, 1)).toBe("done");
    expect((await cases("eval-spent")).map((item) => item.status)).toEqual(["pass", "unchecked", "unchecked"]);
    for (let index = 3; index < JORDANS.length; index += 1) await ask("eval-spent", index, 1);
    expect((await loadEvalRunState(env.OPERATIONS_DB, "eval-spent"))?.status).toBe("completed");
  });

  it("counts apart from passes and failures, and out of the full check's figure", async () => {
    const results = [result("bw001"), result("bw002", "unchecked", { citedDocumentIds: [] })];
    await seedRun({ id: "eval-mixed", status: "completed", startedAt: 1000, total: 12, results });
    const body = await open("eval-mixed");
    expect(body.run).toMatchObject({ done: 2, scored: 1, passed: 1, unchecked: 1, expectedSources: 1, expectedCited: 1 });
    expect(body.cases.map((item) => item.status)).toEqual(["pass", "unchecked"]);
    expect(body.fullCheckPassed).toBe(1);
  });

  it("is asked again when the failed model call fails the whole turn, and then left unchecked", async () => {
    await seedRun({ id: "eval-down", status: "running", startedAt: Date.now() });
    const down = { run: async () => { throw new Error("3040: Capacity temporarily exceeded, please try again."); } };
    const askDown = (attempt: number) =>
      advanceEvalRun({
        operations: env.OPERATIONS_DB,
        corpus: env.CORPUS_DB,
        runId: "eval-down",
        index: 0,
        attempt,
        queue,
        turn: { corpus: env.CORPUS_DB, ai: down, lockFor: (id: string) => env.CONVERSATION.getByName(id) },
      });
    expect(await askDown(1)).toBe("ask_again");
    expect(await askDown(EVAL_QUESTION_TRIES)).toBe("done");
    expect(await cases("eval-down")).toMatchObject([{ status: "unchecked", answerType: "error", citedDocumentIds: [] }]);
  });

  it("is a failed question, asked once, when the turn errors without a failed model call", async () => {
    await seedRun({ id: "eval-broke", status: "running", startedAt: Date.now() });
    // The injected runtime throws before any model call: an error that isn't the model's.
    expect(await step("eval-broke", 0)).toBe("done");
    expect(await cases("eval-broke")).toMatchObject([{ status: "fail", answerType: "error" }]);
  });

  it.each([
    ["rerank", RERANKER_MODEL],
    ["embedding", EMBEDDING_MODEL],
  ])("isn't scored when the search's %s call is refused", async (name, refused) => {
    await seedRun({ id: `eval-${name}`, status: "running", startedAt: Date.now() });
    let refusals = 0;
    // A fresh chat model for every ask: each turn searches first.
    const aiForOneTurn = () => {
      const answering = repairLimitedAi(false);
      return {
        run: async (model: string, input: Record<string, unknown>) => {
          if (model === refused) {
            refusals += 1;
            throw new Error("429: rate limited");
          }
          return model === EMBEDDING_MODEL ? { data: [Array(1024).fill(0.1)] } : answering.run(model, input);
        },
      };
    };
    const askOnce = (attempt: number) =>
      advanceEvalRun({
        operations: env.OPERATIONS_DB,
        corpus: env.CORPUS_DB,
        runId: `eval-${name}`,
        index: 0,
        attempt,
        queue,
        turn: {
          corpus: env.CORPUS_DB,
          ai: aiForOneTurn(),
          vectorize: { query: async () => ({ matches: [] }) } as never,
          lockFor: (id: string) => env.CONVERSATION.getByName(id),
        },
      });
    expect(await askOnce(1)).toBe("ask_again");
    expect(refusals).toBeGreaterThan(0);
    expect(await askOnce(EVAL_QUESTION_TRIES)).toBe("done");
    expect(await cases(`eval-${name}`)).toMatchObject([{ status: "unchecked" }]);
  });

  it("comes back to the queue after the pause, not acked", async () => {
    await seedRun({ id: "eval-queued", status: "running", startedAt: Date.now() });
    const settled: unknown[] = [];
    const message = {
      body: { kind: "eval_run", runId: "eval-queued", index: 0 },
      attempts: 1,
      ack: () => settled.push("ack"),
      retry: (options: unknown) => settled.push(options),
    };
    await worker.queue({ messages: [message] }, { ...sessionEnv, MODELS: repairLimitedAi(true) } as unknown as typeof env);
    expect(settled).toEqual([{ delaySeconds: EVAL_STEP_DELAY_SECONDS }]);
  });

  it("isn't scored when the answer came back with a search that failed", async () => {
    await seedRun({ id: "eval-half-searched", status: "running", startedAt: Date.now() });
    const search = (query: string) => ({
      id: `call-${query.split(" ")[0]}`,
      type: "function",
      function: { name: "search_knowledge", arguments: JSON.stringify({ query }) },
    });
    // A fresh chat model for every ask: two searches, then an answer from the one that worked.
    const aiForOneTurn = () => {
      let chatCalls = 0;
      return {
        run: async (_model: string, input: Record<string, unknown>) => {
          if ("documents" in input) {
            return { results: (input.documents as unknown[]).map((_, index) => ({ index, relevance_score: 0.9 })) };
          }
          chatCalls += 1;
          const message =
            chatCalls === 1
              ? { content: null, tool_calls: [search("release notes 2026"), search("zebra policy")] }
              : { content: "These release notes cover the Brightwell Hub releases shipped in 2026 [1]." };
          return { choices: [{ finish_reason: chatCalls === 1 ? "tool_calls" : "stop", message }] };
        },
      };
    };
    // D1 fails the second search only, so no model call fails.
    const corpus = corpusFailingOn("zebra", d1Down);
    const askOnce = (attempt: number) =>
      advanceEvalRun({
        operations: env.OPERATIONS_DB,
        corpus: env.CORPUS_DB,
        runId: "eval-half-searched",
        index: 0,
        attempt,
        queue,
        turn: { corpus, ai: aiForOneTurn(), lockFor: (id: string) => env.CONVERSATION.getByName(id) },
      });
    expect(await askOnce(1)).toBe("ask_again");
    expect(await cases("eval-half-searched")).toEqual([]);
    expect(await askOnce(EVAL_QUESTION_TRIES)).toBe("done");
    // Grounded: the turn kept a partial answer, and it's neither a pass nor a fail.
    expect(await cases("eval-half-searched")).toMatchObject([{ status: "unchecked", answerType: "grounded" }]);
  });

  /** One ask whose only search reads the corpus as `read` does; the model then answers. */
  const askWithFailedSearch = (runId: string, attempt: number, read: () => Promise<never>, onAnswering = () => {}) => {
    let chatCalls = 0;
    const search = { id: "call-1", type: "function", function: { name: "search_knowledge", arguments: '{"query":"zebra policy"}' } };
    const ai = {
      run: async () => {
        chatCalls += 1;
        if (chatCalls === 2) onAnswering();
        const message = chatCalls === 1 ? { content: null, tool_calls: [search] } : { content: "The release notes cover 2026." };
        return { choices: [{ finish_reason: chatCalls === 1 ? "tool_calls" : "stop", message }] };
      },
    };
    return advanceEvalRun({
      operations: env.OPERATIONS_DB,
      corpus: env.CORPUS_DB,
      runId,
      index: 0,
      attempt,
      queue,
      turn: { corpus: corpusFailingOn("zebra", read), ai, lockFor: (id: string) => env.CONVERSATION.getByName(id) },
    });
  };

  it.each(["d1", "time-limit"])("isn't scored when a failed search left the turn without an answer (%s)", async (name) => {
    const runId = `eval-search-${name}`;
    await seedRun({ id: runId, status: "running", startedAt: Date.now() });
    const timeout = AbortSignal.timeout.bind(AbortSignal);
    let limit = new AbortController();
    const spy = vi.spyOn(AbortSignal, "timeout").mockImplementation((ms) => {
      if (ms !== AGENT_BUDGETS.readToolTimeoutMs) return timeout(ms);
      limit = new AbortController();
      return limit.signal;
    });
    const hangsToTheLimit = () => {
      limit.abort(new DOMException("timed out", "TimeoutError"));
      return new Promise<never>(() => {});
    };
    const read = name === "d1" ? d1Down : hangsToTheLimit;
    try {
      expect(await askWithFailedSearch(runId, 1, read)).toBe("ask_again");
      expect(await cases(runId)).toEqual([]);
      expect(await askWithFailedSearch(runId, EVAL_QUESTION_TRIES, read)).toBe("done");
    } finally {
      spy.mockRestore();
    }
    expect(await cases(runId)).toMatchObject([{ status: "unchecked", answerType: "error", citedDocumentIds: [] }]);
  });

  it("is a failed question, asked once, when the turn used up its budget, even with a failed search in it", async () => {
    await seedRun({ id: "eval-budget", status: "running", startedAt: Date.now() });
    const realNow = Date.now;
    let offset = 0;
    const clock = vi.spyOn(Date, "now").mockImplementation(() => realNow() + offset);
    const useUpWallTime = () => {
      offset = AGENT_BUDGETS.wallTimeMs + 1_000;
    };
    try {
      expect(await askWithFailedSearch("eval-budget", 1, d1Down, useUpWallTime)).toBe("done");
    } finally {
      clock.mockRestore();
    }
    expect(await cases("eval-budget")).toMatchObject([{ status: "fail", answerType: "error" }]);
  });
});

describe("eval run messages on the Brain queue", () => {
  it("tells an eval step from an approval resume, and refuses a malformed step", () => {
    expect(parseEvalRunMessage({ kind: "eval_run", runId: "eval-1", index: 3 })).toEqual({ kind: "eval_run", runId: "eval-1", index: 3 });
    // Queued by the code before steps had an index.
    expect(parseEvalRunMessage({ kind: "eval_run", runId: "eval-1" })).toEqual({ kind: "eval_run", runId: "eval-1", index: null });
    expect(parseEvalRunMessage({ runId: "run-1", idempotencyKey: "k" })).toBeNull();
    expect(() => parseEvalRunMessage({ kind: "eval_run", runId: "eval-1", extra: true })).toThrow();
    expect(() => parseEvalRunMessage({ kind: "eval_run", runId: "eval-1", index: -1 })).toThrow();
    expect(() => parseEvalRunMessage({ kind: "eval_run", runId: "eval-1", index: "1" })).toThrow();
    expect(() => parseEvalRunMessage({ kind: "eval_run", runId: "bad id with spaces" })).toThrow();
  });

  it("acks a step for a finished run and retries a malformed one", async () => {
    await seedRun({ id: "eval-acked", status: "completed", startedAt: 1, results: [] });
    const batch = createMessageBatch("useful-brain-approval-resume-test", [
      { id: "m-ok", timestamp: new Date(), attempts: 1, body: { kind: "eval_run", runId: "eval-acked", index: 0 } },
      { id: "m-bad", timestamp: new Date(), attempts: 1, body: { kind: "eval_run", runId: 7 } },
    ]);
    const ctx = createExecutionContext();
    await worker.queue(batch, sessionEnv, ctx);
    const result = await getQueueResult(batch, ctx);
    expect(result.explicitAcks).toEqual(["m-ok"]);
    expect(result.retryMessages.map((message) => message.msgId)).toEqual(["m-bad"]);
  });
});
