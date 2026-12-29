/**
 * Collects the searches the model really made on the two tuning sets from recorded traces into queries.json, one entry
 * per recorded turn, plus each question's own text as a turn called "question". The locked questions are left out.
 * Usage: node build-queries.mjs <folder with trace.txt files> [<folder> ...]
 */
import { readFileSync, readdirSync, writeFileSync } from "node:fs";
import path from "node:path";

const SETS = { tuning: "tuning-questions.json", two: "tuning-two-document-questions.json" };
const questions = new Map();
for (const [set, file] of Object.entries(SETS)) {
  for (const question of JSON.parse(readFileSync(path.join("content/brightwell", file), "utf8")).questions) {
    questions.set(question.query, { set, id: question.id });
  }
}
const turns = [...questions].map(([query, known]) => ({ run: "question", ...known, queries: [query], retrieved: null }));
for (const root of process.argv.slice(2)) {
  const traces = readdirSync(root, { recursive: true }).filter((file) => path.basename(file) === "trace.txt").sort();
  for (const file of traces) {
    for (const line of readFileSync(path.join(root, file), "utf8").split("\n")) {
      if (!line.startsWith("TRACE ")) continue;
      const trace = JSON.parse(line.slice("TRACE ".length));
      const known = questions.get(trace.question);
      if (!known) continue;
      // `searches` holds every tool call: a ticket draft has no query.
      const queries = [...new Set(trace.searches.map((call) => call.query).filter((query) => typeof query === "string"))];
      if (queries.length === 0) continue;
      const retrieved = [...new Set(trace.evidence.map((item) => item[1]))];
      turns.push({ run: path.dirname(file), ...known, queries, retrieved });
    }
  }
}
const out = path.join(import.meta.dirname, "queries.json");
writeFileSync(out, `[\n${turns.map((turn) => JSON.stringify(turn)).join(",\n")}\n]\n`);
console.log(`${turns.length} turns, ${new Set(turns.flatMap((turn) => turn.queries)).size} distinct queries`);
