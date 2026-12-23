// Runs the two-stage conflict detector (src/lib/conflicts) over a document library and scores it.
// evals/conflicts/run.sh starts the model Worker and calls this:
//
//   evals/conflicts/run.sh --set tuning --out evals/results/<dir>/<run>
//   evals/conflicts/run.sh --set brightwell --out evals/results/<dir>/<run>
//
// --cap <usd> is the most every run sharing this checkout's spend ledger may cost together (default 1.50).
// --override <json> replaces fields of the frozen configuration, for tuning.
// --verify-labelled skips stage 1 and gives stage 2 every labelled pair, so it meets each near miss.
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";

import { findCandidatePairs, type CandidateScan, type NeighbourLookup } from "../../src/lib/conflicts/candidates";
import { checkPair, type PairCheck } from "../../src/lib/conflicts/check-pair";
import { mapConcurrent } from "../../src/lib/conflicts/concurrency";
import { CONFLICT_DETECTOR, type ConflictDetectorConfig } from "../../src/lib/conflicts/config";
import { dedupePairs, quoteSpan } from "../../src/lib/conflicts/quotes";
import type { CandidatePair, ConflictPassage, ConflictSide } from "../../src/lib/conflicts/types";
import { createWorkersAiConflictModel } from "../../src/lib/conflicts/workers-ai";
import { EMBEDDING_MODEL } from "../../src/lib/embeddings/instructions";
import { embedWithWorkersAi, type WorkersAiRunner } from "../../src/lib/embeddings/workers-ai-embed";
import { chunkDocument, CHUNKING_VERSION } from "../../src/lib/ingest/chunker";
import { CHAT_MODEL_ID } from "../../src/lib/models/selection";
import { callUsage, PRICES, type CallUsage } from "./meter";
import { matchingPairs, scoreFlags, type Flag, type FlagSide } from "./score";
import { loadSet, SETS, type LabelledPair, type LabelledSide, type SetName } from "./sets";

const STATE = path.join(process.cwd(), "eval-output", "conflicts");
const EMBED_BATCH = 20;
const ATTEMPTS = 4;
/** Workers AI's limit is per minute and shared by the whole account, so a refused call waits for a later minute. */
const RATE_LIMIT_ATTEMPTS = 20;
const RATE_LIMIT_WAIT_MS = 15_000;

function option(name: string): string | undefined {
  const index = process.argv.indexOf(name);
  if (index < 0) {
    return undefined;
  }
  const value = process.argv[index + 1];
  if (!value || value.startsWith("--")) {
    throw new Error(`${name} needs a value`);
  }
  return value;
}

function required(name: string): string {
  const value = option(name);
  if (!value) {
    throw new Error(`${name} is required`);
  }
  return value;
}

type LoggedCall = { stage: string; cached: boolean; usage: CallUsage };

/**
 * Sends model calls to the eval Worker, answers a repeated call from disk and stops at the cap. The ledger adds up
 * every run on this checkout, so tuning can't spend past the cap one run at a time.
 */
class MeteredRunner implements WorkersAiRunner {
  stage = "";
  readonly transcript: Array<{ stage: string; user: string; reply: unknown }> = [];
  /** The system prompt each stage ran with. */
  readonly prompts: Record<string, string> = {};
  private readonly calls: LoggedCall[] = [];
  private readonly ledger = path.join(STATE, "spend.json");
  private readonly cache = path.join(STATE, "cache");
  private spent: number;
  private rateLimited = 0;

  constructor(
    private readonly url: string,
    private readonly cap: number,
  ) {
    mkdirSync(this.cache, { recursive: true });
    this.spent = existsSync(this.ledger) ? (JSON.parse(readFileSync(this.ledger, "utf8")) as { usd: number }).usd : 0;
  }

  get totalSpent(): number {
    return this.spent;
  }

  async run(model: string, input: Record<string, unknown>): Promise<unknown> {
    const stage = this.stage;
    const request = JSON.stringify({ model, input });
    const file = path.join(this.cache, `${createHash("sha256").update(request).digest("hex")}.json`);
    const cached = existsSync(file);
    const response: unknown = cached ? JSON.parse(readFileSync(file, "utf8")) : await this.send(request);
    const usage = callUsage(model, input, response);
    this.calls.push({ stage, cached, usage });
    if (!cached) {
      writeFileSync(file, JSON.stringify(response));
      this.spent += usage.usd;
      writeFileSync(this.ledger, `${JSON.stringify({ usd: this.spent })}\n`);
    }
    if (model === CHAT_MODEL_ID) {
      const messages = input.messages as Array<{ content: string }>;
      const choice = (response as { choices?: Array<{ message?: { content?: unknown } }> }).choices?.[0];
      this.prompts[stage] = messages[0].content;
      this.transcript.push({ stage, user: messages[1].content, reply: choice?.message?.content ?? response });
    }
    return response;
  }

  private async send(body: string): Promise<unknown> {
    for (let attempt = 1; ; attempt += 1) {
      if (this.spent >= this.cap) {
        throw new Error(`stopped: $${this.spent.toFixed(4)} spent, the cap is $${this.cap.toFixed(2)}`);
      }
      const response = await fetch(`${this.url}/run`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body,
        signal: AbortSignal.timeout(120_000),
      });
      if (response.ok) {
        return response.json();
      }
      const detail = (await response.text()).slice(0, 300);
      const rateLimited = /rate limit/iu.test(detail);
      if (response.status < 500 || attempt >= (rateLimited ? RATE_LIMIT_ATTEMPTS : ATTEMPTS)) {
        throw new Error(`HTTP ${response.status}: ${detail}`);
      }
      if (rateLimited) {
        this.rateLimited += 1;
      } else {
        console.warn(`attempt ${attempt} failed (HTTP ${response.status}: ${detail}), trying again`);
      }
      await new Promise((resolve) => setTimeout(resolve, rateLimited ? RATE_LIMIT_WAIT_MS : 2_000 * attempt));
    }
  }

  summary() {
    const sum = (calls: LoggedCall[]) => ({
      calls: calls.length,
      fromCache: calls.filter((call) => call.cached).length,
      inputTokens: calls.reduce((total, call) => total + call.usage.inputTokens, 0),
      cachedTokens: calls.reduce((total, call) => total + call.usage.cachedTokens, 0),
      outputTokens: calls.reduce((total, call) => total + call.usage.outputTokens, 0),
      // Calls answered from disk count at what they first cost: this is what a real scan pays.
      usd: calls.reduce((total, call) => total + call.usage.usd, 0),
    });
    const stages = [...new Set(this.calls.map((call) => call.stage))];
    return {
      byStage: Object.fromEntries(
        stages.map((stage) => [stage, sum(this.calls.filter((call) => call.stage === stage))]),
      ),
      total: sum(this.calls),
      spentThisRun: sum(this.calls.filter((call) => !call.cached)).usd,
      ledgerTotal: this.spent,
      rateLimitedAttempts: this.rateLimited,
    };
  }
}

function flagSide(side: ConflictSide): FlagSide {
  const { charStart, content, documentId } = side.passage;
  return { documentId, chunk: [charStart, charStart + content.length], quote: quoteSpan(side) };
}

function flagOf(pair: { a: ConflictSide; b: ConflictSide }): Flag {
  return { a: flagSide(pair.a), b: flagSide(pair.b) };
}

function shown(side: ConflictSide) {
  return { documentId: side.passage.documentId, chunkId: side.passage.chunkId, quote: side.quote };
}

function countBy(values: string[]): Record<string, number> {
  const counts: Record<string, number> = {};
  for (const value of values) {
    counts[value] = (counts[value] ?? 0) + 1;
  }
  return counts;
}

/** Embeds every passage as ingestion does and looks neighbours up by cosine, standing in for Vectorize. */
async function embeddedLookup(ai: MeteredRunner, passages: ConflictPassage[]): Promise<NeighbourLookup> {
  ai.stage = "embed";
  const vectors = new Map<string, number[]>();
  for (let index = 0; index < passages.length; index += EMBED_BATCH) {
    const slice = passages.slice(index, index + EMBED_BATCH);
    const embedded = await embedWithWorkersAi(ai, EMBEDDING_MODEL, {
      kind: "documents",
      texts: slice.map((passage) => passage.content),
    });
    embedded.forEach((vector, offset) => {
      const norm = Math.hypot(...vector);
      vectors.set(
        slice[offset].chunkId,
        vector.map((value) => value / norm),
      );
    });
  }
  return async (passage, limit) => {
    const own = vectors.get(passage.chunkId)!;
    return passages
      .filter((other) => other.documentId !== passage.documentId)
      .map((other) => {
        const vector = vectors.get(other.chunkId)!;
        return { passage: other, score: own.reduce((sum, value, index) => sum + value * vector[index], 0) };
      })
      .sort((left, right) => right.score - left.score)
      .slice(0, limit);
  };
}

/** Every labelled pair as a stage 2 candidate, as if stage 1 had found it with the labelled quotes. */
function labelledScan(pairs: LabelledPair[], passages: ConflictPassage[]): CandidateScan {
  const side = (label: LabelledSide): ConflictSide => {
    const passage = passages.find(
      ({ documentId, content }) => documentId === label.document_id && content.includes(label.quote),
    );
    if (!passage) {
      throw new Error(`no chunk of ${label.document_id} holds the whole labelled quote`);
    }
    return { passage, quote: label.quote };
  };
  const candidates = pairs.map((pair): CandidatePair => ({ a: side(pair.a), b: side(pair.b), score: 1 }));
  return { candidates, unchecked: [], screened: [], overLimit: 0, misquoted: 0 };
}

async function main() {
  const setName = required("--set") as SetName;
  if (!SETS.includes(setName)) {
    throw new Error(`--set is one of ${SETS.join(", ")}`);
  }
  const outDir = required("--out");
  const override = option("--override");
  const config: ConflictDetectorConfig = {
    ...CONFLICT_DETECTOR,
    ...(JSON.parse(override ?? "{}") as Partial<ConflictDetectorConfig>),
  };
  const { documents, pairs } = loadSet(setName);
  const byId = new Map(documents.map((document) => [document.documentId, document]));
  const ai = new MeteredRunner(required("--url"), Number(option("--cap") ?? "1.5"));

  const passages: ConflictPassage[] = documents.flatMap((document) =>
    chunkDocument({ documentId: document.documentId, content: document.body }).map((chunk) => ({
      chunkId: chunk.chunkId,
      documentId: document.documentId,
      documentTitle: document.title,
      sectionHeading: chunk.sectionHeading,
      content: chunk.content,
      charStart: chunk.charStart,
    })),
  );
  const model = createWorkersAiConflictModel(ai);
  const verifyLabelled = process.argv.includes("--verify-labelled");
  let scan: CandidateScan;
  if (verifyLabelled) {
    if (!pairs) {
      throw new Error(`${setName} has no labelled pairs`);
    }
    scan = labelledScan(pairs, passages);
  } else {
    const neighbours = await embeddedLookup(ai, passages);
    ai.stage = "screen";
    scan = await findCandidatePairs({ passages, neighbours, model, config });
  }
  console.log(
    `${documents.length} documents, ${passages.length} chunks, ${scan.screened.length} pairs screened, ` +
      `${scan.candidates.length} candidates, $${ai.totalSpent.toFixed(4)} spent so far`,
  );

  ai.stage = "verify";
  const checks: PairCheck[] = await mapConcurrent(scan.candidates, config.concurrency, (pair) =>
    checkPair({
      pair,
      documents: { a: byId.get(pair.a.passage.documentId)!, b: byId.get(pair.b.passage.documentId)! },
      model,
      config,
    }),
  );
  const conflicts = dedupePairs(checks.filter((check) => check.status === "conflict"));

  const labels = (pair: { a: ConflictSide; b: ConflictSide }) =>
    pairs && matchingPairs(flagOf(pair), pairs, documents).map(({ id, label, kind }) => `${id} ${label} ${kind}`);
  const labelledFound = (found: Array<{ a: ConflictSide; b: ConflictSide }>) =>
    pairs && scoreFlags(found.map(flagOf), pairs, documents).found;
  const whole = (passage: ConflictPassage): ConflictSide => ({ passage, quote: passage.content });
  const usage = ai.summary();
  const result = {
    set: setName,
    ranAt: new Date().toISOString(),
    config,
    overridden: override !== undefined,
    verifyLabelled,
    models: { chat: CHAT_MODEL_ID, embedding: EMBEDDING_MODEL, chunking: CHUNKING_VERSION },
    prompts: ai.prompts,
    prices: PRICES,
    usage,
    counts: {
      documents: documents.length,
      chunks: passages.length,
      screened: scan.screened.length,
      overLimit: scan.overLimit,
      uncheckedAtScreen: scan.unchecked.length,
      misquotedAtScreen: scan.misquoted,
      candidates: scan.candidates.length,
      outcomes: countBy(checks.map((check) => (check.status === "clear" ? `clear: ${check.reason}` : check.status))),
    },
    // The labelled conflicts still there after each step.
    funnel: {
      retrieved: labelledFound(scan.screened.map(({ a, b }) => ({ a: whole(a), b: whole(b) }))),
      screenedIn: labelledFound(scan.candidates),
      confirmed: labelledFound(conflicts),
    },
    score: pairs && scoreFlags(conflicts.map(flagOf), pairs, documents),
    flags: conflicts.map((conflict) => ({
      labels: labels(conflict),
      difference: conflict.difference,
      situation: conflict.situation,
      a: shown(conflict.a),
      b: shown(conflict.b),
    })),
    candidates: scan.candidates.map((pair, index) => ({
      labels: labels(pair),
      score: Number(pair.score.toFixed(4)),
      check: checks[index].status === "clear" ? checks[index] : { status: checks[index].status },
      a: shown(pair.a),
      b: shown(pair.b),
    })),
  };
  mkdirSync(outDir, { recursive: true });
  writeFileSync(path.join(outDir, "result.json"), `${JSON.stringify(result, null, 2)}\n`);
  writeFileSync(path.join(outDir, "transcript.json"), `${JSON.stringify(ai.transcript, null, 1)}\n`);
  console.log(JSON.stringify({ counts: result.counts, funnel: result.funnel, score: result.score, usage }, null, 2));
}

main().catch((error: unknown) => {
  console.error(error);
  process.exit(1);
});
