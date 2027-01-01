/**
 * Free: writes cases/*.json from what the repo already stores, so nothing of today's setup has to be paid for again.
 *   - searches, today's re-ranker scores and the passages: results/2026-12-29-trademark-guide (770 recorded tuning searches)
 *   - answers, their passages and their times: results/2026-12-31-whole-multi-part (the code that shipped, arm `host`)
 * Only tuning questions. The locked 120 are never read.
 * Usage: npx jiti evals/openrouter/build-cases.ts
 */
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import path from "node:path";
import { gunzipSync, gzipSync } from "node:zlib";

import { filterChunks } from "../../src/lib/acl/access";
import { EVAL_PRINCIPALS } from "../../src/lib/eval/eval-principals";
import type { ChunkRecord } from "../../src/lib/retrieve/types";
import { passagesCached } from "./answers";
import type { AnswerCase, EmbeddingCases, Passage, RerankCase } from "./cases";

const { DatabaseSync } = createRequire(__filename)("node:sqlite") as {
  DatabaseSync: new (file: string, options: { readOnly: boolean }) => { prepare(sql: string): { all(): Array<Record<string, string>> } };
};
const EVALS = path.resolve(__dirname, "..");
const SEARCHES = path.join(EVALS, "results/2026-12-29-trademark-guide");
const ANSWERS = path.join(EVALS, "results/2026-12-31-whole-multi-part/turns.jsonl.gz");
const BRIGHTWELL = path.join(EVALS, "../content/brightwell");
const unzipped = (file: string) => gunzipSync(readFileSync(file));
const jsonLines = <T>(file: string) => unzipped(file).toString("utf8").split("\n").filter(Boolean).map((line) => JSON.parse(line) as T);

type Question = {
  id: string;
  category: string;
  query: string;
  principal: string;
  expected_facts?: string[][];
  evidence?: Array<{ document_id: string; quote: string }>;
};
const questionsOf = (name: string) => (JSON.parse(readFileSync(path.join(BRIGHTWELL, name), "utf8")) as { questions: Question[] }).questions;
/** A chunk's id without the generation it was stored under. */
const keyOf = (chunkId: string) => chunkId.split("--g-")[0];

// The corpus the searches ran on.
const file = path.join(mkdtempSync(path.join(tmpdir(), "model-evals-")), "corpus.sqlite");
writeFileSync(file, unzipped(path.join(SEARCHES, "corpus.sqlite.gz")));
const rows = new DatabaseSync(file, { readOnly: true })
  .prepare("SELECT chunk_id, document_id, heading, content, access_scope, allowed_roles, allowed_departments, metadata FROM chunks ORDER BY chunk_id")
  .all();
const passages: Record<string, Passage> = Object.fromEntries(
  rows.map((row) => [keyOf(row.chunk_id), { documentId: row.document_id, heading: row.heading, content: row.content }]),
);

const tuning = questionsOf("tuning-questions.json");
const flat = (text: string) => text.replace(/\s+/g, " ");
/** Two quotes come from a table the corpus stores another way, one `Name: value` line a row. */
const STORED_AS: Record<string, string> = { bt041: "Product: Lantern Plus;", bt042: "Department: Engineering;" };
/** Passages that state the whole answer as well, though the question's quote is from another one. Read by hand. */
const ALSO_RIGHT: Record<string, string[]> = {
  bt025: [
    "bw_engineering_hub_error_code_reference__reading_an_error_in_the_logs__005",
    "bw_engineering_platform_architecture_overview__logs_and_audit_trail__006",
    "bw_support_lantern_portal_admin_guide__audit_log__009",
  ],
};
/** The passages that hold one of the question's quotes. Each question here asks one thing, so any of them is right. */
function rightPassages(question: Question): string[] {
  const quotes = question.evidence ?? [];
  const right = Object.keys(passages).filter((key) =>
    quotes.some(({ document_id, quote }) => passages[key].documentId === document_id && flat(passages[key].content).includes(flat(STORED_AS[question.id] ?? quote))),
  );
  if (right.length === 0) throw new Error(`${question.id}: no passage holds its quote`);
  const also = ALSO_RIGHT[question.id] ?? [];
  if (!also.every((key) => passages[key])) throw new Error(`${question.id}: a passage that is right as well is gone`);
  return [...right, ...also];
}

// ---- re-ranker ----
type Recorded = { query: string; userId: string; headChunkIds: string[]; scores: { plain: Record<string, number> } };
const recorded = jsonLines<Recorded>(path.join(SEARCHES, "search-1.jsonl.gz"));
const turns = JSON.parse(readFileSync(path.join(SEARCHES, "queries.json"), "utf8")) as Array<{ id: string; run: string; queries: string[] }>;
function rerankCase(question: Question, query: string, id = question.id): RerankCase {
  const search = recorded.find((item) => item.query === query && item.userId === question.principal);
  if (!search) throw new Error(`${id}: this search isn't recorded`);
  const sent = search.headChunkIds.map(keyOf);
  const covered = question.category !== "unanswerable";
  return {
    id,
    kind: covered ? (question.category === "trap" ? "look-alikes" : "covered") : "not covered",
    language: "en",
    query,
    passages: sent,
    right: covered ? rightPassages(question).filter((key) => sent.includes(key)) : [],
    today: Object.fromEntries(search.headChunkIds.map((id) => [keyOf(id), search.scores.plain[id]])),
  };
}
const GERMAN_SEARCHES: Record<string, string> = {
  bt028: "Wie lange dauert es nach der Freigabe einer Rückerstattung, bis der Kunde das Geld tatsächlich sieht?",
  bt029: "Wie lange muss ich bei Brightwell gearbeitet haben, bevor ich bezahlte Elternzeit nehmen kann?",
  bt034: "Ein Interessent will 27 % Rabatt auf einen Abschluss. Wer muss einen Rabatt in dieser Höhe genehmigen?",
  bt044: "Welche Büros sind am 2. August 2027 geschlossen?",
  bt048: "Bekommen Vertriebsleiter einen Firmenwagen?",
};
// Every tuning question about look-alikes, a table, a picture or a scan, in its own words: 17. Then the 4 that no
// document answers, in their own words and as the model first searched for them: 8. No case was picked by its result.
const covered = tuning.filter(({ category }) => ["trap", "table", "image", "scan"].includes(category));
const uncovered = tuning.filter(({ category }) => category === "unanswerable");
const rerank: RerankCase[] = [
  ...covered.map((question) => rerankCase(question, question.query)),
  ...uncovered.map((question) => rerankCase(question, question.query)),
  ...uncovered.map((question) => rerankCase(question, turns.find(({ id, run }) => id === question.id && run !== "question")!.queries[0], `${question.id}-model`)),
  // The same passages with the question in German. Today's scores were never recorded for these.
  ...Object.entries(GERMAN_SEARCHES).map(([id, query]) => {
    const question = tuning.find((item) => item.id === id)!;
    return { ...rerankCase(question, question.query, `${id}-de`), language: "de" as const, query, today: null };
  }),
];

// ---- embeddings ----
const GERMAN_QUESTIONS: Record<string, string> = {
  bt016: "Wer genehmigt den Austausch eines Laptops vor dem regulären Austauschtermin?",
  bt017: "Wenn ich mit einer Schadensberechnung für zurückgegebene Geräte nicht einverstanden bin, bei wem lege ich Einspruch ein und wie viel Zeit habe ich?",
  bt018: "Wie viel Zeit hat der Einsatzleiter nach der Ausrufung eines Katastrophenfalls, um über den Abbruch der gesamten Failover-Sequenz zu entscheiden?",
  bt019: "Der 90-tägige Deal-Schutz eines unserer Wiederverkäufer läuft bald ab, aber der Kunde prüft noch. Kann er verlängert werden?",
  bt020: "Ich habe einen Abschluss über 45.000 Dollar mit einem Kunden mit etwa 300 Mitarbeitern zu Standardbedingungen. Muss er durch den Deal Desk?",
  bt021: "Mein Kunde wurde zu Quartalsbeginn einem anderen Vertriebler zugewiesen. Behalte ich die Provision für den Abschluss und wer verdient an der Verlängerung?",
  bt022: "Was passiert mit der 30-Tage-Frist einer Datenschutzanfrage, solange wir die Identität des Antragstellers noch prüfen?",
  bt023: "Wie oft müssen wir dem Kunden mindestens schreiben, solange ein P0-Ticket offen ist?",
  bt024: "In einer Textvorlage steht eine Zahl, die veraltet aussieht. Darf ich sie vor dem Senden einfach korrigieren?",
  bt025: "Wie lange bewahren wir die Protokolle von Anmeldeversuchen und Admin-Aktionen auf?",
};
// The first 25 tuning questions, all with one right passage. The last 10 are asked in German.
const embeddings: EmbeddingCases = { readable: {}, questions: [] };
for (const question of tuning.slice(0, 25)) {
  const german = GERMAN_QUESTIONS[question.id];
  embeddings.questions.push({ id: question.id, language: german ? "de" : "en", query: german ?? question.query, principal: question.principal, right: rightPassages(question) });
  const person = EVAL_PRINCIPALS.find(({ key }) => key === question.principal);
  if (!person) throw new Error(`unknown principal ${question.principal}`);
  const { allowed } = filterChunks(
    person,
    rows.map((row) => ({
      chunkId: row.chunk_id,
      documentId: row.document_id,
      accessScope: row.access_scope,
      allowedRoles: JSON.parse(row.allowed_roles) as string[],
      allowedDepartments: JSON.parse(row.allowed_departments) as string[],
      metadata: JSON.parse(row.metadata) as Record<string, unknown>,
    })) as ChunkRecord[],
  );
  embeddings.readable[question.principal] = [...new Set(allowed.map(({ documentId }) => documentId))];
}

// ---- answers ----
type StoredTurn = {
  kind: string;
  arm: string;
  step: string;
  run: number;
  id: string;
  calls: Array<{ pass: string; ms: number; input: number; output: number; cached: number; finish: string; text: string | null; tools: Array<{ name: string; args: string }> }>;
  response: { retrieval: { results: Array<{ chunkId: string; citationLabel: string; source: string; section: string; text: string; score: number }> } };
};
const stored = jsonLines<StoredTurn>(ANSWERS).filter(({ kind, arm, step }) => kind === "asked" && arm === "host" && step.startsWith("pairs"));
function answerCase(question: Question): AnswerCase | null {
  const runs = stored.filter(({ id }) => id === question.id).sort((left, right) => left.run - right.run);
  const drafts = runs.map(({ calls }) => calls.findLast(({ pass, finish }) => pass === "agent" && finish === "stop"));
  const first = runs[0]?.calls[0];
  const search = first?.tools.find(({ name }) => name === "search_knowledge");
  const shown = runs[0]?.response.retrieval.results ?? [];
  if (runs.length !== 2 || drafts.some((draft) => !draft?.text) || !search || shown.length === 0) return null;
  return {
    id: question.id,
    refuses: question.category === "unanswerable",
    question: question.query,
    facts: question.expected_facts ?? [],
    search: (JSON.parse(search.args) as { query: string }).query,
    evidence: shown.map(({ chunkId, citationLabel, source, section, text, score }) => ({ key: keyOf(chunkId), label: citationLabel, source, section, text, score })),
    today: runs.map(({ calls }, index) => ({
      text: drafts[index]!.text!,
      answerMs: drafts[index]!.ms,
      searchCallMs: calls[0].ms,
      jsonMs: calls.find(({ pass }) => pass === "coverage")?.ms ?? null,
      cached: passagesCached(drafts[index]!, calls[0]),
    })),
  };
}
/** The first `count` questions of a set whose two stored runs hold everything a case needs. */
function firstOf(name: string, count: number, wanted: (question: Question) => boolean): AnswerCase[] {
  const cases = questionsOf(name).filter(wanted).flatMap((question) => answerCase(question) ?? []);
  if (cases.length < count) throw new Error(`${name} gives ${cases.length} of ${count} cases`);
  return cases.slice(0, count);
}
const asks = ({ category, expected_facts }: Question) => category !== "unanswerable" && category !== "permission" && (expected_facts?.length ?? 0) > 0;
const mustRefuse = ({ category }: Question) => category === "unanswerable";
const answers: AnswerCase[] = [
  ...firstOf("tuning-two-document-questions.json", 12, asks),
  ...firstOf("tuning-silent-loss-questions.json", 8, asks),
  ...firstOf("tuning-combined-questions.json", 4, asks),
  ...firstOf("tuning-whole-questions.json", 4, mustRefuse),
  ...firstOf("tuning-partial-questions.json", 2, mustRefuse),
];

const save = (name: string, value: unknown) => writeFileSync(path.join(__dirname, "cases", name), `${JSON.stringify(value, null, 1)}\n`);
writeFileSync(path.join(__dirname, "cases/passages.json.gz"), gzipSync(JSON.stringify(passages), { level: 9 }));
save("rerank.json", rerank);
save("embeddings.json", embeddings);
save("answers.json", answers);
console.log(`${Object.keys(passages).length} passages, ${rerank.length} re-ranker cases, ${embeddings.questions.length} embedding questions, ${answers.length} answer questions`);
