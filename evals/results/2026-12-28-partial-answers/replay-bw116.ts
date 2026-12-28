/**
 * The one turn that failed step 3: runs it through several versions of the code with its recorded evidence, draft and
 * coverage reply, and compares every request to a model (its name aside) and the stored answer. The repair pass's reply wasn't recorded,
 * so it's tried with the quote that was shown, with nothing, and with that quote beside one that isn't exact. The
 * passages' scores and which search found which weren't recorded either; every version gets the same. Free, no model:
 *   npx jiti evals/results/2026-12-28-partial-answers/replay-bw116.ts <trace.txt> <checkout> [checkout ...]
 */
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import path from "node:path";

import { fauxAssistantMessage, fauxProvider, fauxText, fauxToolCall } from "@earendil-works/pi-ai/providers/faux";

import { brightwellSeedDocuments } from "../../../src/lib/eval/brightwell-seed";
import { chunkDocument } from "../../../src/lib/ingest/chunker";

const QUESTION = "Will Brightwell reimburse my gym membership?";
const [file, ...checkouts] = process.argv.slice(2).map((item) => path.resolve(item));
const lines = readFileSync(file, "utf8").split("\n");
const find = (tag: string) => lines.filter((line) => line.startsWith(`${tag} {`)).map((line) => JSON.parse(line.slice(tag.length + 1))).find((item) => item.question === QUESTION);
const trace = find("TRACE") as { rawFinal: string; final: string; searches: { query: string }[]; evidence: [string, string, string][] };
const coverage = (find("COVERRAW") as { raw: string }).raw;

const documents = new Map(brightwellSeedDocuments().map((d) => [d.documentId, { path: d.sourcePath, chunks: chunkDocument({ documentId: d.documentId, content: d.body }) }]));
const hits = trace.evidence.map(([label, documentId, section]) => {
  const document = documents.get(documentId)!;
  const content = document.chunks.filter((chunk) => chunk.sectionHeading === section).map((chunk) => chunk.content).join("\n");
  const citation = { chunkId: `${documentId}__${label}`, documentId, sourceName: path.basename(document.path), sourcePath: document.path, sectionHeading: section, charStart: 0, charEnd: content.length };
  return { chunkId: citation.chunkId, content, score: 0.9, citation };
});

const [, quote, citation] = /^([\s\S]*) (\[\d+\])$/.exec(trace.final)!;
const REPLIES = {
  "the quote that was shown": { quotes: [{ quote, citation }] },
  "no quote": { quotes: [] },
  "that quote beside one that isn't exact": { quotes: [{ quote: "Gym memberships are not covered.", citation }, { quote, citation }] },
};

async function turn(root: string, reply: object) {
  const { runKnowledgeAgent } = await import(`${root}/src/lib/agent/run`);
  const { createWorkersAiCitationRepair, createWorkersAiCoveragePass } = await import(`${root}/src/lib/models/workers-ai-citation-repair`);
  const { answerFromEvidence } = await import(`${root}/src/lib/answer/contract`);
  const { structuredJsonFromGroundedProse } = await import(`${root}/src/lib/answer/prose-to-structured`);
  const requests: string[] = [];
  const faux = fauxProvider({ provider: "replay", api: "replay" });
  faux.setResponses([
    ...trace.searches.map(({ query }) => fauxAssistantMessage([fauxToolCall("search_knowledge", { query }, { id: `call-${query}` })], { stopReason: "toolUse" })),
    fauxAssistantMessage([fauxText(trace.rawFinal)], { stopReason: "stop" }),
  ]);
  const passes: string[] = [];
  const models = new Set<string>();
  const ai = {
    run: async (model: string, input: { messages: { content: string }[] }) => {
      const covers = input.messages[0].content.startsWith("You check whether a draft");
      passes.push(covers ? "coverage" : "repair");
      models.add(model);
      requests.push(JSON.stringify(input));
      return { choices: [{ message: { role: "assistant", content: covers ? coverage : JSON.stringify(reply) }, finish_reason: "stop" }] };
    },
  };
  let searches = 0;
  const result = await runKnowledgeAgent({
    question: QUESTION,
    pipeline: { search: async ({ query }: { query: string }) => ({ hits: searches++ === 0 ? hits : [], trace: { query, finalChunkIds: [], vectorScores: {}, keywordScores: {}, fusedScores: {}, rerankScores: {}, fingerprint: "replay" } }) },
    principal: { userId: "replay", roles: [], departments: [] },
    policyPrincipal: { id: "replay" },
    conversationId: "replay",
    runtime: {
      model: faux.getModel(),
      stream: (model: never, context: { systemPrompt?: string }, options: never) => {
        requests.push(JSON.stringify(context, (key, value) => (key === "timestamp" ? undefined : value)));
        return faux.provider.streamSimple(model, context as never, options);
      },
      repairGroundedAnswer: createWorkersAiCitationRepair(ai),
      coverAnswerParts: createWorkersAiCoveragePass(ai),
    },
  });
  if (result.aborted) throw new Error(result.errorMessage);
  const stored = answerFromEvidence(structuredJsonFromGroundedProse(result.finalResponse, result.evidence), result.evidence, { missingPart: result.missingPart });
  return { requests, passes, models: [...models].join(), stored: JSON.stringify(stored), final: result.finalResponse as string };
}

async function main() {
  const print = console.log;
  console.log = () => {}; // The checkouts log their traces.
  for (const [name, reply] of Object.entries(REPLIES)) {
    print(`Repair replies with ${name}`);
    const runs: Awaited<ReturnType<typeof turn>>[] = [];
    for (const root of checkouts) {
      const run = await turn(root, reply);
      runs.push(run);
      const digest = createHash("sha256").update(run.requests.join("\n")).digest("hex").slice(0, 16);
      print(`   ${path.basename(root)}: ${run.models}, ${run.requests.length} model requests (${run.passes.join(", then ")}), digest ${digest}\n      ${run.final}`);
    }
    const same = (key: "requests" | "stored") => runs.every((run) => JSON.stringify(run[key]) === JSON.stringify(runs[0][key]));
    print(`   same requests: ${same("requests")}, same stored answer: ${same("stored")}, as recorded: ${runs.map((run) => run.final === trace.final).join(", ")}`);
  }
}

void main();
