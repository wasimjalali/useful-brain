/**
 * Tests candidate rules for dropping a coverage addition, on what `replay.ts` wrote. For each rule: how many labelled
 * additions it drops, how many of the tuning sets' own evidence quotes it would drop if the pass returned them (each one a
 * right answer lost), and which answers change their score. The locked set shows score changes only. No model.
 *   npx jiti evals/results/2026-12-29-coverage-additions/check-rules.ts verify/main.jsonl
 */
import { readFileSync } from "node:fs";
import path from "node:path";

import { answerFromEvidence, normalizeSupportText, textSupportedByPassages, withoutMarkers, type CitedRetrievalResult } from "../../../src/lib/answer/contract";
import { structuredJsonFromGroundedProse } from "../../../src/lib/answer/prose-to-structured";
import { figureTokens } from "../../../src/lib/agent/pointer-completion";
import { loadBrightwellQuestions } from "../../../src/lib/eval/brightwell-questions";
import { brightwellSeedDocuments } from "../../../src/lib/eval/brightwell-seed";
import { toEvalQuestion } from "../../../src/lib/eval/live-brightwell-eval";
import { scoreNorthwindAnswer } from "../../../src/lib/eval/score-northwind-answer";
import { chunkDocument } from "../../../src/lib/ingest/chunker";

type Quote = { quote: string; label: string; document: string; section: string };
type Row = { run: string; set: string; id: string; question: string; before: string; final: string; additions: string | null; missingPart: boolean; evidence: [string, string, string][] };
type Label = { id: string; quote: string; document: string; section: string; label: string; runs: string[] };
/** `draft`: the answer so far, additions already kept included. `cited`: the passages it cites. */
type Rule = (item: Quote, question: string, draft: string, cited: Quote[]) => boolean;

const STOP = new Set("a an and are as at be by can do does for from how i if in into is it its much my of on or our the their they this to up us use was we what when which who with you your".split(" "));
const terms = (text: string) => new Set(normalizeSupportText(text).split(" ").map((t) => (t.length > 3 && t.endsWith("s") ? t.slice(0, -1) : t)).filter((t) => t.length > 1 && !STOP.has(t)));
const shares = (a: string, b: string) => [...terms(a)].some((term) => terms(b).has(term));
const labelValue = (quote: string) => /^(?:[-*+•]\s+|\d{1,2}[.)]\s+)?[*_]*[^:.!?|#\n]*\p{L}[^:.!?|#\n]*:[*_]*\s/u.test(quote);
const sectionFits = (item: Quote, question: string, cited: Quote[]) =>
  shares(item.section, question) || cited.some((other) => other.document === item.document && other.section === item.section);
const words = (text: string) => ` ${normalizeSupportText(withoutMarkers(text))} `;
const saidAgain = (item: Quote, draft: string) => draft.split(/\n\s*\n/u).some((paragraph) => words(paragraph).includes(words(item.quote)));
const figuresAgain = (item: Quote, question: string, draft: string) => {
  const [had, now] = [new Set(figureTokens(draft)), figureTokens(item.quote)];
  const [asked, said] = [terms(question), terms(draft)];
  return now.length > 0 && now.every((figure) => had.has(figure)) && ![...terms(item.quote)].some((term) => asked.has(term) && !said.has(term));
};
const documentCited = (item: Quote, cited: Quote[]) => cited.some((other) => other.document === item.document);

/** The paragraph that holds the words also cites `where` the quote is from. */
const saidAndCited = (item: Quote, draft: string, cited: Quote[], where: (a: Quote, b: Quote) => boolean) =>
  draft.split(/\n\s*\n/u).some((paragraph) => words(paragraph).includes(words(item.quote)) && cited.some((other) => paragraph.includes(other.label) && where(item, other)));
const sameDocument = (a: Quote, b: Quote) => a.document === b.document;
const sameSection = (a: Quote, b: Quote) => sameDocument(a, b) && a.section === b.section;

const RULES: Record<string, Rule> = {
  "1. #495: a \"Label: value\" line whose section neither matches the question nor is cited": (item, question, _d, cited) => labelValue(item.quote) && !sectionFits(item, question, cited),
  "1b. the same, only for a line too short for the sentence check": (item, question, _d, cited) =>
    labelValue(item.quote) && !textSupportedByPassages(item.quote, [text(item.document, item.section)]) && !sectionFits(item, question, cited),
  "2. the same for every quote": (item, question, _d, cited) => !sectionFits(item, question, cited),
  "3. same words as the answer so far, any citation": (item, _q, draft) => saidAgain(item, draft),
  "4. same words, and its document is already cited": (item, _q, draft, cited) => saidAgain(item, draft) && documentCited(item, cited),
  "5. same figures and no new word of the question (the 2026-12-28 rule)": (item, question, draft) => saidAgain(item, draft) || figuresAgain(item, question, draft),
  "6. rule 5, and its document is already cited": (item, question, draft, cited) => (saidAgain(item, draft) || figuresAgain(item, question, draft)) && documentCited(item, cited),
  "7. same words in one paragraph that cites the same document": (item, _q, draft, cited) => saidAndCited(item, draft, cited, sameDocument),
  "8. same words in one paragraph that cites the same section": (item, _q, draft, cited) => saidAndCited(item, draft, cited, sameSection),
};

const documents = new Map(brightwellSeedDocuments().map((d) => [d.documentId, { source: path.basename(d.sourcePath), chunks: chunkDocument({ documentId: d.documentId, content: d.body }) }]));
const text = (document: string, section: string) => documents.get(document)!.chunks.filter((c) => c.sectionHeading === section).map((c) => c.content).join("\n");
const sets = ["questions", "tuning-questions", "tuning-two-document-questions", "tuning-partial-questions", "tuning-whole-questions"];
const questions = new Map(sets.flatMap((name) => loadBrightwellQuestions(`content/brightwell/${name}.json`).questions.map((q) => [q.query, q] as const)));

function score(row: Row, prose: string): string {
  const question = questions.get(row.question);
  if (!question) return "not in a set";
  const evidence: CitedRetrievalResult[] = row.evidence.map(([citationLabel, documentId, section], at) => ({
    rank: at + 1, score: 0.9, chunkId: `${documentId}__${citationLabel}`, source: documents.get(documentId)!.source, section, text: text(documentId, section), tokenEstimate: 1, documentId, citationLabel,
  }));
  const structuredAnswer = answerFromEvidence(structuredJsonFromGroundedProse(prose, evidence), evidence, { missingPart: row.missingPart });
  return scoreNorthwindAnswer(toEvalQuestion(question), { answer: prose, structuredAnswer, retrieval: { results: evidence } }).status;
}

const split = (additions: string) => [...additions.matchAll(/([\s\S]*?) (\[\d+\])(?:\n\n|$)/gu)].map(([, quote, label]) => ({ quote, label }));
const at = (row: Row, label: string) => row.evidence.find(([other]) => other === label)!;
const citedIn = (row: Row, prose: string): Quote[] => [...new Set(prose.match(/\[\d+\]/gu) ?? [])].map((label) => ({ quote: "", label, document: at(row, label)[1], section: at(row, label)[2] }));

const rows = readFileSync(process.argv[2], "utf8").trim().split("\n").map((line) => JSON.parse(line) as Row);
const labels = JSON.parse(readFileSync("evals/results/2026-12-29-coverage-additions/labels.json", "utf8")) as Label[];

const withAdditions = rows.filter((row) => row.additions && row.final !== row.before);
const gains = withAdditions.map((row) => ({ row, from: score(row, row.before), to: score(row, row.final) })).filter(({ from, to }) => from !== to);
console.log(`Answers the additions changed: ${withAdditions.length}. Score changed by them: ${gains.length}`);
for (const { row, from, to } of gains) console.log(`  ${row.set === "locked" ? "locked" : "tuning"} ${row.id} ${row.run.split("/").at(-1)}: ${from} to ${to}`);

// Each evidence quote of a question with several, as the one part its draft (the other quotes) misses.
const gold: Array<{ id: string; question: string; item: Quote; draft: string; cited: Quote[] }> = [];
for (const [query, question] of questions) {
  if (!/^(bt|b2|bp|bh)/u.test(question.questionId) || question.evidence.length < 2) continue;
  const items = question.evidence.map(({ documentId, quote }, index) => {
    const flat = (value: string) => value.replace(/\s+/gu, " ").trim();
    const chunk = documents.get(documentId)!.chunks.find((c) => flat(c.content).includes(flat(quote)));
    return chunk && { quote, label: `[${index + 1}]`, document: documentId, section: chunk.sectionHeading };
  }).filter((item): item is Quote => Boolean(item));
  for (const item of items) {
    const others = items.filter((other) => other !== item);
    gold.push({ id: question.questionId, question: query, item, draft: others.map((o) => `${o.quote} ${o.label}`).join("\n\n"), cited: others });
  }
}
console.log(`Evidence quotes: ${gold.length}, "Label: value" lines among them: ${gold.filter(({ item }) => labelValue(item.quote)).length}`);

for (const [name, rule] of Object.entries(RULES)) {
  const dropped = new Map<string, string[]>();
  const changes: string[] = [];
  let lockedDrops = 0;
  for (const row of rows) {
    if (!row.additions) continue;
    let answer = row.before;
    for (const { quote, label } of split(row.additions)) {
      const [, document, section] = at(row, label);
      if (!rule({ quote, label, document, section }, row.question, answer, citedIn(row, answer))) {
        answer += `\n\n${quote} ${label}`;
        continue;
      }
      if (row.set === "locked") { lockedDrops += 1; continue; }
      const run = row.run.split("/").at(-1)!;
      const found = labels.find((l) => l.id === row.id && l.quote === quote && l.document === document && l.section === section && l.runs.includes(run))!;
      dropped.set(found.label, [...(dropped.get(found.label) ?? []), `${row.id} ${run}`]);
    }
    if (row.final === row.before) continue;
    const [was, now] = [score(row, row.final), score(row, answer)];
    if (was !== now) changes.push(`${row.set === "locked" ? "locked" : "tuning"} ${row.id} ${row.run.split("/").at(-1)}: ${was} to ${now}`);
  }
  const lost = gold.filter(({ item, question, draft, cited }) => rule(item, question, draft, cited));
  console.log(`\n${name}`);
  for (const kind of ["wrong process", "wrong section", "repeat", "right"]) {
    const total = labels.filter((l) => l.label === kind).reduce((sum, l) => sum + l.runs.length, 0);
    console.log(`  ${kind}: ${dropped.get(kind)?.length ?? 0} of ${total}${dropped.has(kind) ? ` (${dropped.get(kind)!.join(", ")})` : ""}`);
  }
  console.log(`  evidence quotes dropped: ${lost.length} of ${gold.length}${lost.length ? ` (${lost.map(({ id }) => id).join(", ")})` : ""}`);
  console.log(`  locked additions dropped: ${lockedDrops}`);
  console.log(`  answers whose score changes: ${changes.length ? changes.join("; ") : "none"}`);
}
