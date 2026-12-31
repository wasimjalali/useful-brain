/**
 * Every model the app runs, in one place: its id at OpenRouter, the name people see and the providers that may run it.
 * Changing one here is all it takes. A new embedding model also needs a Reindex, which the app asks for by itself.
 *
 * `providers` is the whole list a request may go to, tried in turn when one is down. None of them free is an error, never
 * another provider. Each keeps nothing of a request (OpenRouter's zero-retention list, 1 January 2027), and the answer
 * model's run it at fp8, so an answer doesn't depend on who served it.
 */
export const MODELS = {
  answer: {
    id: "deepseek/deepseek-v4.1-flash-1214",
    name: "DeepSeek V4.1 Flash",
    providers: ["deepinfra/fp8", "parasail/fp8", "coreweave/fp8", "cohere/fp8"],
  },
  embedding: {
    id: "baai/bge-m3",
    name: "BGE-M3",
    // One host, so every vector comes from the same setup.
    providers: ["deepinfra/fp32"],
    /** The numbers in a vector. The search index is made for this many. */
    dimensions: 1024,
    metric: "cosine",
    /**
     * Models stored documents may name whose vectors are the same as this one's, as measured. Their documents stay
     * searchable; any other model's need a Reindex first. Empty until an eval has compared them.
     */
    sameVectorsAs: [] as readonly string[],
  },
  rerank: {
    id: "cohere/rerank-5-fast",
    name: "Cohere Rerank 5 Fast",
    providers: ["cohere"],
    /** A passage scored below this is left out. Scores of two re-rankers can't be compared, so a new one needs its own floor. */
    floor: 0.035,
  },
  /** Reads pictures and scanned pages. */
  pictures: {
    id: "mistralai/mistral-small-3.2-24b-instruct",
    name: "Mistral Small 3.2",
    providers: ["deepinfra/fp8", "parasail/bf16"],
  },
} as const;

/** The providers a model may run on, or undefined for one that isn't ours: an eval's candidate. */
export function providersOf(model: string): readonly string[] | undefined {
  return Object.values(MODELS).find(({ id }) => id === model)?.providers;
}
