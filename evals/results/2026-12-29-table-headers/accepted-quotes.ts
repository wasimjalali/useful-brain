/**
 * Lists each quote in the recorded coverage and repair replies that only the current code accepts, and which real chunks
 * of the section it cites hold it as a whole line. No model. From the repo root:
 *   git worktree add --detach verify/before e71f42d2
 *   npx jiti evals/results/2026-12-29-table-headers/accepted-quotes.ts verify/before
 */
import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";

import { previousChunkPassages, quotesFactLine, type CitedRetrievalResult } from "../../../src/lib/answer/contract";
import { brightwellSeedDocuments } from "../../../src/lib/eval/brightwell-seed";
import { chunkDocument } from "../../../src/lib/ingest/chunker";

type Repair = typeof import("../../../src/lib/models/workers-ai-citation-repair").createWorkersAiCitationRepair;
type Trace = { question: string; evidence: [string, string, string][] };

const chunks = new Map(
  brightwellSeedDocuments().map((d) => [d.documentId, chunkDocument({ documentId: d.documentId, content: d.body })]),
);
const item = (citationLabel: string, documentId: string, section: string, chunkId: string, text: string): CitedRetrievalResult => ({
  rank: 1, score: 1, chunkId, source: documentId, section, text, tokenEstimate: 1, documentId, citationLabel,
});

/** A strict token of "" is in every quote, so this is what the pass accepts, without the word-overlap fallback. */
const accepted = async (create: Repair, raw: string, evidence: CitedRetrievalResult[]) =>
  ((await create({ run: async () => ({ choices: [{ message: { role: "assistant", content: raw }, finish_reason: "stop" }] }) })({
    question: "q", evidence, strictTokens: [""],
  })) ?? "").split("\n\n").filter(Boolean);

async function main() {
  const load = async (root: string): Promise<Repair> =>
    (await import(`${root}/src/lib/models/workers-ai-citation-repair`)).createWorkersAiCitationRepair;
  const [before, now] = [await load(path.resolve(process.argv[2])), await load(process.cwd())];
  const found = new Map<string, number>();
  let replies = 0;
  let [kept, lost] = [0, 0];
  const files = readdirSync("evals/results", { recursive: true, encoding: "utf8" }).filter((name) => path.basename(name) === "trace.txt");
  for (const name of files.sort()) {
    let raws: string[] = [];
    for (const line of readFileSync(path.join("evals/results", name), "utf8").split("\n")) {
      const reply = /^(?:COVERRAW|REPAIRRAW) (\{.*)$/u.exec(line);
      if (reply) raws.push((JSON.parse(reply[1]) as { raw: string }).raw);
      if (!line.startsWith("TRACE {")) continue;
      const trace = JSON.parse(line.slice(6)) as Trace;
      // A trace names a passage's document and section only, so every chunk of that section stands behind its label.
      const evidence = trace.evidence.map(([label, id, section]) =>
        item(label, id, section, `${id}__${label}`, chunks.get(id)!.filter((c) => c.sectionHeading === section).map((c) => c.content).join("\n")));
      for (const raw of raws) {
        replies += 1;
        const [a, b] = [await accepted(before, raw, evidence), await accepted(now, raw, evidence)];
        kept += a.length;
        lost += a.filter((quote) => !b.includes(quote)).length;
        for (const quote of b.filter((text) => !a.includes(text))) {
          const label = /\[\d+\]$/u.exec(quote)![0];
          const [, id, section] = trace.evidence.find(([other]) => other === label)!;
          const all = chunks.get(id)!.map((c) => item(label, id, c.sectionHeading, c.chunkId, c.content));
          const text = quote.slice(0, -label.length).trim();
          const holds = all.filter((c) => c.section === section && quotesFactLine(text, [c.text], previousChunkPassages([c], all)));
          const key = `${trace.question}\n  quote   ${text}\n  chunks  ${holds.map((c) => c.chunkId).join(", ") || "NONE"}`;
          found.set(key, (found.get(key) ?? 0) + 1);
        }
      }
      raws = [];
    }
  }
  for (const [key, times] of found) console.log(`${times}x ${key}`);
  console.log(`${replies} replies, ${kept} quotes accepted before, ${lost} of them refused now, ${[...found.values()].reduce((a, b) => a + b, 0)} newly accepted (${found.size} different)`);
}

void main();
