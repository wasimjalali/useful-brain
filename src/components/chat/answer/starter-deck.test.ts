import { describe, expect, it } from "vitest";

import type { SuggestionView } from "@/lib/contracts/chat-view";
import { seededRandom } from "@/test/seeded-random";

import { deal, FRESH_DECK, STARTERS_SHOWN, type StarterDeck } from "./starter-deck";

const DEPARTMENTS = ["HR", "Finance", "Legal", "Sales", "Support"];
const names = (items: readonly SuggestionView[]) => items.map((item) => item.question);

/** Runs `check` on 300 random pools of 1 to 30 questions; the seed is in the failure's message. */
function forPools(check: (pool: SuggestionView[], random: () => number, at: string) => void) {
  for (let seed = 1; seed <= 300; seed += 1) {
    const rnd = seededRandom(seed);
    const pool = Array.from({ length: rnd.int(1, 30) }, (_, i) => ({ question: `q${i}`, department: rnd.pick(DEPARTMENTS) }));
    check(pool, () => rnd.int(0, 999_999) / 1_000_000, `seed ${seed}`);
  }
}

describe("starter questions deck", () => {
  it("goes through the whole pool before any question comes back", () => {
    forPools((pool, random, at) => {
      let deck: StarterDeck = FRESH_DECK;
      const shown: string[] = [];
      while (shown.length + STARTERS_SHOWN <= pool.length) {
        const { dealt, seen } = deal(pool, deck, [], random);
        shown.push(...names(dealt));
        deck = { seen, showing: dealt };
      }
      expect(new Set(shown).size, at).toBe(shown.length);
    });
  });

  it("always fills the set without a duplicate, and swaps every question the pool allows", () => {
    forPools((pool, random, at) => {
      let deck: StarterDeck = FRESH_DECK;
      for (let set = 0; set < 10; set += 1) {
        const { dealt, seen } = deal(pool, deck, [], random);
        expect(new Set(names(dealt)).size, at).toBe(Math.min(STARTERS_SHOWN, pool.length));
        const before = names(deck.showing);
        const repeats = names(dealt).filter((name) => before.includes(name));
        expect(repeats.length, at).toBe(Math.max(0, dealt.length + before.length - pool.length));
        deck = { seen, showing: dealt };
      }
    });
  });

  it("opens on as many departments as the pool has, up to four", () => {
    forPools((pool, random, at) => {
      const { dealt } = deal(pool, FRESH_DECK, [], random);
      const available = new Set(pool.map((item) => item.department)).size;
      expect(new Set(dealt.map((item) => item.department)).size, at).toBe(Math.min(STARTERS_SHOWN, available));
    });
  });

  it("turns one question over to one that isn't on screen", () => {
    forPools((pool, random, at) => {
      if (pool.length <= STARTERS_SHOWN) return;
      const first = deal(pool, FRESH_DECK, [], random);
      const { dealt } = deal(pool, { seen: first.seen, showing: first.dealt }, first.dealt.slice(1), random);
      expect(dealt, at).toHaveLength(1);
      expect(names(first.dealt), at).not.toContain(dealt[0].question);
    });
  });
});
