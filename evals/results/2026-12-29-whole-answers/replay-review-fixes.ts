/**
 * Runs every recorded draft, with its recorded coverage reply, through two versions of the code and lists each answer
 * that differs, with what the turn showed then, how the current key scores the new answer, and each single passage of the
 * cited documents that supports it. No model: the citation repair returns nothing. From the repo root, with a
 * checkout of the older version:
 *   git worktree add --detach verify/before 1c5a2a0c     (07ece924 for replay-table-delimiters.txt)
 *   npx jiti evals/results/2026-12-29-whole-answers/replay-review-fixes.ts verify/before
 */
import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";

import { fauxAssistantMessage, fauxProvider, fauxText, fauxToolCall } from "@earendil-works/pi-ai/providers/faux";

import type { AgentRuntime } from "../../../src/lib/agent/run";
import { answerFromEvidence, previousChunkPassages, textSupportedByPassages, withoutMarkers, type CitedRetrievalResult } from "../../../src/lib/answer/contract";
import { structuredJsonFromGroundedProse } from "../../../src/lib/answer/prose-to-structured";
import { loadBrightwellQuestions } from "../../../src/lib/eval/brightwell-questions";
import { brightwellSeedDocuments } from "../../../src/lib/eval/brightwell-seed";
import { toEvalQuestion } from "../../../src/lib/eval/live-brightwell-eval";
import { scoreNorthwindAnswer } from "../../../src/lib/eval/score-northwind-answer";
import { chunkDocument } from "../../../src/lib/ingest/chunker";
import type { SearchHit } from "../../../src/lib/retrieve/types";

type Trace = { question: string; rawFinal: string; final: string | null; refusalFinal: boolean; evidence: [string, string, string][]; raw?: string };
type Code = {
  runKnowledgeAgent: typeof import("../../../src/lib/agent/run").runKnowledgeAgent;
  createWorkersAiCoveragePass: typeof import("../../../src/lib/models/workers-ai-citation-repair").createWorkersAiCoveragePass;
};
const load = async (root: string): Promise<Code> => ({
  ...(await import(`${root}/src/lib/agent/run`)),
  ...(await import(`${root}/src/lib/models/workers-ai-citation-repair`)),
});

const documents = new Map(
  brightwellSeedDocuments().map((d) => [d.documentId, { source: path.basename(d.sourcePath), chunks: chunkDocument({ documentId: d.documentId, content: d.body }) }]),
);
/** A trace names a passage's document and section only, so every chunk of that section stands behind its label. */
const passage = (documentId: string, section: string) =>
  documents.get(documentId)!.chunks.filter((chunk) => chunk.sectionHeading === section).map((chunk) => chunk.content).join("\n");

function recorded(): Array<{ run: string; trace: Trace }> {
  const out: Array<{ run: string; trace: Trace }> = [];
  const files = readdirSync("evals/results", { recursive: true, encoding: "utf8" }).filter((name) => path.basename(name) === "trace.txt");
  for (const name of files.sort()) {
    let raw: string | undefined;
    for (const line of readFileSync(path.join("evals/results", name), "utf8").split("\n")) {
      if (line.startsWith("COVERRAW {")) raw = (JSON.parse(line.slice(9)) as { raw: string }).raw;
      if (!line.startsWith("TRACE {")) continue;
      out.push({ run: path.dirname(name).replace("/runs", ""), trace: { ...(JSON.parse(line.slice(6)) as Trace), raw } });
      raw = undefined;
    }
  }
  return out;
}

const questions = new Map(
  ["questions", "tuning-questions", "tuning-two-document-questions", "tuning-partial-questions", "tuning-whole-questions"]
    .flatMap((name) => loadBrightwellQuestions(`content/brightwell/${name}.json`).questions)
    .map((question) => [question.query, question]),
);

/** How the current key scores an answer, and which single chunks of a cited document hold its first paragraph: alone, or with a table header from the chunk before. */
function check(trace: Trace, prose: string, evidence: CitedRetrievalResult[]): string {
  const question = questions.get(trace.question)!;
  const structured = answerFromEvidence(structuredJsonFromGroundedProse(prose, evidence), evidence);
  const score = scoreNorthwindAnswer(toEvalQuestion(question), {
    answer: prose,
    structuredAnswer: structured,
    retrieval: { results: evidence.map((item) => ({ source: item.source, section: item.section, citationLabel: item.citationLabel, documentId: item.documentId })) },
  });
  const cited = new Set(evidence.filter((item) => structured.paragraphs[0]?.citations.includes(item.citationLabel)).map((item) => item.documentId!));
  const chunks = [...cited].flatMap((id) => documents.get(id)!.chunks.map((chunk) => ({ chunkId: chunk.chunkId, documentId: id, text: chunk.content })));
  const text = withoutMarkers(structured.paragraphs[0].text).trim();
  const holds = (all: typeof chunks) => chunks.filter((chunk) => textSupportedByPassages(text, [chunk.text], previousChunkPassages([chunk], all)));
  const alone = holds([]);
  const found = alone.length > 0 ? alone : holds(chunks);
  return `${question.questionId} (${question.category}) scores ${score.status}; ${found.length} of ${chunks.length} chunks hold it${alone.length > 0 ? " alone" : " with the header from the chunk before"}: ${found.map((chunk) => chunk.chunkId).join(", ")}`;
}

async function answer(code: Code, trace: Trace): Promise<{ text: string; evidence: CitedRetrievalResult[] }> {
  // A label nobody cites keeps its place without its text, to stay inside the turn's token budget.
  const hits: SearchHit[] = trace.evidence.map(([label, documentId, section]) => {
    const content = `${trace.rawFinal}${trace.raw ?? ""}`.includes(label) ? passage(documentId, section) : "Not cited.";
    const citation = { chunkId: `${documentId}__${label}`, documentId, sourceName: documents.get(documentId)!.source, sourcePath: documents.get(documentId)!.source, sectionHeading: section, charStart: 0, charEnd: content.length };
    return { chunkId: citation.chunkId, content, score: 0.9, citation };
  });
  const faux = fauxProvider({ provider: "replay" });
  faux.setResponses([
    ...Array.from({ length: trace.refusalFinal ? 5 : 1 }, () => fauxAssistantMessage([fauxToolCall("search_knowledge", { query: "q" })], { stopReason: "toolUse" })),
    fauxAssistantMessage([fauxText(trace.rawFinal)], { stopReason: "stop" }),
  ]);
  const run = async () => ({ choices: [{ message: { role: "assistant", content: trace.raw ?? '{"quotes":[],"unanswered":[]}' }, finish_reason: "stop" }] });
  let searches = 0;
  const result = await code.runKnowledgeAgent({
    question: trace.question,
    pipeline: {
      search: async ({ query }) => ({
        hits: (searches += 1) === 1 ? hits : [],
        trace: { query, finalChunkIds: [], vectorScores: {}, keywordScores: {}, fusedScores: {}, rerankScores: {}, fingerprint: "replay" },
      }),
    },
    principal: { userId: "replay", roles: [], departments: [] },
    policyPrincipal: { id: "replay" },
    conversationId: "replay",
    runtime: {
      model: faux.getModel() as AgentRuntime["model"],
      stream: ((m, c, o) => faux.provider.streamSimple(m, c, o)) as AgentRuntime["stream"],
      repairGroundedAnswer: async () => null,
      coverAnswerParts: code.createWorkersAiCoveragePass({ run }),
    },
  });
  if (result.aborted) throw new Error(result.errorMessage);
  return { text: `${result.missingPart ? "LINE " : ""}${result.finalResponse}`, evidence: result.evidence };
}

async function main() {
  const [before, now] = [await load(path.resolve(process.argv[2])), await load(process.cwd())];
  const all = recorded();
  let different = 0;
  let lines = 0;
  for (const { run, trace } of all) {
    const [a, b] = [await answer(before, trace), await answer(now, trace)];
    lines += b.text.startsWith("LINE ") ? 1 : 0;
    if (a.text === b.text) continue;
    different += 1;
    const flat = (text: string | null) => (text ?? "").replace(/\s+/g, " ").slice(0, 700);
    console.log(`DIFFERENT ${run}: ${trace.question}\n  shown then  ${flat(trace.final)}\n  before      ${flat(a.text)}\n  now         ${flat(b.text)}\n  ${check(trace, b.text, b.evidence)}`);
  }
  console.log(`${all.length} drafts, ${all.filter(({ trace }) => trace.raw).length} with a coverage reply, ${lines} with the missing-part line now, ${different} different`);
}

void main();
