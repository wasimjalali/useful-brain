/**
 * Free. Estimates the input tokens of each recorded turn at several floors against the turn's limit, where it ends as
 * unavailable. A trace doesn't say which searches were asked together, so it assumes the first three were, then one more,
 * then, for a turn that wanted a fifth, one more call after the refusal. Tokens are the repo's own estimate.
 * Usage: jiti token-limit.ts <corpus.sqlite> <search.jsonl>
 */
import { AGENT_BUDGETS } from "../../../src/lib/agent/budgets";
import { LIVE_KNOWLEDGE_SYSTEM_PROMPT } from "../../../src/lib/agent/run";
import { countTokens } from "../../../src/lib/ingest/tokenizer";
import { REAL_STACK_FINGERPRINT } from "../../../src/lib/retrieve/fingerprint";
import { evidenceTokens, loadCorpus } from "./replay";
import { jobKey, readRecords } from "./search";
import { loadTurns, principalFor } from "./turns";

async function main() {
  const [corpusFile, recordFile] = process.argv.slice(2);
  if (!corpusFile || !recordFile) throw new Error("usage: token-limit.ts <corpus.sqlite> <search.jsonl>");
  const corpus = await loadCorpus(corpusFile);
  const records = new Map(readRecords(recordFile).map((record) => [jobKey(record.userId, record.query), record]));
  const turns = loadTurns().filter((turn) => turn.run !== "question");
  const prompt = countTokens(LIVE_KNOWLEDGE_SYSTEM_PROMPT);
  const limit = AGENT_BUDGETS.maxInputTokens;
  console.log(`| Floor | Turns over ${limit} | Longest b2047 turn |\n|---|---|---|`);
  for (const floor of [0.05, 0.02, 0.01, 0.005]) {
    const totals = turns.map((turn) => {
      const texts = turn.queries.map((query) => {
        const { headChunkIds, scores } = records.get(jobKey(principalFor(turn.question.principal).userId, query))!;
        const ranked = [...headChunkIds].sort((left, right) => scores.plain[right] - scores.plain[left]);
        return evidenceTokens(corpus, ranked.filter((id) => scores.plain[id] >= floor).slice(0, REAL_STACK_FINGERPRINT.topK));
      });
      const first = prompt + texts.slice(0, 3).reduce((sum, value) => sum + value, 0);
      const all = first + (texts[3] ?? 0);
      return { id: turn.id, tokens: prompt + first + (texts.length > 3 ? all : 0) + (turn.wantedMore ? all : 0) };
    });
    const longest = Math.max(...totals.filter((turn) => turn.id === "b2047").map((turn) => turn.tokens));
    console.log(`| ${floor} | ${totals.filter((turn) => turn.tokens > limit).length} of ${turns.length} | ${longest} |`);
  }
}

main().catch((error: Error) => {
  console.error(error.message);
  process.exitCode = 1;
});
