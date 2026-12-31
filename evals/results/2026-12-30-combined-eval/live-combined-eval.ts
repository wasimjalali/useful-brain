/**
 * One step of the combined eval against one Brain. run.sh starts the Brain and this.
 * Usage: jiti live-combined-eval.ts <step> <arm> <run> <Brain url> <Brain log> <checkout> <turns.jsonl>
 * (The name matches the pattern the other eval drivers look for before they start.)
 */
import { appendFileSync, statSync } from "node:fs";
import path from "node:path";

import { assertBrightwellCorpus } from "../../../src/lib/eval/live-brightwell-eval";
import { ensureSeeded } from "../../../src/lib/eval/live-northwind-eval";
import type { SeedDocumentInput } from "../../../src/lib/store/corpus-seed";
import { drive, Incomplete, LOCKED_USD, readLines, readTrace, SEED_USD, SpendLimit, TOTAL_USD, type Transport } from "./drive";
import { ARMS, STEPS, unitsOf, type Arm, type StepName } from "./plan";

async function main() {
  const [step, arm, run, url, log, checkout, file] = process.argv.slice(2);
  if (!STEPS.includes(step as StepName) || !ARMS.includes(arm as Arm) || !(Number(run) >= 1) || !file) {
    throw new Error("usage: live-combined-eval.ts <step> <arm> <run> <Brain url> <Brain log> <checkout> <turns.jsonl>");
  }
  // The seed of the code being measured: before loop 4 the Word tables were flat.
  const { brightwellSeedDocuments } = (await import(path.resolve(checkout, "src/lib/eval/brightwell-seed"))) as {
    brightwellSeedDocuments(): SeedDocumentInput[];
  };
  const seed = brightwellSeedDocuments();
  const ids = seed.map(({ documentId }) => documentId);
  await assertBrightwellCorpus(url, ids);
  await ensureSeeded(url, async () => {
    appendFileSync(file, `${JSON.stringify({ kind: "seeded", arm, usd: SEED_USD, at: new Date().toISOString() })}\n`);
    return seed;
  });
  await assertBrightwellCorpus(url, ids);
  const transport: Transport = {
    post: async (body, timeoutMs) => {
      const response = await fetch(`${url}/turns`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(body),
        signal: AbortSignal.timeout(timeoutMs),
      });
      const text = await response.text();
      // An error page isn't the Brain's own answer. Its status says enough.
      if (response.status !== 200) return { status: response.status, body: null };
      return { status: 200, body: JSON.parse(text) as Record<string, unknown> };
    },
    logSize: () => statSync(log).size,
    trace: (from, requestId) => readTrace(log, from, requestId),
    sleep: (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
    now: Date.now,
  };
  await drive(unitsOf(step as StepName, arm as Arm, Number(run)), {
    file,
    transport,
    capUsd: step === "locked" ? TOTAL_USD : TOTAL_USD - LOCKED_USD,
  });
  // Smoke is three turns: it must have seen every call's real figures.
  if (step === "smoke" && !readLines(file).some((line) => line.kind === "asked" && line.calls.length > 1)) {
    throw new Error("the Brain logged no calls");
  }
}

main().catch((error: Error) => {
  process.stderr.write(`${error.message}\n`);
  process.exitCode = error instanceof SpendLimit ? 4 : error instanceof Incomplete ? 3 : 1;
});
