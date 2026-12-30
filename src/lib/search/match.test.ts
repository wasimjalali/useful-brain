import { describe, expect, it } from "vitest";

import { seededRandom } from "../../test/seeded-random";
import {
  findMatches,
  ftsAnyPrefixQuery,
  MAX_SEARCH_TERMS,
  SNIPPET_LENGTH,
  searchTerms,
  plainText,
  snippetAround,
  withoutMarks,
} from "./match";

describe("searchTerms", () => {
  it("lowercases, dedupes, keeps word characters only and drops stopwords unless they are all there is", () => {
    expect(searchTerms('Leave "policy" OR leave-policy* NEAR(')).toEqual(["leave", "policy", "near"]);
    expect(searchTerms("what is the")).toEqual(["what", "is", "the"]);
    expect(searchTerms("the parental leave")).toEqual(["parental", "leave"]);
    expect(searchTerms("%% ** ()")).toEqual([]);
    expect(searchTerms("Café ÜBER 東京")).toEqual(["café", "über", "東京"]);
  });

  it("keeps at most the first eight words", () => {
    expect(searchTerms("a1 b2 c3 d4 e5 f6 g7 h8 i9 j10")).toHaveLength(MAX_SEARCH_TERMS);
  });

  it("never lets FTS5 syntax through, for any input", () => {
    const random = seededRandom(7);
    const alphabet = ['"', "*", "(", ")", ":", "-", "^", "+", " ", "a", "Z", "9", "_", "é", "OR", "NEAR", "\\", "%"];
    for (let run = 0; run < 500; run += 1) {
      const raw = Array.from({ length: random.int(0, 20) }, () => random.pick(alphabet)).join("");
      const terms = searchTerms(raw);
      for (const term of terms) expect(term, raw).toMatch(/^[\p{L}\p{N}_]+$/u);
      const query = ftsAnyPrefixQuery(terms);
      if (query === null) {
        expect(terms).toEqual([]);
      } else {
        // Each term is one quoted prefix phrase joined by OR, so nothing in the input is an operator.
        expect(query.split(" OR ").every((part) => /^"[\p{L}\p{N}_]+"\*$/u.test(part)), raw).toBe(true);
      }
    }
  });
});

describe("searchTerms on everyday words", () => {
  it("drops them from a question, so they don't decide the ranking", () => {
    expect(searchTerms("How many days can I work from home each week, and who has to approve it?")).toEqual([
      "days", "work", "home", "week", "approve",
    ]);
  });

  it("drops a contraction's ending, which would match nearly every document as a prefix", () => {
    expect(searchTerms("what's the hotel limit")).toEqual(["hotel", "limit"]);
    expect(searchTerms("I\u2019ve lost my laptop and can't find it")).toEqual(["lost", "laptop", "find"]);
  });

  it("keeps them when they are all there is", () => {
    expect(searchTerms("How many can each have")).toEqual(["how", "many", "can", "each", "have"]);
  });
});

describe("withoutMarks", () => {
  it("drops citation numbers but keeps a bracket number that is part of a word, as in code", () => {
    expect(withoutMarks("Paid [10]. Twice.[1][2] Read items[0] first.", { citations: true })).toBe(
      "Paid. Twice. Read items[0] first.",
    );
  });

  it("keeps a document's brackets, which are never citation numbers", () => {
    expect(withoutMarks("**Rooms:** [101]", { citations: false })).toBe("Rooms: [101]");
  });

  it("leaves what a code span or fence holds as written, without the backticks", () => {
    expect(withoutMarks("Use `const a = [1, 2];` or `2**10` [3].", { citations: true })).toBe(
      "Use const a = [1, 2]; or 2**10.",
    );
    expect(withoutMarks("Run:\n```sh\n# all [1]\n- x ** 2\n```\n- One", { citations: true })).toBe(
      "Run:\n# all [1]\n- x ** 2\nOne",
    );
  });
});

describe("list items in a snippet", () => {
  const snippet = (text: string, terms: string[] = [], length?: number) =>
    snippetAround(withoutMarks(text, { citations: true }), terms, "prefix", length).text;

  it("keeps them apart, bulleted or numbered, with nothing before the first or after a paragraph", () => {
    expect(snippet("Three parts:\n\n- One\n- Two\n  wrapped\n\n* Three\n\nThen:\n1. Four\n2) Five\nDone.")).toBe(
      "Three parts: One · Two wrapped · Three Then: Four · Five Done.",
    );
  });

  it("never doubles a separator, even past an item that was only a citation number", () => {
    expect(snippet("- One\n- [2]\n- Three")).toBe("One · Three");
  });

  it("never starts or ends a cut snippet with one", () => {
    const list = "- alpha\n- bravo\n- charlie";
    expect(snippet(list, [], "alpha ·".length + 1)).toBe("alpha…");
    expect(snippet(`- ${"x".repeat(38)}\n- zulu`, ["zulu"])).not.toMatch(/^…?\s*·/);
  });
});

describe("findMatches", () => {
  it("matches a word prefix in prefix mode and anywhere in substring mode, case-insensitively", () => {
    expect(findMatches("Leave policy, parental LEAVE", ["leave"], "prefix")).toEqual([[0, 5], [23, 28]]);
    expect(findMatches("roadmap Map", ["map"], "prefix")).toEqual([[8, 11]]);
    expect(findMatches("roadmap Map", ["map"], "substring")).toEqual([[4, 7], [8, 11]]);
  });

  it("marks in stem mode the whole word an index stem matched, and only the typed start of the others", () => {
    const marks = (text: string, term: string) => findMatches(text, [term], "stem").map(([s, e]) => text.slice(s, e));
    expect(marks("Running a run, she ran. Runners rest.", "runs")).toEqual(["Running", "run", "Runners"]);
    expect(marks("Policies and a policy", "policies")).toEqual(["Policies", "policy"]);
    expect(marks("Parental leave", "paren")).toEqual(["Paren"]);
    expect(findMatches("Running", ["runs"], "prefix")).toEqual([]);
  });

  it("merges overlapping ranges", () => {
    expect(findMatches("parental", ["par", "parent"], "prefix")).toEqual([[0, 6]]);
  });

  it("returns sorted, disjoint ranges that each cover a term, for random text", () => {
    const random = seededRandom(3);
    const words = ["leave", "Leave", "policy", "pol", "x", "parental", "İstanbul", "straße", "a_b"];
    for (let run = 0; run < 300; run += 1) {
      const text = Array.from({ length: random.int(0, 12) }, () => random.pick(words)).join(random.pick([" ", ", ", "-"]));
      const terms = searchTerms(Array.from({ length: random.int(1, 3) }, () => random.pick(words)).join(" "));
      for (const mode of ["prefix", "substring"] as const) {
        const ranges = findMatches(text, terms, mode);
        ranges.forEach(([start, end], index) => {
          expect(start).toBeLessThan(end);
          expect(end).toBeLessThanOrEqual(text.length);
          if (index > 0) expect(start).toBeGreaterThan(ranges[index - 1][1]);
          const piece = text.slice(start, end).toLowerCase();
          expect(terms.some((term) => piece.includes(term)), `${text} / ${terms} / ${piece}`).toBe(true);
        });
      }
    }
  });
});

describe("snippetAround", () => {
  const long = `${"Opening words come first. ".repeat(10)}The refund window is thirty days. ${"Closing words follow. ".repeat(10)}`;

  it("centres on the first match, cuts at word edges and marks the words", () => {
    const snippet = snippetAround(long, ["refund"], "prefix");
    expect(snippet.text.startsWith("…")).toBe(true);
    expect(snippet.text.endsWith("…")).toBe(true);
    expect(snippet.text).toContain("The refund window is thirty days.");
    expect(snippet.matches.map(([s, e]) => snippet.text.slice(s, e))).toEqual(["refund"]);
    expect(snippet.text.length).toBeLessThanOrEqual(SNIPPET_LENGTH + 2);
  });

  it("starts at the beginning without an ellipsis when the match is early or missing", () => {
    expect(snippetAround("Use a password manager.", ["manager"], "prefix")).toEqual({
      text: "Use a password manager.",
      matches: [[15, 22]],
    });
    expect(snippetAround(long, ["absent"], "prefix").text.startsWith("Opening")).toBe(true);
  });

  it("flattens a Markdown table to its rows, each cell named by its column's header", () => {
    const table = "Approvals:\n\n| Discount | Approver |\n| --- | :---: |\n| Up to 10% | Account executive |\n| Over 25% | Sales director |\n\nAsk early.";
    expect(plainText(table)).toBe(
      "Approvals:\n\nDiscount: Up to 10%, Approver: Account executive; Discount: Over 25%, Approver: Sales director\n\nAsk early.",
    );
    const snippet = snippetAround(table, ["director"], "prefix");
    expect(snippet.text).toContain("Approver: Sales director Ask early.");
    expect(snippet.text).not.toContain("|");
    expect(snippet.matches.map(([s, e]) => snippet.text.slice(s, e))).toEqual(["director"]);
    // A rule line with no pipe is not a table.
    expect(plainText("Title\n---\nBody")).toBe("Title\n---\nBody");
  });

  it("finds and marks a match that is only in a table's header", () => {
    const table = "| Plan | Monthly fee |\n|---|---|\n| Relay Basic | 10 |";
    const snippet = snippetAround(table, ["monthly"], "prefix");
    expect(snippet.text).toBe("Plan: Relay Basic, Monthly fee: 10");
    expect(snippet.matches.map(([s, e]) => snippet.text.slice(s, e))).toEqual(["Monthly"]);
    // A table with no body rows reads as its header.
    expect(plainText("| Plan | Monthly fee |\n|---|---|")).toBe("Plan, Monthly fee");
  });

  it("reads tables without outer pipes, escaped pipes and empty cells without shifting columns", () => {
    expect(plainText("Plan | Fee | Note\n:--- | ---: | ---\nBasic | | a \\| b\nPremium | 30 |")).toBe(
      "Plan: Basic, Note: a | b; Plan: Premium, Fee: 30",
    );
    // A header cell left empty names nothing; its column's values still read.
    expect(plainText("| | Fee |\n|---|---|\n| Basic | 10 |")).toBe("Basic, Fee: 10");
  });

  it("reads rows whose header is outside the passage as bare cells", () => {
    expect(plainText("|---|---|\n| Relay Basic | 10 |\n| Relay Premium | 30 |\n\nAfter.")).toBe(
      "Relay Basic, 10; Relay Premium, 30\n\nAfter.",
    );
  });

  it("starts on a word boundary even when the match is inside a word", () => {
    const text = `${"Opening words come first. ".repeat(4)}Payments are nonrefundable after thirty days.`;
    const snippet = snippetAround(text, ["refund"], "substring");
    expect(snippet.text.startsWith("…")).toBe(true);
    const start = snippet.text.slice(1);
    // The excerpt begins at a whole word, never part-way through "nonrefundable".
    expect(text).toMatch(new RegExp(`(^|\\s)${start.slice(0, 12).replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}`));
    expect(snippet.matches.map(([s, e]) => snippet.text.slice(s, e))).toEqual(["refund"]);
  });

  it("keeps a match inside a long unspaced run within the excerpt", () => {
    const run = "x".repeat(2000);
    const text = `Intro. ${run}refund${run}`;
    const snippet = snippetAround(text, ["refund"], "substring");
    expect(snippet.text.startsWith("…")).toBe(true);
    expect(snippet.matches.map(([s, e]) => snippet.text.slice(s, e))).toEqual(["refund"]);
    // The excerpt starts no more than the lead before the match.
    expect(snippet.matches[0][0]).toBeLessThanOrEqual(1 + 40);
  });

  it("flattens line breaks into one line", () => {
    expect(snippetAround("One\n\ntwo\tthree", ["two"], "prefix").text).toBe("One two three");
  });

  it("always contains its first match and keeps every range inside the text, for random text", () => {
    const random = seededRandom(5);
    const words = ["alpha", "beta", "gamma", "delta", "refund", "window", "x"];
    for (let run = 0; run < 300; run += 1) {
      const text = Array.from({ length: random.int(0, 80) }, () => random.pick(words)).join(" ");
      const terms = [random.pick(words)];
      const snippet = snippetAround(text, terms, "prefix");
      expect(snippet.text.length).toBeLessThanOrEqual(SNIPPET_LENGTH + 2);
      for (const [start, end] of snippet.matches) {
        expect(snippet.text.slice(start, end).toLowerCase()).toBe(terms[0]);
      }
      if (findMatches(text, terms, "prefix").length > 0) expect(snippet.matches.length, text).toBeGreaterThan(0);
    }
  });
});
