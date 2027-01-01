/**
 * Who is compared, on which endpoints, at what price, and the bars. Written on 1 January 2027, before any paid call; the
 * reasons are in README.md. Every endpoint is on OpenRouter's no-retention list with `safety_retention: false`, which
 * run.ts checks again before it pays for anything.
 */

export type Candidate = {
  id: string;
  /** The only endpoints a call may go to, by the tag in OpenRouter's lists. */
  endpoints: string[];
  /** Dollars per million tokens, the dearest of its endpoints. */
  price: { input: number; output: number };
};

export const RERANKERS: Candidate[] = [
  { id: "cohere/rerank-5-fast", endpoints: ["cohere"], price: { input: 0.02, output: 0 } },
  { id: "cohere/rerank-5-pro", endpoints: ["cohere"], price: { input: 0.05, output: 0 } },
  { id: "nvidia/nemotron-3.5-rerank-8b", endpoints: ["deepinfra/fp16"], price: { input: 0.05, output: 0 } },
  {
    id: "qwen/qwen3-reranker-8b",
    endpoints: ["fireworks", "primeintellect/bf16"],
    price: { input: 0.2, output: 0 },
  },
];

export type Embedder = Candidate & {
  /** Told apart in the report when one model is measured on two endpoints. */
  name: string;
  /** What the model wants around a question, or the input type it takes. Passages go in as they are. */
  question?: (text: string) => string;
  inputTypes?: { question: string; passage: string };
};
const QWEN_TASK = "Given a question from an employee, retrieve passages of company documents that answer it";
/** The index holds 1,024 numbers a vector. A longer vector is cut to that and scaled again, which both of these are trained for. */
export const DIMENSIONS = 1024;
export const EMBEDDERS: Embedder[] = [
  { name: "baai/bge-m3 on DeepInfra", id: "baai/bge-m3", endpoints: ["deepinfra/fp32"], price: { input: 0.01, output: 0 } },
  { name: "baai/bge-m3 on Parasail", id: "baai/bge-m3", endpoints: ["parasail"], price: { input: 0.01, output: 0 } },
  {
    name: "qwen/qwen3-embedding-8b",
    id: "qwen/qwen3-embedding-8b",
    endpoints: ["deepinfra/us", "primeintellect/bf16"],
    price: { input: 0.01, output: 0 },
    question: (text) => `Instruct: ${QWEN_TASK}\nQuery:${text}`,
  },
  {
    name: "cohere/embed-5-fast",
    id: "cohere/embed-5-fast",
    endpoints: ["cohere"],
    price: { input: 0.08, output: 0 },
    inputTypes: { question: "search_query", passage: "search_document" },
  },
];
/** For the step `conflicts`: the model the floor was set for, then the one search moves to. */
export const CONFLICT_EMBEDDERS = ["baai/bge-m3 on DeepInfra", "cohere/embed-5-fast"].map((name) => EMBEDDERS.find((model) => model.name === name)!);

export type Reader = Candidate & { role: "today" | "candidate"; settings: Record<string, unknown> };
const STEADY = { temperature: 0 };
const NO_THINKING = { reasoning: { effort: "none" } };
export const READERS: Reader[] = [
  // The model the app runs today, on Cloudflare's own endpoint, paid with OpenRouter credits: no Workers AI call.
  { role: "today", id: "mistralai/mistral-small-3.1-24b-instruct", endpoints: ["cloudflare"], price: { input: 0.351, output: 0.555 }, settings: STEADY },
  // The answer model the app runs anyway: at equal quality it wins, as one model fewer to run and explain.
  {
    role: "candidate",
    id: "deepseek/deepseek-v4.1-flash-1214",
    endpoints: ["friendli", "crusoe/fp8"],
    price: { input: 0.29, output: 1.2 },
    settings: { ...STEADY, ...NO_THINKING },
  },
  // It always thinks, at least a little, and takes no temperature.
  { role: "candidate", id: "mistralai/mistral-5-flash", endpoints: ["mistral/zdr"], price: { input: 0.21, output: 0.6 }, settings: { reasoning: { effort: "low" } } },
  {
    role: "candidate",
    id: "qwen/qwen4-35b-a3b",
    endpoints: ["primeintellect/fp8", "wafer/fp8"],
    price: { input: 0.06, output: 0.36 },
    settings: { ...STEADY, ...NO_THINKING },
  },
  // It takes no temperature.
  { role: "candidate", id: "anthropic/claude-haiku-5.5", endpoints: ["amazon-bedrock", "google-vertex/global"], price: { input: 0.1, output: 0.5 }, settings: NO_THINKING },
  {
    role: "candidate",
    id: "nvidia/nemotron-3.5-super-vl",
    endpoints: ["together", "crusoe/bf16"],
    price: { input: 0.15, output: 0.5 },
    settings: { ...STEADY, ...NO_THINKING },
  },
];
/**
 * A reference only, on made-up pictures: OpenRouter runs Mistral OCR as a plugin, and its docs say no-retention doesn't
 * cover plugins. It can't win. The plugin needs a chat model to hand its text to, so a cheap one here gets it.
 */
export const OCR: { name: string; pricePerPage: number; carrier: Candidate } = {
  name: "Mistral OCR (reference)",
  pricePerPage: 0.002,
  carrier: { id: "mistralai/mistral-small-3.2-24b-instruct", endpoints: ["deepinfra/fp8"], price: { input: 0.075, output: 0.2 } },
};

export const ANSWER_MODEL = "deepseek/deepseek-v4.1-flash-1214";
/**
 * One endpoint each, so each is measured by itself. The three fastest normal versions by OpenRouter's own numbers that fit
 * the rules (README.md). Friendli and Crusoe had a promotion on 1 January; these are the prices without it.
 */
export const ANSWER_PROVIDERS: Candidate[] = [
  { id: ANSWER_MODEL, endpoints: ["friendli"], price: { input: 0.25, output: 1 } },
  { id: ANSWER_MODEL, endpoints: ["crusoe/fp8"], price: { input: 0.29, output: 1.2 } },
  { id: ANSWER_MODEL, endpoints: ["together/us"], price: { input: 0.3, output: 1.2 } },
];
/** Runs only if one of the three fails on quality or errors. */
export const ANSWER_RESERVE: Candidate[] = [{ id: ANSWER_MODEL, endpoints: ["particle-ai/us"], price: { input: 0.12, output: 0.3 } }];

/**
 * All tests together, counted from what the key has spent in its life. Staging runs on the same key, so what staging spends
 * counts too: the tests can only stop earlier for it, never later. The key's own limit ($50 a week) is no help here.
 * A run may be given up to `most` instead, with a written reason.
 */
export const TOTAL_CAP_USD = { usual: 5, most: 10 };

export const BARS = {
  rerank: {
    /** Right passage first: at most this many fewer than today. In the top 8, and right at its own floor: not fewer. */
    fewerFirst: 1,
    /** Of the 4 German questions something answers, how many have the right passage in the top 8. */
    germanTop8: 4,
    p95Ms: 1_500,
    usdPerSearch: 0.001,
  },
  embeddings: {
    /** Our stored vectors and OpenRouter's for the same 50 texts: the lowest cosine that still counts as the same model. */
    sameModelCosine: 0.999,
    /** Another model replaces bge-m3 only with this many more right passages in the top 8, and not fewer in either language. */
    moreTop8: 3,
    p95Ms: 1_000,
  },
  /** Written before the step's first run. No known pair may be lost that bge-m3 keeps at today's floor. */
  conflicts: {
    todaysFloor: 0.5,
    /** At most the same number of pairs to read plus a quarter, in each set. */
    morePairs: 1.25,
  },
  pictures: {
    /** Brightwell's closure table, every cell, both times: what today's model did when it was chosen (decision 0009). */
    exactTable: "closure-calendar",
    /** A figure that isn't on the page. None on Brightwell's own pictures; not more than today's model on the harder ones. */
    inventedFiguresOnBrightwell: 0,
    p95Ms: 30_000,
    usdPerPage: 0.003,
  },
  answers: {
    /** Calls that failed twice, tool calls or JSON that don't parse, streams without an end. */
    broken: 0,
    /** Of 24 answers, at most this many fewer right than the better of today's two stored runs. All 6 refusals refused. */
    fewerRight: 1,
    /**
     * The whole answer at p50, on the 11 questions that today's stored runs answered without a cache. Their p50 was
     * 1.28 s, and this is one and a half times that. New providers start without a cache too.
     */
    uncachedP50Ms: 1_900,
    /** What a reply cost against the normal version's listed price. Outside this, another version may have served it. */
    priceIsNormal: [0.95, 1.05],
    /** One provider alone leaves nothing to fall back to. */
    providersNeeded: 2,
  },
} as const;
