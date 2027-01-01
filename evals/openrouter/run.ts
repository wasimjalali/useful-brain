/**
 * Runs one step of the OpenRouter comparison. It's started by .github/workflows/model-evals.yml only: the key never
 * leaves GitHub. Usage: jiti evals/openrouter/run.ts <key or a step> <cap in dollars> [cap for all tests together] [why it is raised] [what the locked step wants typed]
 */
import { mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";

import { answersStep } from "./answers";
import { CallFailed, createClient, Meter, placeOf, Stopped, type Client, type KeyStatus } from "./client";
import { conflictsStep } from "./conflicts";
import { embeddingsStep } from "./embeddings";
import { picturesStep } from "./pictures";
import { dollars, type Step } from "./report";
import { rerankStep } from "./rerank";
import { ANSWER_PROVIDERS, ANSWER_RESERVE, CONFLICT_EMBEDDERS, EMBEDDERS, OCR, READERS, RERANKERS, TOTAL_CAP_USD, type Candidate } from "./shortlist";
import { LOCKED_WORDS, STACK_STEPS } from "./stack";

type Steps = Record<string, { run: Step; candidates: Candidate[]; confirmation?: RegExp }>;
export const STEPS: Steps = {
  rerank: { run: rerankStep, candidates: RERANKERS },
  embeddings: { run: embeddingsStep, candidates: EMBEDDERS },
  conflicts: { run: conflictsStep, candidates: CONFLICT_EMBEDDERS },
  pictures: { run: picturesStep, candidates: [...READERS, OCR.carrier] },
  answers: { run: answersStep, candidates: ANSWER_PROVIDERS },
  /** Only if one of the three in `answers` fails. */
  reserve: { run: answersStep, candidates: ANSWER_RESERVE },
};
/** How long OpenRouter gets to count the last calls before the key's usage is read again. */
const SETTLE_MS = 15_000;

/** Whether a text that will be public holds the key, in the clear or as base64, or anything shaped like one. */
export function holdsKey(text: string, apiKey: string): boolean {
  const bytes = Buffer.from(apiKey);
  // Base64 depends on where the key starts within a group of three bytes, so each start is tried, without its uneven ends.
  const encoded = [0, 1, 2].map((shift) => Buffer.concat([Buffer.alloc(shift), bytes]).toString("base64").slice(4, -4));
  return [apiKey, "sk-or-", ...encoded].some((part) => text.includes(part));
}

/** Each endpoint must be on OpenRouter's no-retention list today, without its "Safety Retention", at no more than our price. */
export async function checkEndpoints(client: Client, candidates: Candidate[]): Promise<void> {
  const list = await client.noRetentionList();
  const wrong = candidates.flatMap(({ id, endpoints, price }) =>
    endpoints.flatMap((tag) => {
      const entry = list.find((item) => item.model_id === id && item.tag === tag);
      if (!entry) return [`${id} on ${tag} isn't on the no-retention list`];
      if (entry.safety_retention !== false) return [`${id} on ${tag} may keep requests for safety checks`];
      const { prompt, completion } = entry.pricing as { prompt: string; completion: string };
      const isDearer = Number(prompt) * 1e6 > price.input * 1.001 || Number(completion) * 1e6 > price.output * 1.001;
      return isDearer ? [`${id} on ${tag} costs more than the shortlist says`] : [];
    }),
  );
  if (wrong.length > 0) throw new Stopped(`nothing was asked: ${wrong.join("; ")}`);
}

const keyLine = ({ limitUsd, leftUsd }: KeyStatus) =>
  `The key works. Limit: ${limitUsd === null ? "none" : dollars(limitUsd, 2)}. Left: ${leftUsd === null ? "no limit" : dollars(leftUsd, 2)}.`;

export async function runStep(input: {
  step: string;
  capUsd: number;
  /** What all tests together may spend, the usual $5 if it isn't given. More needs a reason, which the report repeats. */
  totalUsd?: number;
  reason?: string;
  /** What a step that may run once wants typed before it starts. */
  confirmation?: string;
  /** GitHub's count of this run's starts. "Re-run jobs" starts it again with the words typed the first time. */
  attempt?: string;
  /** Instead of the real steps, in a test. */
  steps?: Steps;
  apiKey: string;
  say: (line: string) => void;
  /** Saves what may be public. Called once, and only after the text was looked through. */
  save: (files: Record<string, string>) => void;
  fetch?: typeof fetch;
  sleep?: (ms: number) => Promise<void>;
}): Promise<boolean> {
  const { step, capUsd, apiKey, totalUsd = TOTAL_CAP_USD.usual, reason = "" } = input;
  const sleep = input.sleep ?? ((ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms)));
  const say = (line: string) => input.say(holdsKey(line, apiKey) ? "a line was left out: it held a key" : line);
  const meter = new Meter(capUsd);
  const client = createClient({ apiKey, meter, fetch: input.fetch, sleep });
  const report: string[] = [];
  let raw: unknown = null;
  let isWhole = false;
  let before: KeyStatus | null = null;
  try {
    before = await client.keyStatus();
    say(keyLine(before));
    if (step === "key") return true;
    const steps: Steps = input.steps ?? { ...STEPS, ...STACK_STEPS };
    const chosen = Object.hasOwn(steps, step) ? steps[step] : undefined;
    if (!chosen) throw new Stopped("there's no such step");
    if (chosen.confirmation && !chosen.confirmation.test(input.confirmation ?? "")) throw new Stopped(`this step runs once, so it has to be confirmed in words: ${LOCKED_WORDS}`);
    if (chosen.confirmation && input.attempt !== "1") throw new Stopped("this step runs once, so it can't be started again with Re-run jobs");
    if (!(capUsd > 0)) throw new Stopped("the cap has to be a number of dollars above 0");
    if (!(totalUsd > 0 && totalUsd <= TOTAL_CAP_USD.most)) throw new Stopped(`the cap for all tests together has to be above 0 and at most ${dollars(TOTAL_CAP_USD.most, 2)}`);
    if (totalUsd > TOTAL_CAP_USD.usual && !reason.trim()) throw new Stopped(`more than ${dollars(TOTAL_CAP_USD.usual, 2)} for all tests together needs a reason`);
    if (before.usedUsd + capUsd > totalUsd) {
      throw new Stopped(`the key has spent ${dollars(before.usedUsd, 2)} so far, so a cap of ${dollars(capUsd, 2)} could pass the ${dollars(totalUsd, 2)} for all tests together`);
    }
    await checkEndpoints(client, chosen.candidates);
    const { lines, stopped } = await chosen.run({ client, candidates: chosen.candidates, log: say, confirmation: input.confirmation, keep: (value) => (raw = value) });
    report.push(`# ${step}, ${new Date().toISOString().slice(0, 10)}`, "", ...lines);
    if (stopped) throw new Stopped(stopped);
    isWhole = true;
  } catch (error) {
    const why = error instanceof Stopped || error instanceof CallFailed ? error.message : `a mistake in the script: ${placeOf(error)}`;
    report.push("", `Stopped early, so this isn't a result: ${why}`);
  }
  if (before && step !== "key") {
    report.push("", `Spent by this step: ${dollars(meter.spentUsd)}, counted from the replies, at most ${dollars(capUsd, 2)}.`);
    try {
      await sleep(SETTLE_MS);
      const after = await client.keyStatus();
      report.push(`By the key's own count: ${dollars(after.usedUsd - before.usedUsd)} by this step, ${dollars(after.usedUsd)} in all, of ${dollars(totalUsd, 2)} for all tests${totalUsd > TOTAL_CAP_USD.usual ? `, raised because: ${reason.trim()}` : ""}.`);
    } catch (error) {
      report.push(`The key's own count couldn't be read afterwards: ${error instanceof CallFailed ? error.message : placeOf(error)}.`);
      isWhole = false;
    }
  }
  const files: Record<string, string> = { "summary.md": `${report.join("\n").trim()}\n`, ...(raw === null ? {} : { "results.json": `${JSON.stringify(raw, null, 1)}\n` }) };
  if (Object.values(files).some((text) => holdsKey(text, apiKey))) {
    say("Nothing was saved: the results held a key.");
    return false;
  }
  report.forEach(say);
  input.save(files);
  return isWhole;
}

async function main(): Promise<void> {
  const [step = "", cap = "", total = "", reason = "", confirmation = ""] = process.argv.slice(2);
  const apiKey = process.env.OPENROUTER_EVAL_KEY;
  // Nothing this process starts gets it.
  delete process.env.OPENROUTER_EVAL_KEY;
  if (!apiKey) throw new Stopped("OPENROUTER_EVAL_KEY isn't set");
  const isWhole = await runStep({
    step,
    capUsd: Number(cap),
    totalUsd: total ? Number(total) : undefined,
    reason,
    confirmation,
    attempt: process.env.GITHUB_RUN_ATTEMPT,
    apiKey,
    say: (line) => console.log(line),
    save: (files) => {
      const folder = path.resolve(__dirname, "../../eval-output/model-evals", step);
      mkdirSync(folder, { recursive: true });
      for (const [name, text] of Object.entries(files)) writeFileSync(path.join(folder, name), text);
    },
  });
  if (!isWhole) process.exitCode = 1;
}

if (path.basename(process.argv[1] ?? "") === "run.ts") {
  main().catch((error: unknown) => {
    console.error(error instanceof Stopped ? error.message : `a mistake in the script: ${placeOf(error)}`);
    process.exitCode = 1;
  });
}
