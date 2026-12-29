/**
 * For #442: the tuning-set answers in a replay that miss a part the documents state, and where each part went. Prints the draft
 * sentences that aren't in the answer too. Also runs quote salvage on every recorded draft with and without section headings (#448).
 *   npx jiti evals/results/2026-12-29-coverage-additions/lost-parts.ts verify/main.jsonl <checkout with heading-salvage.patch>
 */
import { readFileSync } from "node:fs";
import path from "node:path";

import { normalizeSupportText, withoutMarkers } from "../../../src/lib/answer/contract";
import { appendSearchHit, createLedger, salvageVerbatimQuotes } from "../../../src/lib/agent/host-grounding";
import { loadBrightwellQuestions } from "../../../src/lib/eval/brightwell-questions";
import { statesFact } from "../../../src/lib/eval/score-northwind-answer";
import { brightwellSeedDocuments } from "../../../src/lib/eval/brightwell-seed";
import { chunkDocument } from "../../../src/lib/ingest/chunker";

type Row = { run: string; set: string; id: string; question: string; draft: string; capped: boolean; before: string; asked: boolean; reply: string | null; final: string; missingPart: boolean; evidence: [string, string, string][] };

const REFUSAL = "I do not have enough retrieved evidence";
const documents = new Map(brightwellSeedDocuments().map((d) => [d.documentId, chunkDocument({ documentId: d.documentId, content: d.body })]));
const passage = (document: string, section: string) => documents.get(document)!.filter((c) => c.sectionHeading === section).map((c) => c.content).join("\n");
const flat = (text: string) => normalizeSupportText(withoutMarkers(text));
const sentences = (text: string) => withoutMarkers(text).split(/\n+|(?<=[.!?])\s+/u).map((s) => s.trim()).filter((s) => flat(s) && !/^[|\s:-]+$/u.test(s));

async function main() {
  const rows = readFileSync(process.argv[2], "utf8").trim().split("\n").map((line) => JSON.parse(line) as Row);
  const questions = new Map(
    ["tuning-questions", "tuning-two-document-questions", "tuning-partial-questions", "tuning-whole-questions"]
      .flatMap((name) => loadBrightwellQuestions(`content/brightwell/${name}.json`).questions)
      .map((q) => [q.query, q]),
  );
  const groups = new Map<string, string[]>();
  let [answerable, failed] = [0, 0];
  const cut = new Map<string, string[]>();
  for (const row of rows) {
    const question = questions.get(row.question);
    if (!question || question.evidence.length === 0 || ["permission", "unanswerable"].includes(question.category)) continue;
    // No draft at all: the turn failed then and was asked again.
    if (!row.draft.trim()) { failed += 1; continue; }
    answerable += 1;
    const facts: string[][] = question.expectedFacts ?? [];
    const missing = facts.filter((fact) => !statesFact(row.final, fact));
    // Questions without written facts: an expected document that no citation covers.
    const cited = new Set((row.final.match(/\[\d+\]/gu) ?? []).map((label) => row.evidence.find(([l]) => l === label)?.[1]));
    const uncited = facts.length === 0 ? question.expectedDocumentIds.filter((id: string) => !cited.has(id)) : [];
    const dropped = sentences(row.draft).filter((s) => !flat(row.final).includes(flat(s)) && !s.startsWith(REFUSAL));
    if (dropped.length > 0) {
      const key = `CUT ${row.id}${row.capped ? " (search cap)" : ""}: ${row.question}\n${dropped.map((s) => `  DROPPED ${s}`).join("\n")}\n  ANSWER  ${row.final.replace(/\n+/gu, " / ").slice(0, 700)}`;
      cut.set(key, [...(cut.get(key) ?? []), row.run.split("/").at(-1)!]);
    }
    if (missing.length === 0 && uncited.length === 0) continue;
    const retrieved = (id: string) => row.evidence.some(([, document]) => document === id);
    const where = missing.map((fact) => {
      const gold = question.evidence.filter(({ quote }: { quote: string }) => statesFact(quote, fact)).map(({ documentId }: { documentId: string }) => documentId);
      const inEvidence = row.evidence.filter(([, document, section]) => statesFact(passage(document, section), fact)).map(([label, document, section]) => `${label} ${document} > ${section}${gold.includes(document) ? "" : " (not in the key)"}`);
      return `${fact[0]}: passages that state it: ${inEvidence.join("; ") || "none retrieved"}, in draft ${statesFact(row.draft, fact)}, after grounding ${statesFact(row.before, fact)}, in coverage reply ${row.reply === null ? "not asked" : statesFact(row.reply, fact)}`;
    });
    const key = [
      `## ${row.id}${row.capped ? " (search cap)" : ""}${row.final.startsWith(REFUSAL) ? " refused" : ""}${row.missingPart ? " +line" : ""}`, `Q: ${row.question}`,
      ...where.map((line) => `LOST ${line}`), ...uncited.map((id) => `UNCITED ${id}, retrieved ${retrieved(id)}`),
      ...dropped.map((s) => `DROPPED ${s}`), `ANSWER ${row.final.replace(/\n+/gu, " / ").slice(0, 600)}`,
    ].join("\n");
    groups.set(key, [...(groups.get(key) ?? []), row.run.split("/").at(-1)!]);
  }
  for (const [key, runs] of [...groups].sort()) console.log(`${key}\nRUNS ${runs.join(", ")}\n`);
  for (const [key, runs] of [...cut].sort()) console.log(`${key}\n  RUNS ${runs.join(", ")}`);
  console.log(`${failed} failed turns left out. ${answerable} answerable tuning turns, ${[...groups.values()].flat().length} miss a part`);

  const heading = (await import(`${path.resolve(process.argv[3])}/src/lib/agent/host-grounding`)) as { salvageVerbatimQuotes: typeof salvageVerbatimQuotes };
  let [different, same] = [0, 0];
  for (const row of rows) {
    const ledger = createLedger();
    for (const [label, documentId, section] of row.evidence) appendSearchHit(ledger, { chunkId: `${documentId}__${label}`, documentId, version: null, section, text: passage(documentId, section) });
    const [a, b] = [salvageVerbatimQuotes(row.draft, ledger), heading.salvageVerbatimQuotes(row.draft, ledger)];
    if (a === b) same += 1;
    else {
      different += 1;
      console.log(`SALVAGE ${row.set} ${row.id} ${row.run.split("/").at(-1)}\n  now       ${a?.replace(/\n+/gu, " / ")}\n  headings  ${b?.replace(/\n+/gu, " / ")}`);
    }
  }
  console.log(`Salvage run on every draft, needed or not: ${different} differ with headings, ${same} don't`);
}

void main();
