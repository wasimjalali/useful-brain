/**
 * Runs every recorded capped draft and every recorded coverage reply through two versions of the code, and lists each
 * decision that differs. For the runs the measured version made, it first checks that replaying that version gives what
 * was recorded. A turn that never met the search cap reaches the changed code only through its coverage reply.
 * Free, no model. From the repo root, with a checkout of the measured version (`git worktree add --detach verify/measured
 * 59b32577`):
 *   npx jiti evals/results/2026-12-28-partial-answers/replay-fixes.ts verify/measured
 */
import { existsSync, readdirSync, readFileSync } from "node:fs";
import path from "node:path";

import { fauxAssistantMessage, fauxProvider, fauxText, fauxToolCall } from "@earendil-works/pi-ai/providers/faux";

import type { AgentRuntime } from "../../../src/lib/agent/run";
import type { CitedRetrievalResult } from "../../../src/lib/answer/contract";
import { brightwellSeedDocuments } from "../../../src/lib/eval/brightwell-seed";
import { chunkDocument } from "../../../src/lib/ingest/chunker";
import type { SearchHit } from "../../../src/lib/retrieve/types";

const MEASURED = path.resolve(process.argv[2]);
const RESULTS = path.resolve("evals/results");
const folders = [`${RESULTS}/2026-12-23-two-documents`, `${RESULTS}/2026-12-28-partial-answers/runs`];

type Trace = { question: string; rawFinal: string; beforeCover: string; additions?: string | null; final: string; refusalFinal: boolean; evidence: [string, string, string][] };
type Code = {
  runKnowledgeAgent: typeof import("../../../src/lib/agent/run").runKnowledgeAgent;
  askedFactCount: typeof import("../../../src/lib/agent/partial-answer").askedFactCount;
  createWorkersAiCoveragePass: typeof import("../../../src/lib/models/workers-ai-citation-repair").createWorkersAiCoveragePass;
};

const load = async (root: string): Promise<Code> => ({
  ...(await import(`${root}/src/lib/agent/run`)),
  ...(await import(`${root}/src/lib/agent/partial-answer`)),
  ...(await import(`${root}/src/lib/models/workers-ai-citation-repair`)),
});

const documents = new Map(
  brightwellSeedDocuments().map((d) => [d.documentId, { source: path.basename(d.sourcePath), chunks: chunkDocument({ documentId: d.documentId, content: d.body }) }]),
);
/** A trace names a passage's document and section only, so every chunk of that section stands behind its label. */
const passage = (documentId: string, section: string) =>
  documents.get(documentId)!.chunks.filter((chunk) => chunk.sectionHeading === section).map((chunk) => chunk.content).join("\n");

async function capped(code: Code, trace: Trace): Promise<string> {
  // A label the draft doesn't cite keeps its place without its text, to stay inside the turn's token budget.
  const hits: SearchHit[] = trace.evidence.map(([label, documentId, section]) => {
    const content = trace.rawFinal.includes(label) ? passage(documentId, section) : "Not cited.";
    const citation = { chunkId: `${documentId}__${label}`, documentId, sourceName: documentId, sourcePath: `${documentId}.md`, sectionHeading: section, charStart: 0, charEnd: content.length };
    return { chunkId: citation.chunkId, content, score: 0.9, citation };
  });
  const faux = fauxProvider({ provider: "replay" });
  faux.setResponses([
    ...Array.from({ length: 5 }, () => fauxAssistantMessage([fauxToolCall("search_knowledge", { query: "q" })], { stopReason: "toolUse" })),
    fauxAssistantMessage([fauxText(trace.rawFinal)], { stopReason: "stop" }),
  ]);
  let searches = 0;
  const result = await code.runKnowledgeAgent({
    question: trace.question,
    pipeline: { search: async ({ query }) => ({ hits: searches++ === 0 ? hits : [], trace: { query, finalChunkIds: [], vectorScores: {}, keywordScores: {}, fusedScores: {}, rerankScores: {}, fingerprint: "replay" } }) },
    principal: { userId: "replay", roles: [], departments: [] },
    policyPrincipal: { id: "replay" },
    conversationId: "replay",
    runtime: { model: faux.getModel() as AgentRuntime["model"], stream: ((m, c, o) => faux.provider.streamSimple(m, c, o)) as AgentRuntime["stream"] },
  });
  if (result.aborted) throw new Error(result.errorMessage);
  return `${result.missingPart ? "PARTIAL" : "WHOLE OR REFUSED"}: ${result.finalResponse}`;
}

async function covered(code: Code, trace: Trace, raw: string): Promise<string> {
  const evidence = trace.evidence.map(([citationLabel, documentId, section]) => ({
    citationLabel, documentId, section, chunkId: `${documentId}__${citationLabel}`, source: documents.get(documentId)!.source, text: passage(documentId, section), score: 0.9,
  })) as unknown as CitedRetrievalResult[];
  const run = async () => ({ choices: [{ message: { role: "assistant", content: raw }, finish_reason: "stop" }] });
  // A string or null until 2026-12-29, then an object with it.
  const reply: unknown = await code.createWorkersAiCoveragePass({ run })({ question: trace.question, draft: trace.beforeCover, evidence });
  const additions = typeof reply === "object" && reply !== null ? (reply as { additions: string | null }).additions : (reply as string | null);
  return additions ?? "nothing added";
}

async function main() {
  const [then, now] = [await load(MEASURED), await load(process.cwd())];
  const print = console.log;
  console.log = () => {}; // The measured checkout logs its traces.
  const count = { runs: 0, turns: 0, capped: 0, partialThen: 0, partialNow: 0, replies: 0, repliesWithQuotes: 0, different: 0, checkedAsRecorded: 0, notAsRecorded: 0 };
  const compare = (what: string, a: string, b: string) => {
    if (a === b) return;
    count.different += 1;
    print(`DIFFERENT ${what}\n   then ${a.replace(/\s+/g, " ").slice(0, 400)}\n   now  ${b.replace(/\s+/g, " ").slice(0, 400)}`);
  };
  const recorded = (run: string, what: string, replayed: string, was: string) => {
    if (!run.startsWith("branch2-")) return;
    count.checkedAsRecorded += 1;
    if (replayed === was) return;
    count.notAsRecorded += 1;
    print(`NOT AS RECORDED ${what}\n   recorded ${was.replace(/\s+/g, " ").slice(0, 400)}\n   replayed ${replayed.replace(/\s+/g, " ").slice(0, 400)}`);
  };
  const seen = new Set<string>();
  for (const folder of folders) {
    for (const run of readdirSync(folder).sort()) {
      const file = `${folder}/${run}/trace.txt`;
      if (seen.has(run) || !existsSync(file)) continue;
      seen.add(run);
      count.runs += 1;
      const lines = readFileSync(file, "utf8").split("\n");
      let reply: { question: string; raw: string } | null = null;
      for (const line of lines) {
        // A turn logs its coverage reply first, then its trace.
        if (line.startsWith("COVERRAW {")) reply = JSON.parse(line.slice(9));
        if (!line.startsWith("TRACE {")) continue;
        const trace = JSON.parse(line.slice(6)) as Trace;
        const what = `${run}: ${trace.question.slice(0, 110)}`;
        count.turns += 1;
        if (trace.refusalFinal) {
          count.capped += 1;
          const [a, b] = [await capped(then, trace), await capped(now, trace)];
          count.partialThen += Number(a.startsWith("PARTIAL"));
          count.partialNow += Number(b.startsWith("PARTIAL"));
          recorded(run, what, a.replace(/^[A-Z ]+: /, ""), trace.final);
          compare(what, a, b);
        }
        if (reply) {
          if (reply.question !== trace.question) throw new Error(`${what}: the coverage reply belongs to another question`);
          count.replies += 1;
          count.repliesWithQuotes += Number(/"quote"/.test(reply.raw));
          const a = await covered(then, trace, reply.raw);
          recorded(run, what, a, trace.additions ?? "nothing added");
          compare(what, a, await covered(now, trace, reply.raw));
          reply = null;
        }
      }
    }
  }
  print(count);
  print("Questions on another side of three asked facts");
  for (const file of readdirSync("content/brightwell").filter((name) => name.endsWith("questions.json"))) {
    const { questions = [] } = JSON.parse(readFileSync(`content/brightwell/${file}`, "utf8")) as { questions?: { id: string; query?: string }[] };
    const crossed = questions.filter(({ query }) => query && then.askedFactCount(query) >= 3 !== now.askedFactCount(query) >= 3);
    print(`   ${file}: ${questions.length} questions, ${crossed.length} crossed${crossed.map(({ id }) => ` ${id}`).join("")}`);
  }
}

void main();
