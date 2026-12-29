/**
 * Runs every recorded draft, with its recorded coverage reply, through two versions of the code and lists each answer
 * that differs. No model: the citation repair returns nothing. From the repo root, with a checkout of the older version:
 *   git worktree add --detach verify/before 1c5a2a0c
 *   npx jiti evals/results/2026-12-29-whole-answers/replay-review-fixes.ts verify/before
 */
import { existsSync, readdirSync, readFileSync } from "node:fs";
import path from "node:path";

import { fauxAssistantMessage, fauxProvider, fauxText, fauxToolCall } from "@earendil-works/pi-ai/providers/faux";

import type { AgentRuntime } from "../../../src/lib/agent/run";
import { brightwellSeedDocuments } from "../../../src/lib/eval/brightwell-seed";
import { chunkDocument } from "../../../src/lib/ingest/chunker";
import type { SearchHit } from "../../../src/lib/retrieve/types";

type Trace = { question: string; rawFinal: string; refusalFinal: boolean; evidence: [string, string, string][]; raw?: string };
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
  for (const folder of ["2026-12-28-partial-answers", "2026-12-29-whole-answers"].map((name) => path.resolve("evals/results", name, "runs"))) {
    for (const run of readdirSync(folder).filter((name) => existsSync(`${folder}/${name}/trace.txt`)).sort()) {
      let raw: string | undefined;
      for (const line of readFileSync(`${folder}/${run}/trace.txt`, "utf8").split("\n")) {
        if (line.startsWith("COVERRAW {")) raw = (JSON.parse(line.slice(9)) as { raw: string }).raw;
        if (!line.startsWith("TRACE {")) continue;
        out.push({ run, trace: { ...(JSON.parse(line.slice(6)) as Trace), raw } });
        raw = undefined;
      }
    }
  }
  return out;
}

async function answer(code: Code, trace: Trace): Promise<string> {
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
  return `${result.missingPart ? "LINE " : ""}${result.finalResponse}`;
}

async function main() {
  const [before, now] = [await load(path.resolve(process.argv[2])), await load(process.cwd())];
  const all = recorded();
  let different = 0;
  let lines = 0;
  for (const { run, trace } of all) {
    const [a, b] = [await answer(before, trace), await answer(now, trace)];
    lines += b.startsWith("LINE ") ? 1 : 0;
    if (a === b) continue;
    different += 1;
    console.log(`DIFFERENT ${run}: ${trace.question}\n  before ${a.replace(/\s+/g, " ").slice(0, 500)}\n  now    ${b.replace(/\s+/g, " ").slice(0, 500)}\n  coverage ${trace.raw?.slice(0, 400)}`);
  }
  console.log(`${all.length} drafts, ${all.filter(({ trace }) => trace.raw).length} with a coverage reply, ${lines} with the missing-part line now, ${different} different`);
}

void main();
