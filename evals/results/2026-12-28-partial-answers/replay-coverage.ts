/**
 * Applies `passageAboutQuestion` to every addition recorded on 2026-12-23, to every quote the coverage pass returned in
 * step 2 of this eval, then to every tuning question's own evidence: a drop there is a right answer lost. Free, no
 * model. From the repo root:
 *   npx jiti evals/results/2026-12-28-partial-answers/replay-coverage.ts [folder with the runs]
 */
import { existsSync, readdirSync, readFileSync } from "node:fs";

import { BRIGHTWELL_TUNING_FILE, BRIGHTWELL_TWO_DOCUMENT_FILE, loadBrightwellQuestions } from "../../../src/lib/eval/brightwell-questions";
import { brightwellSeedDocuments } from "../../../src/lib/eval/brightwell-seed";
import { chunkDocument } from "../../../src/lib/ingest/chunker";
import { passageAboutQuestion } from "../../../src/lib/models/workers-ai-citation-repair";

const TRACES = "evals/results/2026-12-23-two-documents";
const traceFiles = readdirSync(TRACES).map((run) => `${TRACES}/${run}/trace.txt`).filter((file) => existsSync(file)).sort();

type Trace = { question: string; additions?: string | null; evidence: [string, string, string][] };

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
      show(passageAboutQuestion(trace.question, passageOf(documentId, quote)!), quote);
    }
  }
}

console.log("Quotes returned in step 2");
const RUNS = process.argv[2] ?? "evals/results/2026-12-28-partial-answers/runs";
for (const run of readdirSync(RUNS).filter((name) => /-(two|tuning|locked)-\d$/.test(name)).sort()) {
  const lines = readFileSync(`${RUNS}/${run}/trace.txt`, "utf8").split("\n");
  const read = <T>(tag: string) => lines.filter((line) => line.startsWith(`${tag} {`)).map((line) => JSON.parse(line.slice(tag.length + 1)) as T);
  const traces = read<Trace>("TRACE");
  for (const { question, raw } of read<{ question: string; raw: string }>("COVERRAW")) {
    const { quotes } = JSON.parse(raw) as { quotes: { quote: string; citation: string }[] };
    for (const { quote, citation } of quotes) {
      console.log(`${run}: ${question.slice(0, 110)}`);
      const documentId = traces.findLast((trace) => trace.question === question)!.evidence.find(([l]) => l === citation)![1];
      const passage = passageOf(documentId, quote);
      if (passage) show(passageAboutQuestion(question, passage), quote);
      else console.log(`  NOT EXACT ${flat(quote).slice(0, 170)}`);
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
    if (passageAboutQuestion(question.query, passage)) continue;
    dropped += 1;
    show(false, `${question.questionId}: ${item.quote}`);
  }
}
console.log(`${dropped} of ${parts} dropped, ${unplaced} quotes span chunks and were skipped`);
