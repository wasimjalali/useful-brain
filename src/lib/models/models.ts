/** How one provider is picked from a model's list. The others stay the fallback. */
export type ProviderPick =
  /** The one that writes fastest, or starts soonest, as OpenRouter measures them now. */
  | "throughput"
  | "latency"
  /** The list's own order, the first that answers. */
  | "listed";

/**
 * Every model the app runs, in one place: its id at OpenRouter, the name people see and the providers that may run it.
 * Changing one here is all it takes. A new embedding model also needs a Re-index that someone promotes (docs/updating.md).
 *
 * `providers` is the whole list a request may go to, tried in turn when one is down. None of them free is an error, never
 * another provider. Each keeps nothing of a request (OpenRouter's zero-retention list, 1 January 2027). Only normal
 * versions, never a fast tier or spot. A name alone also covers its provider's other versions: a fast tier is left out of
 * every request (`openrouter.ts`), and spot versions are in `SPOT`.
 * `pick` left out is OpenRouter's own mix, which favours price.
 */
export const MODELS = {
  answer: {
    id: "deepseek/deepseek-v4.1-flash-1214",
    name: "DeepSeek V4.1 Flash",
    // The fastest normal versions on 1 January 2027. Friendli and Together don't say at which precision they run it.
    providers: ["friendli", "crusoe/fp8", "together/us"],
    pick: "throughput",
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
    /**
     * The score a document needs for the host's first search not to count as thin (`agent/first-search.ts`). Its own
     * number, as a lower floor lets in weak passages that don't make a thin search full.
     */
    firstSearchMinScore: 0.05,
  },
  /** Reads pictures and scanned pages. */
  pictures: {
    id: "mistralai/mistral-small-3.2-24b-instruct",
    name: "Mistral Small 3.2",
    providers: ["deepinfra/fp8", "parasail/bf16"],
  },
} as const;

/**
 * Spot versions at OpenRouter of the providers above. It gives them no tier, so leaving out the tiers doesn't stop them.
 * Adding a provider: look for one in the model's list of endpoints.
 */
const SPOT = ["together/spot"];

type Route = { id: string; providers: readonly string[]; pick?: ProviderPick };

/** Who may run a model and who goes first, in OpenRouter's words. Empty for one that isn't ours: an eval's candidate. */
export function routeOf(model: string): Record<string, unknown> {
  const route = (Object.values(MODELS) as Route[]).find(({ id }) => id === model);
  if (!route) return {};
  const { providers, pick } = route;
  const spot = SPOT.filter((version) => providers.some((provider) => provider.split("/")[0] === version.split("/")[0]));
  return {
    only: providers,
    ...(spot.length > 0 ? { ignore: spot } : {}),
    ...(pick === "listed" ? { order: providers } : pick ? { sort: pick } : {}),
  };
}
