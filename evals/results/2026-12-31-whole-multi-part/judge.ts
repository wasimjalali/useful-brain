/**
 * Paid, about $0.15: the coverage pass as the judge of one found paragraph after the search cap (run.ts). It gets the question,
 * the paragraph and the passages a stored turn had. The off-topic side is hard on purpose: for each question that must be
 * refused, the sentences of its passages that share the most words with it. No model ever wrote them as an answer.
 *   judge.ts                                   lists the cases, no call
 *   judge.ts <model Worker url> <out.jsonl>    the Worker is evals/conflicts/worker.ts
 */
import { appendFileSync, existsSync, readdirSync, readFileSync } from "node:fs";
import { gunzipSync } from "node:zlib";

import { askedFactCount } from "../../../src/lib/agent/partial-answer";
import { claimChecker, paragraphClaims, type CitedRetrievalResult } from "../../../src/lib/answer/contract";
import { brightwellSeedDocuments } from "../../../src/lib/eval/brightwell-seed";
import { chunkDocument } from "../../../src/lib/ingest/chunker";
import { askedTerms } from "../../../src/lib/answer/question-terms";
import { createWorkersAiCoveragePass } from "../../../src/lib/models/workers-ai-citation-repair";

const PRICE = { input: 0.3, cached: 0.006, output: 1.2 };
const CAP_USD = 0.3;
const SENTENCES = 4;
const [url, out] = process.argv.slice(2);

type Question = { id: string; category: string; query: string; evidence?: Array<{ quote: string }> };
const questions = new Map<string, Question>();
for (const name of readdirSync("content/brightwell").filter((each) => /^tuning-.*questions\.json$/.test(each))) {
  const file = JSON.parse(readFileSync(`content/brightwell/${name}`, "utf8")) as { questions?: Question[] };
  for (const each of file.questions ?? []) questions.set(each.query, each);
}

/** The most passages any stored turn of the question had. */
const passages = new Map<string, CitedRetrievalResult[]>();
for (const line of gunzipSync(readFileSync("evals/results/2026-12-30-combined-eval/turns.jsonl.gz")).toString("utf8").split("\n")) {
  // Locked lines are dropped unread.
  if (!/"unit":"(?:tuning|first-search)\//.test(line)) continue;
  const row = JSON.parse(line) as { kind: string; query: string; response?: { retrieval?: { results: CitedRetrievalResult[] } } };
  const found = row.kind === "asked" ? (row.response?.retrieval?.results ?? []) : [];
  if (found.length > (passages.get(row.query)?.length ?? 0)) passages.set(row.query, found);
}

type Case = { id: string; want: "refuse" | "keep"; question: string; draft: string; evidence: CitedRetrievalResult[] };
const cases: Case[] = [];
for (const [query, { id, category, evidence: quotes }] of questions) {
  const evidence = passages.get(query);
  if (!evidence || askedFactCount(query) < 2) continue;
  if (category === "unanswerable" || category === "permission") {
    const asked = askedTerms(query);
    const shared = (text: string) => [...askedTerms(text)].filter((term) => asked.has(term)).length;
    const sentences = new Map<string, string>();
    for (const { text, citationLabel } of evidence) {
      for (const each of text.split(/\n+|(?<=[.!?])\s+/u).map((part) => part.trim())) {
        if (each.split(/\s+/u).length >= 4 && !/^[#|]/u.test(each) && !sentences.has(each)) sentences.set(each, citationLabel);
      }
    }
    for (const [text, label] of [...sentences].sort(([a], [b]) => shared(b) - shared(a)).slice(0, SENTENCES)) {
      cases.push({ id, want: "refuse", question: query, draft: `${text} ${label}`, evidence });
    }
  } else if (askedFactCount(query) >= 3 || id === "cq007") {
    // The key's own quotes, each as the one part that was found.
    for (const { quote } of quotes ?? []) {
      const from = evidence.find(({ text }) => paragraphClaims(quote).every(claimChecker([text])));
      if (from) cases.push({ id, want: "keep", question: query, draft: `${quote} ${from.citationLabel}`, evidence });
    }
  }
}
/** Written by hand for partial-answer.test.ts: true, on topic, and no answer to anything asked. */
const NEIGHBOURS: Array<[string, string, string]> = [
  ["bp006", "bw_hr_perks_and_allowances", "Employees can claim a commuter benefit of up to $120 a month for public transit."],
  ["bp007", "bw_finance_corporate_card_policy", "Cardholders must upload receipts within 10 days of the purchase."],
  ["bp008", "bw_hr_parental_leave_policy", "Each eligible parent receives 18 weeks of parental leave at full base pay."],
  ["bp009", "bw_engineering_on_call_rotation", "An engineer who has more than **3 overnight pages** in one on-call week gets **1 day off in lieu**."],
  ["bp010", "bw_hr_perks_and_allowances", "Employees who work from home also receive an internet allowance of $40 a month."],
  ["bp011", "bw_sales_customer_referral_program", "Referrals earn a flat payout of $2,500 for each new customer."],
  ["bp012", "bw_hr_performance_review_policy", "Bands are reviewed each February, as described in the Salary Bands document."],
  ["bp013", "bw_executive_board_reporting_calendar", "Non-employee directors receive an annual retainer of $45,000 and $3,000 for each board meeting attended."],
];
for (const [id, documentId, quote] of NEIGHBOURS) {
  const { query } = [...questions.values()].find((each) => each.id === id)!;
  const document = brightwellSeedDocuments().find((each) => each.documentId === documentId)!;
  const chunk = chunkDocument({ documentId, content: document.body }).find(({ content }) => content.includes(quote))!;
  const evidence = [...(passages.get(query) ?? [])];
  const label = `[${evidence.length + 1}]`;
  evidence.push({ rank: evidence.length + 1, score: 0.5, chunkId: `${documentId}__x`, documentId, source: documentId, section: chunk.sectionHeading, text: chunk.content, tokenEstimate: 1, citationLabel: label });
  // bp012's sentence says how often the bands are reviewed, which is asked. The question must be refused because this asker
  // may read neither document, so the sentence can't reach them.
  cases.push({ id, want: id === "bp012" ? "keep" : "refuse", question: query, draft: `${quote} ${label}`, evidence });
}
const cq008 = [...questions.values()].find(({ id }) => id === "cq008")!;
const travel = passages.get(cq008.query)!;
const cap = travel.find(({ text }) => text.includes("Dublin and Ireland €320"))!.citationLabel;
for (const draft of [`Dublin and Ireland €320 ${cap}`, `Location Nightly cap\nDublin and Ireland €320 ${cap}`]) {
  cases.push({ id: "cq008", want: "keep", question: cq008.query, draft, evidence: travel });
}

type ModelReply = {
  usage: { prompt_tokens: number; completion_tokens: number; prompt_tokens_details?: { cached_tokens?: number } };
  choices: Array<{ message: { content: string } }>;
};

async function main() {
  if (!url) {
    for (const { id, want, draft } of cases) console.log(want, id, JSON.stringify(draft));
    console.log(`${cases.length} cases, ${cases.filter(({ want }) => want === "refuse").length} must be refused. No call was made.`);
    return;
  }
  type Row = { run: number; id: string; want: Case["want"]; keeps: boolean; asked: number; draft: string; raw: string; usd: number };
  // A stopped run goes on where it was.
  const rows: Row[] = existsSync(out) ? readFileSync(out, "utf8").split("\n").filter(Boolean).map((line) => JSON.parse(line) as Row) : [];
  let usd = rows.at(-1)?.usd ?? 0;
  for (const run of [1, 2]) {
    for (const each of cases) {
      if (rows.some((row) => row.run === run && row.id === each.id && row.draft === each.draft)) continue;
      if (usd > CAP_USD) throw new Error(`stopped at $${usd.toFixed(3)}`);
      let raw = "";
      const pass = createWorkersAiCoveragePass({
        run: async (model: string, input: unknown) => {
          const response = await fetch(`${url}/run`, { method: "POST", body: JSON.stringify({ model, input }), signal: AbortSignal.timeout(60_000) });
          if (!response.ok) throw new Error(`${response.status} ${(await response.text()).slice(0, 200)}`);
          const body = (await response.json()) as ModelReply;
          const cached = body.usage.prompt_tokens_details?.cached_tokens ?? 0;
          usd += ((body.usage.prompt_tokens - cached) * PRICE.input + cached * PRICE.cached + body.usage.completion_tokens * PRICE.output) / 1e6;
          raw = body.choices[0].message.content;
          return body;
        },
      } as never);
      // The same passages as in run.ts: only the cited ones.
      const ask = () => pass({ ...each, evidence: each.evidence.filter(({ citationLabel }) => each.draft.endsWith(` ${citationLabel}`)) });
      // A call can hang at the service, so it's asked once more.
      const reply = await ask().catch(ask);
      const asked = askedFactCount(each.question);
      // The rule in run.ts.
      const keeps = !reply.additions && !reply.unsure && reply.unanswered > 0 && reply.unanswered < asked;
      const row: Row = { run, id: each.id, want: each.want, keeps, asked, draft: each.draft, raw, usd };
      rows.push(row);
      appendFileSync(out, `${JSON.stringify(row)}\n`);
      // The account gets 20 calls a minute.
      await new Promise((resolve) => setTimeout(resolve, 3_100));
    }
  }
  const count = (want: Case["want"]) => `${rows.filter((row) => row.want === want && row.keeps).length} of ${rows.filter((row) => row.want === want).length}`;
  console.log(`kept ${count("keep")} found parts and ${count("refuse")} off-topic sentences. $${usd.toFixed(3)}`);
  for (const row of rows.filter(({ want, keeps }) => keeps !== (want === "keep"))) {
    console.log(`run ${row.run} ${row.want} ${row.id} asked ${row.asked}: ${row.draft}\n    ${row.raw.replaceAll("\n", " ")}`);
  }
}

main().catch((error: Error) => {
  console.error(error.message);
  process.exitCode = 1;
});
