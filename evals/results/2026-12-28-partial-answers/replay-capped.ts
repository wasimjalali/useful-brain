/**
 * Runs every capped draft recorded on 2026-12-23 through today's agent loop, with the real passages behind its labels
 * and no model: what each turn would have become. Free. From the repo root:
 *   npx jiti evals/results/2026-12-28-partial-answers/replay-capped.ts
 */
import { existsSync, readdirSync, readFileSync } from "node:fs";

import { fauxAssistantMessage, fauxProvider, fauxText, fauxToolCall } from "@earendil-works/pi-ai/providers/faux";

import { runKnowledgeAgent, type AgentRuntime } from "../../../src/lib/agent/run";
import { brightwellSeedDocuments } from "../../../src/lib/eval/brightwell-seed";
import { chunkDocument } from "../../../src/lib/ingest/chunker";
import type { SearchHit } from "../../../src/lib/retrieve/types";

const TRACES = "evals/results/2026-12-23-two-documents";
const traceFiles = readdirSync(TRACES).map((run) => `${TRACES}/${run}/trace.txt`).filter((file) => existsSync(file)).sort();

type Trace = { question: string; rawFinal: string; refusalFinal: boolean; refusalReason?: string; evidence: [string, string, string][] };

const chunks = new Map(
  brightwellSeedDocuments().map((d) => [d.documentId, chunkDocument({ documentId: d.documentId, content: d.body })]),
);

async function main() {
  const tally: Record<string, number> = {};
  for (const file of traceFiles) {
    for (const line of readFileSync(file, "utf8").split("\n")) {
      if (!line.startsWith("TRACE {")) continue;
      const trace = JSON.parse(line.slice(6)) as Trace;
      if (!trace.refusalFinal) continue;
      // A trace names a passage's document and section only, so every chunk of that section stands behind its label. A
      // label the draft doesn't cite keeps its place without its text, to stay inside the turn's token budget.
      const hits: SearchHit[] = trace.evidence.map(([label, documentId, section]) => {
        const content = !trace.rawFinal.includes(label) ? "Not cited." : chunks.get(documentId)!.filter((c) => c.sectionHeading === section).map((c) => c.content).join("\n");
        const citation = { chunkId: `${documentId}__${label}`, documentId, sourceName: documentId, sourcePath: `${documentId}.md`, sectionHeading: section, charStart: 0, charEnd: content.length };
        return { chunkId: citation.chunkId, content, score: 0.9, citation };
      });
      const faux = fauxProvider({ provider: "replay" });
      faux.setResponses([
        ...Array.from({ length: 5 }, () => fauxAssistantMessage([fauxToolCall("search_knowledge", { query: "q" })], { stopReason: "toolUse" })),
        fauxAssistantMessage([fauxText(trace.rawFinal)], { stopReason: "stop" }),
      ]);
      let searches = 0;
      const result = await runKnowledgeAgent({
        question: trace.question,
        pipeline: { search: async ({ query }) => ({ hits: searches++ === 0 ? hits : [], trace: { query, finalChunkIds: [], vectorScores: {}, keywordScores: {}, fusedScores: {}, rerankScores: {}, fingerprint: "replay" } }) },
        principal: { userId: "replay", roles: [], departments: [] },
        policyPrincipal: { id: "replay" },
        conversationId: "replay",
        runtime: { model: faux.getModel() as AgentRuntime["model"], stream: ((m, c, o) => faux.provider.streamSimple(m, c, o)) as AgentRuntime["stream"] },
      });
      if (result.aborted) throw new Error(result.errorMessage);
      const now = result.missingPart ? "partial" : result.refusalReason ? "refused" : "answered";
      const key = `${trace.refusalReason ? "refused" : "answered"} then, ${now} now`;
      tally[key] = (tally[key] ?? 0) + 1;
      console.log(`${file.split("/").at(-2)}: ${key}: ${trace.question.slice(0, 70)}\n   ${(result.finalResponse ?? "").replace(/\n+/g, " / ").slice(0, 300)}`);
    }
  }
  console.log(tally);
}

void main();
