/**
 * Runs every draft and coverage reply recorded in the 2026-12-28 runs through two versions of the code, once as it
 * happened and once with a last search that fails, and lists what differs. Free, no model: the repair pass wasn't
 * recorded, so it stays off on both sides. From the repo root, with a checkout of the base:
 *   git worktree add --detach verify/keep-good-facts/old b9a4d154
 *   npx jiti evals/results/2026-12-29-keep-good-facts/replay.ts verify/keep-good-facts/old
 */
import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";

import { fauxAssistantMessage, fauxProvider, fauxText, fauxToolCall } from "@earendil-works/pi-ai/providers/faux";

import type { AgentRuntime } from "../../../src/lib/agent/run";
import { brightwellSeedDocuments } from "../../../src/lib/eval/brightwell-seed";
import { chunkDocument } from "../../../src/lib/ingest/chunker";
import type { SearchHit } from "../../../src/lib/retrieve/types";

const RUNS = "evals/results/2026-12-28-partial-answers/runs";
const GUARDED = new Set(["trap", "unanswerable", "permission"]);

type Trace = { question: string; rawFinal: string; refusalFinal: boolean; evidence: [string, string, string][] };
type Code = {
  runKnowledgeAgent: typeof import("../../../src/lib/agent/run").runKnowledgeAgent;
  createWorkersAiCoveragePass: typeof import("../../../src/lib/models/workers-ai-citation-repair").createWorkersAiCoveragePass;
};

const load = async (root: string): Promise<Code> => ({
  ...(await import(`${root}/src/lib/agent/run`)),
  ...(await import(`${root}/src/lib/models/workers-ai-citation-repair`)),
});

const documents = new Map(brightwellSeedDocuments().map((d) => [d.documentId, { source: path.basename(d.sourcePath), chunks: chunkDocument({ documentId: d.documentId, content: d.body }) }]));
const categories = new Map<string, string>();
for (const file of readdirSync("content/brightwell").filter((name) => name.endsWith("questions.json"))) {
  const { questions = [] } = JSON.parse(readFileSync(`content/brightwell/${file}`, "utf8")) as { questions?: { query?: string; category: string }[] };
  for (const question of questions) if (question.query) categories.set(question.query, question.category);
}

async function replay(code: Code, trace: Trace, coverage: string | undefined, failLast: boolean): Promise<string> {
  // A trace names a passage's document and section only, so every chunk of that section stands behind its label. A label
  // that neither the draft nor the coverage reply cites keeps its place without its text, inside the turn's token budget.
  const hits: SearchHit[] = trace.evidence.map(([label, documentId, section]) => {
    const { source, chunks } = documents.get(documentId)!;
    const cited = trace.rawFinal.includes(label) || coverage?.includes(label);
    const content = cited ? chunks.filter((chunk) => chunk.sectionHeading === section).map((chunk) => chunk.content).join("\n") : "Not cited.";
    const citation = { chunkId: `${documentId}__${label}`, documentId, sourceName: documentId, sourcePath: source, sectionHeading: section, charStart: 0, charEnd: content.length };
    return { chunkId: citation.chunkId, content, score: 0.9, citation };
  });
  const searches = trace.refusalFinal ? 5 : failLast ? 2 : 1;
  const failAt = failLast ? (trace.refusalFinal ? 4 : 2) : 0;
  const faux = fauxProvider({ provider: "replay" });
  faux.setResponses([
    ...Array.from({ length: searches }, () => fauxAssistantMessage([fauxToolCall("search_knowledge", { query: "q" })], { stopReason: "toolUse" })),
    fauxAssistantMessage([fauxText(trace.rawFinal)], { stopReason: "stop" }),
  ]);
  let searched = 0;
  const run = async () => ({ choices: [{ message: { role: "assistant", content: coverage }, finish_reason: "stop" }] });
  const result = await code.runKnowledgeAgent({
    question: trace.question,
    pipeline: {
      search: async ({ query }) => {
        searched += 1;
        if (searched === failAt) throw new Error("search timed out");
        return { hits: searched === 1 ? hits : [], trace: { query, finalChunkIds: [], vectorScores: {}, keywordScores: {}, fusedScores: {}, rerankScores: {}, fingerprint: "replay" } };
      },
    },
    principal: { userId: "replay", roles: [], departments: [] },
    policyPrincipal: { id: "replay" },
    conversationId: "replay",
    runtime: {
      model: faux.getModel() as AgentRuntime["model"],
      stream: ((m, c, o) => faux.provider.streamSimple(m, c, o)) as AgentRuntime["stream"],
      ...(coverage ? { coverAnswerParts: code.createWorkersAiCoveragePass({ run }) } : {}),
    },
  });
  if (result.aborted) throw new Error(result.errorMessage);
  return `${result.missingPart ? "PART MISSING: " : ""}${result.finalResponse}`;
}

const outcome = (answer: string) =>
  answer === "" ? "empty" : answer.startsWith("PART MISSING") ? "part missing" : answer.startsWith("The knowledge base is unavailable") ? "unavailable" : answer.startsWith("I do not have enough") ? "refused" : answer.startsWith("A citation in the draft") ? "needs repair" : "answered";
const line = (answer: string) => answer.replace(/\s+/g, " ").slice(0, 420);

async function main() {
  const [base, branch] = [await load(path.resolve(process.argv[2])), await load(process.cwd())];
  const asHappened: Record<string, number> = {};
  const searchFailed: Record<string, number> = {};
  let turns = 0;
  for (const run of readdirSync(RUNS).filter((name) => !name.endsWith(".txt")).sort()) {
    let coverage: string | undefined;
    for (const text of readFileSync(`${RUNS}/${run}/trace.txt`, "utf8").split("\n")) {
      if (text.startsWith("COVERRAW {")) coverage = (JSON.parse(text.slice(9)) as { raw: string }).raw;
      if (!text.startsWith("TRACE {")) continue;
      const trace = JSON.parse(text.slice(6)) as Trace;
      const category = categories.get(trace.question);
      if (!category) throw new Error(`no category for ${trace.question}`);
      turns += 1;
      const [then, now] = [await replay(base, trace, coverage, false), await replay(branch, trace, coverage, false)];
      const key = `${GUARDED.has(category) ? "trap, unanswerable or permission" : "answerable"}: ${then === now ? "same" : `${outcome(then)} -> ${outcome(now)}`}`;
      asHappened[key] = (asHappened[key] ?? 0) + 1;
      if (then !== now) console.log(`DIFFERENT ${run} ${category}: ${trace.question.slice(0, 100)}\n   base   ${line(then)}\n   branch ${line(now)}`);
      const [thenFailed, nowFailed] = [await replay(base, trace, coverage, true), await replay(branch, trace, coverage, true)];
      const failedKey = `${GUARDED.has(category) ? category : "answerable"}: ${outcome(thenFailed)} -> ${outcome(nowFailed)} (${outcome(now)} without the failure)`;
      searchFailed[failedKey] = (searchFailed[failedKey] ?? 0) + 1;
      if (GUARDED.has(category) && outcome(nowFailed) !== "unavailable" && category !== "trap") console.log(`SHOWN BESIDE A FAILED SEARCH ${run} ${category}: ${trace.question.slice(0, 100)}\n   ${line(nowFailed)}`);
      coverage = undefined;
    }
  }
  console.log({ turns, asHappened, searchFailed });
}

void main();
