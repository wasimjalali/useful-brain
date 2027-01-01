import { readFileSync, rmSync } from "node:fs";
import path from "node:path";

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { BRIGHTWELL_CATEGORIES, BRIGHTWELL_LOCKED_FILE, BRIGHTWELL_TUNING_FILE, loadBrightwellQuestions, type BrightwellQuestion } from "./brightwell-questions";
import { brightwellSeedDocuments } from "./brightwell-seed";
import {
  assertBrightwellCorpus,
  brightwellOutputPaths,
  parseBrightwellArgs,
  scoreBrightwellAnswer,
  summarizeBrightwell,
  toEvalQuestion,
  type BrightwellAnswerScore,
} from "./live-brightwell-eval";
import { KEYWORDS_ONLY, outputPaths, runLiveLayer, TurnNotScored, type LiveLayerConfig } from "./live-northwind-eval";
import { CHAT_MODEL_ID } from "../models/selection";

const OTHER_MODEL = "google/gemini-3.8-flash";

const { questions: locked } = loadBrightwellQuestions(BRIGHTWELL_LOCKED_FILE);

const factsOf = (question: BrightwellQuestion) => (question.expectedFacts ?? []).map(([spelling]) => spelling).join(", ");

function answerCiting(documentIds: string[], text = "Twenty days.") {
  return {
    answer: text,
    structuredAnswer: {
      answerType: "grounded" as const,
      paragraphs: [{ text, citations: documentIds.map((_, index) => `S${index + 1}`) }],
    },
    retrieval: {
      results: documentIds.map((documentId, index) => ({ source: documentId, citationLabel: `S${index + 1}`, documentId })),
    },
    vectorDegradedCount: 0,
  };
}

describe("Brightwell questions on the shared scorer", () => {
  it("maps every locked category, and cross-document answers must cite every gold document", () => {
    const mapped = locked.map(toEvalQuestion);
    expect(new Set(locked.map((question) => question.category))).toEqual(new Set(BRIGHTWELL_CATEGORIES));
    for (const [index, question] of locked.entries()) {
      const expected = { cross_doc: "multi_hop", trap: "trap", unanswerable: "unanswerable", permission: "permission" }[
        question.category as string
      ];
      expect(mapped[index].category).toBe(expected ?? "factual");
    }
    const crossDoc = locked.find((question) => question.category === "cross_doc" && question.expectedDocumentIds.length > 1)!;
    const facts = factsOf(crossDoc);
    const partial = scoreBrightwellAnswer(toEvalQuestion(crossDoc), answerCiting(crossDoc.expectedDocumentIds.slice(0, 1), facts));
    const full = scoreBrightwellAnswer(toEvalQuestion(crossDoc), answerCiting(crossDoc.expectedDocumentIds, facts));
    expect([partial.status, full.status]).toEqual(["fail", "pass"]);
  });

  it("stops the run when the Brain retrieved a document from another corpus", () => {
    const question = toEvalQuestion(locked.find((candidate) => candidate.category === "single_doc")!);
    expect(() => scoreBrightwellAnswer(question, answerCiting(["leave-policy"]))).toThrow(
      /retrieved leave-policy, which isn't a Brightwell document/,
    );
  });
});

describe("Brightwell eval arguments and outputs", () => {
  it("needs a Brain URL and refuses an override together with an expected model", () => {
    expect(() => parseBrightwellArgs([])).toThrow(/--live/);
    expect(() => parseBrightwellArgs(["--live"])).toThrow(/--live needs a value/);
    expect(() =>
      parseBrightwellArgs(["--live", "http://b", "--model", CHAT_MODEL_ID, "--expect-model", OTHER_MODEL]),
    ).toThrow(/pick one/);
    expect(parseBrightwellArgs(["--live", "http://b/", "--expect-model", OTHER_MODEL])).toMatchObject({
      brainUrl: "http://b",
      model: undefined,
      expectModel: OTHER_MODEL,
    });
  });

  it("takes an effort for the production model only, and a pace in seconds", () => {
    const parse = (...flags: string[]) => parseBrightwellArgs(["--live", "http://b", ...flags]);
    expect(parse("--effort", "low", "--pace", "12")).toMatchObject({ effort: "low", paceMs: 12_000 });
    expect(parse()).toMatchObject({ effort: undefined, paceMs: 0 });
    expect(() => parse("--effort", "max")).toThrow(/--effort must be one of/);
    expect(() => parse("--effort", "low", "--expect-model", OTHER_MODEL)).toThrow(/production model/);
    expect(() => parse("--effort", "low", "--model", "@cf/zai-org/glm-5.3")).toThrow(/production model/);
    for (const pace of ["0", "fast", "-3"]) {
      expect(() => parse("--pace", pace)).toThrow(/--pace/);
    }
  });

  it("asks questions side by side only when told to, and never together with a pace", () => {
    const parse = (...flags: string[]) => parseBrightwellArgs(["--live", "http://b", ...flags]).sideBySide;
    expect([parse(), parse("--side-by-side", "4")]).toEqual([1, 4]);
    for (const wrong of ["0", "9", "1.5", "all"]) expect(() => parse("--side-by-side", wrong)).toThrow(/from 1 to 8/);
    expect(() => parse("--side-by-side", "2", "--pace", "3")).toThrow(/pick one/);
  });

  it("refuses the locked file as a tuning set, however it's spelled", () => {
    for (const spelling of [path.relative(process.cwd(), BRIGHTWELL_LOCKED_FILE), BRIGHTWELL_LOCKED_FILE.toUpperCase()]) {
      expect(() => parseBrightwellArgs(["--live", "http://b", "--questions", spelling])).toThrow(/tuning sets/);
    }
  });

  it("writes each model and question set apart, and never on Northwind's paths", () => {
    const deepseek = brightwellOutputPaths(CHAT_MODEL_ID);
    const gemini = brightwellOutputPaths(OTHER_MODEL);
    const tuning = brightwellOutputPaths(CHAT_MODEL_ID, BRIGHTWELL_TUNING_FILE);
    const namedLocked = brightwellOutputPaths(CHAT_MODEL_ID, "/somewhere/locked.json");
    const northwind = outputPaths(CHAT_MODEL_ID);
    const low = brightwellOutputPaths(CHAT_MODEL_ID, undefined, "locked", "low");
    const files = [low, deepseek, gemini, tuning, namedLocked, northwind].flatMap((paths) => [paths.checkpoint, paths.summary, paths.findings]);
    expect(new Set(files).size).toBe(files.length);
    expect(deepseek.summary).toMatch(/brightwell\/locked\/live-summary\.deepseek-deepseek-v4\.1-flash-1214\.json$/);
    expect(gemini.summary).toMatch(/brightwell\/locked\/live-summary\.google-gemini-3\.8-flash\.json$/);
  });
});

describe("Brightwell summary", () => {
  it("counts by Brightwell category, with answers that also cite a non-gold document", () => {
    const row = (
      questionId: string,
      category: BrightwellAnswerScore["category"],
      status: BrightwellAnswerScore["status"],
      cited: string[] = [],
    ) =>
      ({
        questionId,
        category,
        status,
        detail: status,
        answerType: "grounded",
        citedDocumentIds: cited,
        retrievedDocumentIds: [],
        sectionHit: null,
        liveRecall: 1,
        goldRetrievedUncited: [],
        vectorDegradedCount: 0,
      }) satisfies BrightwellAnswerScore;
    const question = (questionId: string, expectedDocumentIds: string[]) =>
      ({ ...locked[0], questionId, expectedDocumentIds });
    const summary = summarizeBrightwell(
      [
        row("a", "table", "pass", ["bw_a"]),
        row("b", "table", "fail"),
        row("c", "trap", "pass", ["bw_c", "bw_distractor"]),
        row("d", "permission", "pass"),
      ],
      [question("a", ["bw_a"]), question("b", ["bw_b"]), question("c", ["bw_c"]), question("d", [])],
    );
    expect(summary).toMatchObject({ total: 4, scored: 4, passed: 3, failed: 1, retrievedRecall: 1, citedOtherCount: 1 });
    expect(summary.byCategory.table).toEqual({ scored: 2, passed: 1, citedOther: 0 });
    expect(summary.byCategory.trap).toEqual({ scored: 1, passed: 1, citedOther: 1 });
    expect(summary.byCategory.permission).toEqual({ scored: 1, passed: 1, citedOther: 0 });
    expect(summary.failures).toEqual([{ questionId: "b", category: "table", detail: "fail" }]);
  });
});

describe("the Brain's corpus check", () => {
  const seedIds = brightwellSeedDocuments().map((document) => document.documentId);
  const knowledge = (documents: string[], storedDocuments: number, activeVersionId: string | null = "g1") =>
    vi.fn().mockResolvedValue(
      Response.json({ documents: documents.map((id) => ({ id })), embeddingStorageStatus: { storedDocuments, activeVersionId } }),
    );

  afterEach(() => vi.unstubAllGlobals());

  it("passes this checkout's seed, with the documents the loopback principal can't list", async () => {
    vi.stubGlobal("fetch", knowledge(seedIds.slice(4), seedIds.length));
    await expect(assertBrightwellCorpus("http://b", seedIds)).resolves.toBeUndefined();
  });

  it("passes an empty Brain, which the harness then seeds", async () => {
    vi.stubGlobal("fetch", knowledge([], 0, null));
    await expect(assertBrightwellCorpus("http://b", seedIds)).resolves.toBeUndefined();
  });

  it("refuses another corpus, or an older Brightwell seed with another document count", async () => {
    vi.stubGlobal("fetch", knowledge(["leave-policy"], 40));
    await expect(assertBrightwellCorpus("http://b", seedIds)).rejects.toThrow(/not in the seed: leave-policy/);
    vi.stubGlobal("fetch", knowledge(seedIds.slice(0, 80), 80));
    await expect(assertBrightwellCorpus("http://b", seedIds)).rejects.toThrow(/80 documents, seed has 91/);
  });
});

describe("the live layer with Brightwell's config", () => {
  const question = locked.find((candidate) => candidate.category === "single_doc")!;
  const paths = brightwellOutputPaths(OTHER_MODEL, "/tmp/brightwell-live-layer-test.json");
  const seeded: unknown[] = [];

  function brain(answerModel: string, turnResponse: (body: Record<string, unknown>) => object = () => ({})) {
    let generation: string | null = null;
    return vi.fn().mockImplementation(async (url: string, init?: RequestInit) => {
      if (url.endsWith("/knowledge")) {
        return Response.json({ embeddingStorageStatus: { activeVersionId: generation } });
      }
      const body = JSON.parse(String(init?.body));
      if (url.endsWith("/knowledge/seed")) {
        seeded.push(...body.documents);
        return Response.json({ generationId: "gen-bw" });
      }
      if (url.endsWith("/knowledge/promote")) {
        generation = body.generationId;
        return Response.json({ ok: true });
      }
      expect(body).not.toHaveProperty("evalModel");
      return Response.json({
        ...answerCiting(question.expectedDocumentIds, factsOf(question)),
        assumedPrincipal: { userId: question.principal.userId },
        answerModel,
        promptVersion: "test",
        retrievalConfigVersion: "test",
        ...turnResponse(body),
      });
    });
  }

  function run(config: Partial<LiveLayerConfig> = {}, questions = [toEvalQuestion(question)]) {
    vi.stubGlobal("setTimeout", (fn: () => void) => {
      fn();
      return 0;
    });
    return runLiveLayer(questions, "http://brain.test", false, undefined, undefined, false, {
      seedDocuments: async () => [{ id: "bw_seed" }],
      score: scoreBrightwellAnswer,
      paths,
      expectedModel: OTHER_MODEL,
      ...config,
    });
  }

  const production = { expectedModel: CHAT_MODEL_ID, reasoningEffort: "low" } as const;

  afterEach(() => {
    vi.unstubAllGlobals();
    seeded.length = 0;
    rmSync(path.dirname(paths.checkpoint), { recursive: true, force: true });
  });

  it("seeds Brightwell, sends no override and scores the backend's own model", async () => {
    vi.stubGlobal("fetch", brain(OTHER_MODEL));
    const live = await run();
    expect(seeded).toEqual([{ id: "bw_seed" }]);
    expect(live.results.map((result) => result.status)).toEqual(["pass"]);
    // The kept answer is enough to score the run again.
    const { given, ...scored } = (JSON.parse(readFileSync(paths.checkpoint, "utf8")) as typeof live).results[0];
    expect(scoreBrightwellAnswer(toEvalQuestion(question), given!)).toEqual(scored);
  });

  it("fails closed when the backend answers with another model", async () => {
    vi.stubGlobal("fetch", brain(CHAT_MODEL_ID));
    await expect(run()).rejects.toThrow(new RegExp(CHAT_MODEL_ID.replace(/[.*+?^${}()|[\]\\/]/g, "\\$&")));
  });

  it("asks for the effort and scores only a turn whose Brain confirms it", async () => {
    const asked: unknown[] = [];
    vi.stubGlobal(
      "fetch",
      brain(CHAT_MODEL_ID, (body) => {
        asked.push(body.evalReasoningEffort);
        return { retrievalConfigVersion: "test|effort-low" };
      }),
    );
    expect((await run(production)).pipelineVersion).toBe("test|test|effort-low");
    expect(asked).toEqual(["low"]);
    vi.stubGlobal("fetch", brain(CHAT_MODEL_ID, () => ({ retrievalConfigVersion: "test|effort-high" })));
    await expect(run(production)).rejects.toThrow(/expected reasoning effort low/);
  });

  it("asks for the first search's mode and scores only a turn that ran in it", async () => {
    const asked: unknown[] = [];
    const answering = (retrievalConfigVersion: string) =>
      brain(CHAT_MODEL_ID, (body) => {
        asked.push(body.evalFirstSearch);
        return { retrievalConfigVersion };
      });
    vi.stubGlobal("fetch", answering("test|effort-low|first-search-host"));
    await expect(run({ ...production, firstSearch: "host" })).resolves.toMatchObject({
      pipelineVersion: "test|test|effort-low|first-search-host",
    });
    await expect(run({ ...production, firstSearch: "model" })).rejects.toThrow(/expected the model to make the first search/);
    expect(asked).toEqual(["host", "model"]);
    vi.stubGlobal("fetch", answering("test|effort-low"));
    await expect(run({ ...production, firstSearch: "host" })).rejects.toThrow(/expected the host to make the first search/);
    vi.stubGlobal("fetch", answering("test|effort-high|first-search-host"));
    await expect(run({ ...production, firstSearch: "host" })).rejects.toThrow(/expected reasoning effort low/);
  });

  it("stops on a turn with a failed model call instead of scoring it", async () => {
    vi.stubGlobal("fetch", brain(OTHER_MODEL, () => ({ failedModelCalls: 1 })));
    await expect(run()).rejects.toThrow(/1 model call\(s\) failed inside the turn.*--resume/);
  });

  it("stops on a turn with a failed search instead of scoring the facts it kept", async () => {
    vi.stubGlobal("fetch", brain(OTHER_MODEL, () => ({ searchFailed: true })));
    await expect(run()).rejects.toThrow(/a search failed inside the turn.*--resume/);
  });

  it("stops on a turn that searched without its vectors instead of scoring it, and keeps the reason", async () => {
    vi.stubGlobal("fetch", brain(OTHER_MODEL, () => ({ vectorDegradedCount: 1 })));
    await expect(run()).rejects.toBeInstanceOf(TurnNotScored);
    const saved = JSON.parse(readFileSync(paths.checkpoint, "utf8")) as { results: unknown[]; notScored: string[] };
    expect(saved).toMatchObject({ results: [], notScored: [expect.stringContaining(KEYWORDS_ONLY)] });
  });

  describe("going on", () => {
    const questions = ["a", "b", "c"].map((questionId) => ({ ...toEvalQuestion(question), questionId }));
    const idOf = (body: Record<string, unknown>) => String(body.requestId).split("-")[2];
    /** A run that answers `a` and stops on `b`. */
    const stopped = async () => {
      vi.stubGlobal("fetch", brain(OTHER_MODEL, (body) => (idOf(body) === "b" ? { failedModelCalls: 1 } : {})));
      await expect(run({}, questions)).rejects.toThrow(/^b: /);
    };
    /** Another Brain, whose generation has another name. */
    const another = (asked: string[]) => {
      const answer = brain(OTHER_MODEL, (body) => (asked.push(idOf(body)), {}));
      vi.stubGlobal("fetch", async (url: string, init?: RequestInit) => (url.endsWith("/knowledge") ? Response.json({ embeddingStorageStatus: { activeVersionId: "another" } }) : answer(url, init)));
    };

    it("asks only the open questions, also on another Brain with the same documents", async () => {
      await stopped();
      const asked: string[] = [];
      another(asked);
      const live = await run({ goOn: true }, questions);
      expect(asked).toEqual(["b", "c"]);
      expect(live.results.map(({ questionId }) => questionId)).toEqual(["a", "b", "c"]);
      expect(live.notScored).toEqual([expect.stringMatching(/^b: 1 model call/)]);
    });

    it("asks nothing when the answers are of another run, or aren't there", async () => {
      await stopped();
      const asked: string[] = [];
      another(asked);
      await expect(run({ goOn: true }, questions.slice(1))).rejects.toThrow(/of another run, it differs in questionSetDigest/);
      rmSync(paths.checkpoint);
      await expect(run({ goOn: true }, questions)).rejects.toThrow(/ENOENT/);
      expect(asked).toEqual([]);
    });
  });

  describe("side by side", () => {
    const questions = ["a", "b", "c", "d", "e", "f"].map((questionId) => ({ ...toEvalQuestion(question), questionId }));
    const idOf = (body: Record<string, unknown>) => String(body.requestId).split("-")[2];
    /** Holds each turn until every one that may run beside it has started, and lets the last one started end first. */
    function held(limit: number, turn: (id: string) => object = () => ({})) {
      const answer = brain(OTHER_MODEL, (body) => turn(idOf(body)));
      let running = 0;
      let most = 0;
      const waiting: Array<() => void> = [];
      vi.stubGlobal("fetch", async (url: string, init?: RequestInit) => {
        if (!url.endsWith("/turns")) return answer(url, init);
        most = Math.max(most, (running += 1));
        if (running === limit) waiting.splice(0).reverse().forEach((go) => go());
        else await new Promise<void>((resolve) => waiting.push(resolve));
        running -= 1;
        return answer(url, init);
      });
      return () => most;
    }

    it("asks as many at once as it's told and gives the results in the questions' order", async () => {
      const most = held(3);
      const live = await run({ sideBySide: 3 }, questions);
      expect(most()).toBe(3);
      expect(live.results.map(({ questionId }) => questionId)).toEqual(questions.map(({ questionId }) => questionId));
      expect(Object.keys(live.latenciesMs).sort()).toEqual(["a", "b", "c", "d", "e", "f"]);
    });

    it("asks nothing new after a failure, and keeps the answers that were already on their way", async () => {
      held(3, (id) => (id === "b" ? { failedModelCalls: 1 } : id === "c" ? { answerModel: "another" } : {}));
      // The wrong model needs a person, so it goes before the failed call that only has to be asked again.
      await expect(run({ sideBySide: 3 }, questions)).rejects.toThrow(/c: Brain answered with another/);
      const saved = JSON.parse(readFileSync(paths.checkpoint, "utf8")) as { results: BrightwellAnswerScore[] };
      expect(saved.results.map(({ questionId }) => questionId)).toEqual(["a"]);
    });
  });

  describe("with a clock", () => {
    let now = 0;
    beforeEach(() => {
      now = 0;
      vi.spyOn(Date, "now").mockImplementation(() => now);
    });
    afterEach(() => void vi.restoreAllMocks());

    /** Every turn takes 3 s; `failFirst` answers the first attempt with an unavailable turn. */
    function timed(starts: number[], failFirst = false) {
      const inner = brain(OTHER_MODEL);
      return async (url: string, init?: RequestInit) => {
        if (!url.endsWith("/turns")) return inner(url, init);
        starts.push(now);
        now += 3_000;
        return failFirst && starts.length === 1
          ? Response.json({ code: "UNAVAILABLE" }, { status: 503 })
          : inner(url, init);
      };
    }

    /** Waits move the clock instead of taking time. */
    function runWithWaits(config: Partial<LiveLayerConfig>, count: number) {
      const questions = locked.filter((candidate) => candidate.principal.userId === question.principal.userId).slice(0, count);
      const live = run(config, questions.map(toEvalQuestion));
      vi.stubGlobal("setTimeout", (fn: () => void, ms = 0) => {
        now += ms;
        fn();
        return 0;
      });
      return live;
    }

    it("times the attempt that answered, not the retries and waits before it", async () => {
      vi.stubGlobal("fetch", timed([], true));
      expect(Object.values((await runWithWaits({}, 1)).latenciesMs)).toEqual([3_000]);
    });

    it("starts turns no closer together than the pace", async () => {
      const starts: number[] = [];
      vi.stubGlobal("fetch", timed(starts));
      const { latenciesMs } = await runWithWaits({ paceMs: 12_000 }, 3);
      expect(starts).toEqual([0, 12_000, 24_000]);
      expect(Object.values(latenciesMs)).toEqual([3_000, 3_000, 3_000]);
    });
  });
});
