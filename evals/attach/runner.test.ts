import { beforeEach, describe, expect, it } from "vitest";

import { ALL_FILES, ATTACH_CASES, HELD_OUT_CASES } from "./cases";
import type { MeteredCall } from "./meter";
import { assertLedgerHolds, assertOneSet, runAttach, RunStopped, type AttachRun, type RunnerInput } from "./runner";

/** A Brain that answers every question, unless a test says otherwise. The real one is in workers/brain/test/attach-eval.test.ts. */
const MODEL = "the-model";
const CASES = ATTACH_CASES.slice(0, 3);
const QUOTE = "This agreement renews by itself for another 24 months.";

let asked: string[];
let calls: MeteredCall[];
let capReached: boolean;
let slept: number[];
let clock: number;
let saves: AttachRun[];
/** What the next question gets instead of an answer. */
let next: Array<() => Response>;
let answer: Record<string, unknown>;

const call = (fields: Partial<MeteredCall> = {}): MeteredCall => ({ id: calls.length + 1, model: MODEL, usd: 0.01, inputTokens: 1, outputTokens: 1, searches: [], quotes: null, ...fields });
const failed = (status: number) => () => {
  calls.push(call({ usd: 0.03 }));
  return Response.json({ code: "UNAVAILABLE" }, { status });
};

async function send(path: string, init?: RequestInit): Promise<Response> {
  const { pathname, searchParams } = new URL(path, "http://brain");
  if (pathname === "/eval/state") return Response.json({ usd: calls.reduce((sum, { usd }) => sum + usd, 0), lastCall: calls.length, capReached, vectors: 1 });
  if (pathname === "/eval/calls") return Response.json(calls.filter(({ id }) => id > Number(searchParams.get("after"))));
  if (pathname === "/eval/file-text") return Response.json({ text: QUOTE });
  if (pathname === "/chat-files") return Response.json({ id: "cf-1", state: "waiting" });
  if (pathname === "/chat-files/cf-1/content") return Response.json({ id: "cf-1", state: "ready" });
  asked.push((JSON.parse(String(init?.body)) as { question: string }).question);
  const instead = next.shift();
  if (instead) return instead();
  calls.push(call({ quotes: [QUOTE, "Not in the file at all."] }), call({ searches: ['{"query":"renewal"}'] }));
  return Response.json(answer);
}

const newRun = (): AttachRun => ({ code: "abc", model: MODEL, pipeline: null, rows: [], failedTries: [] });
const input = (run: AttachRun, more: Partial<RunnerInput> = {}): RunnerInput => ({
  cases: CASES,
  rounds: 1,
  run,
  send,
  fileBytes: async () => new Uint8Array(3),
  save: (saved) => void saves.push(structuredClone(saved)),
  log: () => {},
  sleep: async (ms) => {
    slept.push(ms);
    clock += ms;
  },
  now: () => clock,
  paceMs: 15_000,
  ...more,
});

beforeEach(() => {
  asked = [];
  calls = [];
  capReached = false;
  slept = [];
  clock = 0;
  saves = [];
  next = [];
  answer = {
    answerModel: MODEL,
    promptVersion: "v1",
    retrievalConfigVersion: "r1",
    file: { state: "quoted", name: "x.docx", quotes: [QUOTE] },
    structuredAnswer: { answerType: "insufficient_evidence", paragraphs: [{ text: "No.", citations: [] }] },
    retrieval: { results: [] },
  };
});

describe("runAttach", () => {
  it("asks each question once, at the set pace, and saves it with what the model quoted, searched and cost", async () => {
    const run = await runAttach(input(newRun()));
    expect(asked).toEqual(CASES.map(({ question }) => question));
    expect(slept).toEqual([15_000, 15_000]);
    expect(saves.map(({ rows }) => rows.length)).toEqual([1, 2, 3]);
    expect(run).toMatchObject({ pipeline: "v1|r1" });
    expect(run.rows[0]).toMatchObject({ usd: 0.02, turn: { given: [QUOTE, "Not in the file at all."], searches: ['{"query":"renewal"}'], fileText: QUOTE } });
    expect(run.rows[0].score).toMatchObject({ id: "at01", given: 2, dropped: ["Not in the file at all."] });
  });

  it("goes on where a stopped run was, without asking or paying twice", async () => {
    const answered = () => {
      calls.push(call({ quotes: [QUOTE] }));
      return Response.json(answer);
    };
    next = [answered, failed(503), failed(503)];
    await expect(runAttach(input(newRun()))).rejects.toThrow(/^at02: asking: HTTP 503.*Run it again/);
    const [saved] = saves.slice(-1);
    expect(saved.failedTries.map(({ round, id, why }) => [round, id, why.slice(0, 16)])).toEqual(Array(2).fill([1, "at02", "asking: HTTP 503"]));
    expect(saved.rows.map(({ score }) => score.id)).toEqual(["at01"]);

    asked = [];
    const run = await runAttach(input(saved));
    expect(asked).toEqual(CASES.slice(1).map(({ question }) => question));
    expect(run.rows.map(({ score }) => score.id)).toEqual(["at01", "at02", "at03"]);
    asked = [];
    await runAttach(input(run));
    expect(asked).toEqual([]);
  });

  it("asks every question again in each round, and goes on in the round it stopped in", async () => {
    const run = await runAttach(input(newRun(), { cases: CASES.slice(0, 2), rounds: 2 }));
    const names = (rows: AttachRun["rows"]) => rows.map(({ round, score }) => `${round}:${score.id}`);
    expect(names(run.rows)).toEqual(["1:at01", "1:at02", "2:at01", "2:at02"]);
    asked = [];
    run.rows.splice(1, 2);
    expect(names((await runAttach(input(run, { cases: CASES.slice(0, 2), rounds: 2 }))).rows)).toEqual(["1:at01", "2:at02", "1:at02", "2:at01"]);
    expect(asked).toHaveLength(2);
  });

  it("tries a question that failed once more after a minute, saves why, and counts what both tries cost", async () => {
    next = [failed(429)];
    const run = await runAttach(input(newRun(), { cases: CASES.slice(0, 1) }));
    expect(asked).toHaveLength(2);
    expect(slept[0]).toBe(60_000);
    expect(run.rows[0].usd).toBeCloseTo(0.05);
    expect(run.failedTries).toEqual([{ round: 1, id: "at01", why: 'asking: HTTP 429 {"code":"UNAVAILABLE"}' }]);
  });

  it.each([
    ["a model call that failed behind the answer", { failedModelCalls: 1 }],
    ["a search that failed", { searchFailed: true }],
    ["a search without its vectors", { vectorDegradedCount: 1 }],
  ])("never scores an answer after %s", async (_what, fields) => {
    Object.assign(answer, fields);
    await expect(runAttach(input(newRun()))).rejects.toThrow(/failed inside the answer/);
    expect([asked.length, saves.at(-1)!.rows.length, saves.at(-1)!.failedTries.length]).toEqual([2, 0, 2]);
  });

  it("stops at once when the money stop refuses a call, also when an answer came back", async () => {
    next = [
      () => {
        capReached = true;
        return Response.json({ code: "UNAVAILABLE" }, { status: 503 });
      },
    ];
    await expect(runAttach(input(newRun()))).rejects.toThrow(/at01: the money stop refused a call/);
    expect([asked.length, saves.at(-1)!.rows.length]).toEqual([1, 0]);

    asked = [];
    capReached = true;
    await expect(runAttach(input(newRun()))).rejects.toThrow(/the money stop refused a call/);
    expect([asked.length, saves.at(-1)!.rows.length]).toEqual([1, 0]);
  });

  it.each<[string, () => void, RegExp]>([
    ["another model", () => (answer.answerModel = "other"), /answered by other/],
    ["a turn without the file pass", () => (next = [() => Response.json(answer)]), /no call looked for quotes/],
  ])("stops at once on %s", async (_what, change, why) => {
    change();
    await expect(runAttach(input(newRun()))).rejects.toThrow(why);
    expect(asked).toHaveLength(1);
  });

  it("asks nothing when the ledger holds less than the saved runs cost", async () => {
    const saved = await runAttach(input(newRun()));
    expect(() => assertLedgerHolds([saved], 0.06)).not.toThrow();
    expect(() => assertLedgerHolds([saved, saved], 0.12)).not.toThrow();
    expect(() => assertLedgerHolds([saved, saved], 0.06)).toThrow(/deleted or replaced/);
    expect(() => assertLedgerHolds([saved], 0)).toThrow(RunStopped);
  });

  it("asks a held-out question with its own file, and keeps the two sets in runs of their own", async () => {
    const added: string[] = [];
    const run = await runAttach(input(newRun(), { cases: HELD_OUT_CASES.slice(0, 1), fileBytes: async ({ name }) => (added.push(name), new Uint8Array(3)) }));
    expect([asked, added]).toEqual([[HELD_OUT_CASES[0].question], [ALL_FILES.cleaning.name]]);
    expect(() => assertOneSet(run, HELD_OUT_CASES)).not.toThrow();
    expect(() => assertOneSet(run, ATTACH_CASES)).toThrow(/holds ho01.*another --run/);
  });

  it("doesn't mix two answer pipelines in one run", async () => {
    const run = { ...newRun(), pipeline: "v0|r1" };
    await expect(runAttach(input(run))).rejects.toThrow(RunStopped);
    expect(run.rows).toEqual([]);
  });
});
