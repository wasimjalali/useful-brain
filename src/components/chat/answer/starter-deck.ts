import type { SuggestionView } from "@/lib/contracts/chat-view";

/** How many starter questions a new chat shows. */
export const STARTERS_SHOWN = 4;

/** What has been dealt from the pool, by question text. */
export type StarterDeck = { seen: ReadonlySet<string>; showing: readonly SuggestionView[] };

export const FRESH_DECK: StarterDeck = { seen: new Set(), showing: [] };

function shuffled<T>(items: readonly T[], random: () => number): T[] {
  const out = [...items];
  for (let i = out.length - 1; i > 0; i -= 1) {
    const j = Math.floor(random() * (i + 1));
    [out[i], out[j]] = [out[j], out[i]];
  }
  return out;
}

/**
 * Deals the next questions around the ones in `keep`: unseen ones first, then
 * ones from earlier sets, then (a pool too small for anything else) ones on
 * screen now; within each, a department not in the set yet wins. No question
 * comes back until the whole pool has had its turn, and then a new round starts.
 */
export function deal(
  pool: readonly SuggestionView[],
  deck: StarterDeck,
  keep: readonly SuggestionView[] = [],
  random: () => number = Math.random,
): { dealt: SuggestionView[]; seen: ReadonlySet<string> } {
  const kept = new Set(keep.map((item) => item.question));
  const showing = new Set(deck.showing.map((item) => item.question));
  const age = (item: SuggestionView) => (showing.has(item.question) ? 2 : deck.seen.has(item.question) ? 1 : 0);
  const departments = new Set(keep.map((item) => item.department));
  let left = shuffled(pool.filter((item) => !kept.has(item.question)), random);

  const dealt: SuggestionView[] = [];
  while (dealt.length + keep.length < STARTERS_SHOWN && left.length > 0) {
    const cost = (item: SuggestionView) => age(item) * 2 + (departments.has(item.department) ? 1 : 0);
    const next = left.reduce((best, item) => (cost(item) < cost(best) ? item : best));
    dealt.push(next);
    departments.add(next.department);
    left = left.filter((item) => item !== next);
  }

  const questions = dealt.map((item) => item.question);
  const newRound = dealt.some((item) => age(item) > 0);
  return { dealt, seen: new Set(newRound ? [...kept, ...questions] : [...deck.seen, ...questions]) };
}
