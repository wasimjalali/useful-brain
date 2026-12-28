/**
 * Applies `answersOpenPart` to every addition recorded on 2026-12-23, then to every tuning question's own evidence as if
 * it were the addition and the question's other quotes the draft: a drop there is a right answer lost, unless the same
 * fact is in the other quotes. Free, no model. From the repo root:
 *   npx jiti evals/results/2026-12-28-partial-answers/replay-coverage.ts
 */
import { existsSync, readdirSync, readFileSync } from "node:fs";

import { BRIGHTWELL_TUNING_FILE, BRIGHTWELL_TWO_DOCUMENT_FILE, loadBrightwellQuestions } from "../../../src/lib/eval/brightwell-questions";
import { brightwellSeedDocuments } from "../../../src/lib/eval/brightwell-seed";
import { chunkDocument } from "../../../src/lib/ingest/chunker";
import { answersOpenPart } from "../../../src/lib/models/workers-ai-citation-repair";

const TRACES = "evals/results/2026-12-23-two-documents";
const traceFiles = readdirSync(TRACES).map((run) => `${TRACES}/${run}/trace.txt`).filter((file) => existsSync(file)).sort();

type Trace = { question: string; beforeCover: string; additions?: string | null; evidence: [string, string, string][] };

const documents = new Map(brightwellSeedDocuments().map((d) => [d.documentId, d]));
const flat = (text: string) => text.replace(/\s+/g, " ").trim();

function passageOf(documentId: string, quote: string) {
  const document = documents.get(documentId)!;
  const chunk = chunkDocument({ documentId, content: document.body }).find((c) => flat(c.content).includes(flat(quote)));
  return chunk && { section: chunk.sectionHeading, text: chunk.content, source: document.sourcePath.split("/").at(-1)! };
}

const show = (kept: boolean, quote: string) => console.log(`  ${kept ? "KEEP" : "DROP"} ${flat(quote).slice(0, 170)}`);

console.log("Recorded additions");
for (const file of traceFiles) {
  for (const line of readFileSync(file, "utf8").split("\n")) {
    if (!line.startsWith("TRACE {")) continue;
    const trace = JSON.parse(line.slice(6)) as Trace;
    if (!trace.additions) continue;
    console.log(`${file.split("/").at(-2)}: ${trace.question.slice(0, 110)}`);
    for (const addition of trace.additions.split("\n\n")) {
      const [, quote, label] = /^([\s\S]*) (\[\d+\])$/.exec(addition)!;
      const documentId = trace.evidence.find(([l]) => l === label)![1];
      show(answersOpenPart(trace.question, trace.beforeCover, quote, passageOf(documentId, quote)!), quote);
    }
  }
}

console.log("Right passages dropped");
let parts = 0;
let dropped = 0;
let unplaced = 0;
for (const question of [BRIGHTWELL_TWO_DOCUMENT_FILE, BRIGHTWELL_TUNING_FILE].flatMap((file) => loadBrightwellQuestions(file).questions)) {
  if (question.evidence.length < 2) continue;
  for (const item of question.evidence) {
    const passage = passageOf(item.documentId, item.quote);
    if (!passage) {
      unplaced += 1;
      continue;
    }
    parts += 1;
    const draft = question.evidence.filter((other) => other !== item).map((other) => `${other.quote} [1]`).join("\n\n");
    if (answersOpenPart(question.query, draft, item.quote, passage)) continue;
    dropped += 1;
    show(false, `${question.questionId}: ${item.quote}`);
  }
}
console.log(`${dropped} of ${parts} dropped, ${unplaced} quotes span chunks and were skipped`);
