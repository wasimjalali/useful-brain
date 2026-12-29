/**
 * Replays every recorded draft, with its recorded coverage and repair replies, through one version of the code and writes
 * one JSON line per turn: the draft, what grounding kept, what the coverage pass got, added and dropped, and the final
 * text. No model. From the repo root:
 *   npx jiti evals/results/2026-12-29-coverage-additions/replay.ts <checkout> <out.jsonl>
 *
 * A trace names a passage's document and section only, so every chunk of that section stands behind its label. The token
 * budget is lifted for that reason. A repair the code asks for but the run never logged returns nothing and is flagged.
 */
import { readdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";

import { fauxAssistantMessage, fauxProvider, fauxText, fauxToolCall } from "@earendil-works/pi-ai/providers/faux";

import type { AgentRuntime } from "../../../src/lib/agent/run";
import { brightwellSeedDocuments } from "../../../src/lib/eval/brightwell-seed";
import { chunkDocument } from "../../../src/lib/ingest/chunker";
import type { SearchHit } from "../../../src/lib/retrieve/types";

type Trace = { question: string; rawFinal: string; final: string | null; refusalFinal: boolean; evidence: [string, string, string][] };
type Turn = { run: string; trace: Trace; cover?: string; repairs: string[] };

const SETS = ["questions", "tuning-questions", "tuning-two-document-questions", "tuning-partial-questions", "tuning-whole-questions"];
const known = new Map<string, { set: string; id: string }>();
for (const set of SETS) {
  const { questions } = JSON.parse(readFileSync(`content/brightwell/${set}.json`, "utf8")) as { questions: { id: string; query: string }[] };
  for (const { id, query } of questions) known.set(query, { set: set === "questions" ? "locked" : set, id });
}

const documents = new Map(
  brightwellSeedDocuments().map((d) => [d.documentId, { source: path.basename(d.sourcePath), chunks: chunkDocument({ documentId: d.documentId, content: d.body }) }]),
);
const passage = (documentId: string, section: string) =>
  documents.get(documentId)!.chunks.filter((chunk) => chunk.sectionHeading === section).map((chunk) => chunk.content).join("\n");

function recorded(): Turn[] {
  const out: Turn[] = [];
  const files = readdirSync("evals/results", { recursive: true, encoding: "utf8" }).filter((name) => path.basename(name) === "trace.txt");
  for (const name of files.sort()) {
    let cover: string | undefined;
    let repairs: string[] = [];
    for (const line of readFileSync(path.join("evals/results", name), "utf8").split("\n")) {
      if (line.startsWith("REPAIRRAW {")) repairs.push((JSON.parse(line.slice(10)) as { raw: string }).raw);
      if (line.startsWith("COVERRAW {")) cover = (JSON.parse(line.slice(9)) as { raw: string }).raw;
      if (!line.startsWith("TRACE {")) continue;
      out.push({ run: path.dirname(name).replace("/runs", ""), trace: JSON.parse(line.slice(6)) as Trace, cover, repairs });
      [cover, repairs] = [undefined, []];
    }
  }
  return out;
}

const reply = (content: string) => ({ choices: [{ message: { role: "assistant", content }, finish_reason: "stop" }] });

async function main() {
  const root = path.resolve(process.argv[2]);
  const { runKnowledgeAgent } = (await import(`${root}/src/lib/agent/run`)) as typeof import("../../../src/lib/agent/run");
  const { createWorkersAiCoveragePass, createWorkersAiCitationRepair } = (await import(
    `${root}/src/lib/models/workers-ai-citation-repair`
  )) as typeof import("../../../src/lib/models/workers-ai-citation-repair");
  const { AGENT_BUDGETS } = await import(`${root}/src/lib/agent/budgets`);
  Object.assign(AGENT_BUDGETS, { maxInputTokens: 1e9, maxOutputTokens: 1e9 });

  const lines: string[] = [];
  for (const { run, trace, cover, repairs } of recorded()) {
    const hits: SearchHit[] = trace.evidence.map(([label, documentId, section]) => {
      const content = passage(documentId, section);
      const { source } = documents.get(documentId)!;
      const citation = { chunkId: `${documentId}__${label}`, documentId, sourceName: source, sourcePath: source, sectionHeading: section, charStart: 0, charEnd: content.length };
      return { chunkId: citation.chunkId, content, score: 0.9, citation };
    });
    const faux = fauxProvider({ provider: "replay" });
    faux.setResponses([
      ...Array.from({ length: trace.refusalFinal ? 5 : 1 }, () => fauxAssistantMessage([fauxToolCall("search_knowledge", { query: "q" })], { stopReason: "toolUse" })),
      fauxAssistantMessage([fauxText(trace.rawFinal)], { stopReason: "stop" }),
    ]);
    let before: string | null = null;
    let coverage: { additions: string | null; missing: boolean } | null = null;
    const notRecorded: string[] = [];
    const coverPass = createWorkersAiCoveragePass({ run: async () => reply(cover ?? '{"quotes":[],"unanswered":[]}') });
    const queue = [...repairs];
    const repairPass = createWorkersAiCitationRepair({ run: async () => reply(queue.shift() ?? '{"quotes":[]}') });
    let searches = 0;
    const result = await runKnowledgeAgent({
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
      captureMessages: false,
      runtime: {
        model: faux.getModel() as AgentRuntime["model"],
        stream: ((m, c, o) => faux.provider.streamSimple(m, c, o)) as AgentRuntime["stream"],
        repairGroundedAnswer: async (input) => {
          if (repairs.length > 0) return repairPass(input);
          notRecorded.push("repair");
          return null;
        },
        coverAnswerParts: async (input) => {
          before = input.draft;
          if (cover === undefined) notRecorded.push("coverage");
          return (coverage = await coverPass(input));
        },
      },
    });
    if (result.aborted) throw new Error(`${run}: ${trace.question}: ${result.errorMessage}`);
    lines.push(JSON.stringify({
      run, ...(known.get(trace.question) ?? { set: "other", id: "other" }), question: trace.question, draft: trace.rawFinal, capped: trace.refusalFinal,
      before: before ?? result.finalResponse, asked: before !== null, reply: cover ?? null, repairs, notRecorded,
      additions: (coverage as { additions: string | null } | null)?.additions ?? null, final: result.finalResponse, missingPart: result.missingPart, shownThen: trace.final, evidence: trace.evidence,
    }));
  }
  writeFileSync(process.argv[3], `${lines.join("\n")}\n`);
  console.log(`${lines.length} turns`);
}

void main();
