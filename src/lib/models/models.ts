/**
 * Every model the app runs, in one place: its id at OpenRouter, the name people see and the providers that may run it.
 * Changing one here is all it takes. A new embedding model also needs a Re-index that someone promotes
 * (docs/runbooks/operations.md). Chosen by evals/results/2027-01-01-openrouter-models.md.
 *
 * `providers` is the whole list a request may go to, first to last: the next one only when the one before is down. None of
 * them free is an error, never another provider. Each keeps nothing of a request (OpenRouter's zero-retention list, 1
 * January 2027). Only normal versions, never a fast tier or spot. A name alone also covers its provider's other versions: a
 * fast tier is left out of every request (`openrouter.ts`), and spot versions are in `SPOT`.
 */
export const MODELS = {
  answer: {
    id: "deepseek/deepseek-v4.1-flash-1214",
    name: "DeepSeek V4.1 Flash",
    // Equally right, so the fastest goes first. Friendli and Together don't say at which precision they run it.
    providers: ["friendli", "crusoe/fp8", "together/us"],
  },
  embedding: {
    id: "cohere/embed-5-fast",
    name: "Cohere Embed 5 Fast",
    providers: ["cohere"],
    /** The numbers in a vector. The search index is made for this many, and a longer vector is cut to it. */
    dimensions: 1024,
    metric: "cosine",
    /** What the model is told it reads. It places a question and the passage that answers it by different rules. */
    inputTypes: { documents: "search_document", query: "search_query" },
    /**
     * Models stored documents may name whose vectors are the same as this one's, as measured. Their documents stay
     * searchable; any other model's need a Re-index first.
     */
    sameVectorsAs: [] as readonly string[],
  },
  rerank: {
    id: "cohere/rerank-5-fast",
    name: "Cohere Rerank 5 Fast",
    providers: ["cohere"],
    /** A passage scored below this is left out. Scores of two re-rankers can't be compared, so a new one needs its own floor. */
    floor: 0.354,
    /**
     * The score a document needs for the host's first search not to count as thin (`agent/first-search.ts`). The floor
     * itself, until an eval finds this re-ranker a better one.
     */
    firstSearchMinScore: 0.354,
  },
  /** Reads pictures and scanned pages: the answer model again, on the two of its providers that were tested with pictures. */
  pictures: {
    id: "deepseek/deepseek-v4.1-flash-1214",
    name: "DeepSeek V4.1 Flash",
    providers: ["friendli", "crusoe/fp8"],
  },
} as const;

/**
 * Spot versions at OpenRouter of the providers above. It gives them no tier, so leaving out the tiers doesn't stop them.
 * Adding a provider: look for one in the model's list of endpoints.
 */
const SPOT = ["together/spot"];

/** Who may run a request and who goes first, in OpenRouter's words. */
export function routeTo(providers: readonly string[]): Record<string, unknown> {
  const spot = SPOT.filter((version) => providers.some((provider) => provider.split("/")[0] === version.split("/")[0]));
  return { only: providers, order: providers, ...(spot.length > 0 ? { ignore: spot } : {}) };
}

/** The route of a model, its first one in the list. Empty for one that isn't ours: an eval's candidate. */
export function routeOf(model: string): Record<string, unknown> {
  const route = Object.values(MODELS).find(({ id }) => id === model);
  return route ? routeTo(route.providers) : {};
}
