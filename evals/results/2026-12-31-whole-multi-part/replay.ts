/**
 * Free: every stored tuning turn's own draft and replies, played through one checkout's code. No model, no locked question.
 *   npx jiti evals/results/2026-12-31-whole-multi-part/replay.ts <checkout> <out.jsonl>
 * With a third argument, only the turns of that file: this eval's own turns.jsonl(.gz).
 * The turns of the combined eval keep their exact passages. Older traces name a passage's document and section only, so all
 * chunks of that section stand behind its label. A call the code makes that the run never logged answers nothing and is flagged.
 */
import { readdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { gunzipSync } from "node:zlib";

import { fauxAssistantMessage, fauxProvider, fauxText, fauxToolCall } from "@earendil-works/pi-ai/providers/faux";

import type { AgentRuntime } from "../../../src/lib/agent/run";
import { brightwellSeedDocuments } from "../../../src/lib/eval/brightwell-seed";
import { chunkDocument } from "../../../src/lib/ingest/chunker";
import type { SearchHit } from "../../../src/lib/retrieve/types";

type Passage = { label: string; chunkId: string; documentId: string; section: string; source: string; text: string };
type Turn = { run: string; id: string; category: string; question: string; draft: string; capped: boolean; cover?: string; repairs: string[]; evidence: Passage[] };

const RESULTS = "evals/results";
/** LOCKED=<id>,<id> with a third argument: only those locked questions, the ones the locked run missed. */
const LOCKED = (process.env.LOCKED ?? "").split(",").filter(Boolean);
const known = new Map<string, { id: string; category: string }>();
for (const name of readdirSync("content/brightwell").filter((each) => /^tuning-.*questions\.json$/.test(each))) {
  const { questions } = JSON.parse(readFileSync(`content/brightwell/${name}`, "utf8")) as { questions?: Array<{ id: string; query: string; category: string }> };
  for (const { id, query, category } of questions ?? []) known.set(query, { id, category });
}
if (LOCKED.length > 0) {
  const { questions } = JSON.parse(readFileSync("content/brightwell/questions.json", "utf8")) as { questions: Array<{ id: string; query: string; category: string }> };
  for (const { id, query, category } of questions) if (LOCKED.includes(id)) known.set(query, { id, category });
}
const read = (file: string) => (file.endsWith(".gz") ? gunzipSync(readFileSync(file)) : readFileSync(file)).toString("utf8").split("\n");

const documents = new Map(
  brightwellSeedDocuments().map((d) => [d.documentId, { source: path.basename(d.sourcePath), chunks: chunkDocument({ documentId: d.documentId, content: d.body }) }]),
);

function traces(): Turn[] {
  const out: Turn[] = [];
  for (const name of readdirSync(RESULTS, { recursive: true, encoding: "utf8" }).filter((each) => /trace\.txt(\.gz)?$/.test(each) && !each.includes("locked")).sort()) {
    let cover: string | undefined;
    let repairs: string[] = [];
    for (const line of read(path.join(RESULTS, name))) {
      if (line.startsWith("REPAIRRAW {")) repairs.push((JSON.parse(line.slice(10)) as { raw: string }).raw);
      if (line.startsWith("COVERRAW {")) cover = (JSON.parse(line.slice(9)) as { raw: string }).raw;
      if (!line.startsWith("TRACE {")) continue;
      const trace = JSON.parse(line.slice(6)) as { question: string; rawFinal?: string; refusalFinal?: boolean; evidence?: Array<[string, string, string]> };
      const question = known.get(trace.question);
      if (question && trace.rawFinal && trace.evidence?.every((each) => Array.isArray(each))) {
        const evidence = trace.evidence.map(([label, documentId, section]) => {
          const { source, chunks } = documents.get(documentId)!;
          const text = chunks.filter((chunk) => chunk.sectionHeading === section).map((chunk) => chunk.content).join("\n");
          return { label, chunkId: `${documentId}__${label}`, documentId, section, source, text };
        });
        out.push({ run: path.dirname(name), ...question, question: trace.question, draft: trace.rawFinal, capped: Boolean(trace.refusalFinal), cover, repairs, evidence });
      }
      [cover, repairs] = [undefined, []];
    }
  }
  return out;
}

type Asked = {
  kind: string; unit: string; id: string; query: string; firstSearch?: string;
  calls: Array<{ pass: string; text?: string | null }>;
  response: { searchCapped?: boolean; retrieval?: { results: Array<{ citationLabel: string; chunkId: string; documentId: string; section: string; source: string; text: string }> } };
};
function driven(file: string): Turn[] {
  return read(file).flatMap((line) => {
    // Locked lines are dropped unread, except the ones asked for.
    const wanted = LOCKED.length > 0 ? LOCKED.some((id) => line.includes(`"unit":"locked/host/1/${id}"`)) : /"unit":"(?:smoke|tuning|first-search|probe|pairs-[ab])\//.test(line);
    if (!line || !wanted) return [];
    const row = JSON.parse(line) as Asked;
    const question = known.get(row.query);
    const draft = row.kind === "asked" ? row.calls.filter(({ pass }) => pass === "agent").at(-1)?.text : null;
    if (!question || !draft) return [];
    const said = (pass: string) => row.calls.filter((call) => call.pass === pass).map(({ text }) => text ?? "");
    const evidence = (row.response.retrieval?.results ?? []).map((item) => ({ ...item, label: item.citationLabel }));
    return [{ run: `${row.unit}/${row.firstSearch ?? ""}`, ...question, question: row.query, draft, capped: Boolean(row.response.searchCapped), cover: said("coverage").at(-1), repairs: said("repair"), evidence }];
  });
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
  for (const { evidence, cover, repairs, ...turn } of process.argv[4] ? driven(process.argv[4]) : [...traces(), ...driven(`${RESULTS}/2026-12-30-combined-eval/turns.jsonl.gz`)]) {
    const hits: SearchHit[] = evidence.map(({ chunkId, documentId, section, source, text }) => ({
      chunkId, content: text, score: 0.9,
      citation: { chunkId, documentId, sourceName: source, sourcePath: source, sectionHeading: section, charStart: 0, charEnd: text.length },
    }));
    const faux = fauxProvider({ provider: "replay" });
    faux.setResponses([
      ...Array.from({ length: turn.capped ? AGENT_BUDGETS.maxSearchKnowledge + 1 : 1 }, () =>
        fauxAssistantMessage([fauxToolCall("search_knowledge", { query: "q" })], { stopReason: "toolUse" })),
      fauxAssistantMessage([fauxText(turn.draft)], { stopReason: "stop" }),
    ]);
    const notLogged: string[] = [];
    const coverPass = createWorkersAiCoveragePass({ run: async () => reply(cover ?? '{"quotes":[],"unanswered":[]}') });
    const queue = [...repairs];
    const repairPass = createWorkersAiCitationRepair({ run: async () => reply(queue.shift() ?? '{"quotes":[]}') });
    let searches = 0;
    const calls: string[] = [];
    const result = await runKnowledgeAgent({
      question: turn.question,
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
          calls.push("repair");
          if (repairs.length > 0) return repairPass(input);
          notLogged.push("repair");
          return null;
        },
        coverAnswerParts: async (input) => {
          calls.push("coverage");
          if (cover === undefined) notLogged.push("coverage");
          return coverPass(input);
        },
      },
    });
    if (result.aborted) throw new Error(`${turn.run} ${turn.id}: ${result.errorMessage}`);
    lines.push(JSON.stringify({ ...turn, reply: cover ?? null, calls, notLogged, final: result.finalResponse, missingPart: result.missingPart, sum: result.workedOut?.text ?? null }));
  }
  writeFileSync(process.argv[3], `${lines.join("\n")}\n`);
  console.log(`${lines.length} turns`);
}

void main();
