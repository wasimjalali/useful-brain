import { describe, expect, it } from "vitest";

import { closestWord, editDistance, replaceWords, suspectWords } from "./typos";

const known = (...words: string[]) => words.map((word, index) => ({ word, uses: words.length - index }));

describe("suspectWords", () => {
  it("never suspects short words, numbers, codes or everyday words, and says which word is the last", () => {
    const words = (query: string) => suspectWords(query).map(({ word }) => word);
    expect(words("P1 hr leve 2027 parentel")).toEqual(["parentel"]);
    expect(words("BW-LEAVV-2027 expence")).toEqual(["expence"]);
    expect(words("bw-leavv-2027 leavv")).toEqual([]);
    expect(words("could there would snake_casse doesn't")).toEqual([]);
    expect(suspectWords("Parentel leavv")).toEqual([
      { word: "parentel", last: false },
      { word: "leavv", last: true },
    ]);
    // The last typed word is "is", so the typo before it is finished.
    expect(suspectWords("what expence is")).toEqual([{ word: "expence", last: false }]);
  });
});

describe("editDistance", () => {
  it("counts a letter added, dropped, changed or swapped with its neighbour as one", () => {
    const cases: Array<[string, string, number]> = [
      ["leave", "leave", 0], ["leavve", "leave", 1], ["leve", "leave", 1], ["leabe", "leave", 1], ["laeve", "leave", 1],
      ["", "abc", 3], ["paretnel", "parental", 2],
    ];
    for (const [a, b, edits] of cases) {
      expect(editDistance(a, b), `${a} ${b}`).toBe(edits);
      expect(editDistance(b, a), `${b} ${a}`).toBe(edits);
    }
  });
});

describe("closestWord", () => {
  const cases: Array<[string, string[], string | null]> = [
    ["parentel", ["parent", "parental"], "parental"],
    ["expence", ["expense", "expect"], "expense"],
    ["expnse", ["expense"], "expense"],
    // One edit under eight letters, two from there on.
    ["polzzy", ["policy"], null],
    ["reimbursmnt", ["reimbursement"], "reimbursement"],
    // The first letter always holds.
    ["paternity", ["maternity"], null],
    // The most used wins a tie, whatever the order.
    ["leavy", ["leave", "leafy"], "leave"],
    ["leavy", ["leafy", "leave"], "leafy"],
    // Never an everyday word.
    ["bring", ["being"], null],
    // Not a word: a code or a number the documents hold.
    ["expence", ["expenc3"], null],
  ];
  it("picks the fewest edits, then the most used", () => {
    for (const [word, words, expected] of cases) {
      expect(closestWord({ word, last: true }, known(...words)), word).toBe(expected);
    }
  });

  it("leaves a last word that may still become the longer one, and corrects it once another word follows", () => {
    expect(closestWord({ word: "reimbursmen", last: true }, known("reimbursement"))).toBeNull();
    expect(closestWord({ word: "reimbursmen", last: false }, known("reimbursement"))).toBe("reimbursement");
  });
});

describe("replaceWords", () => {
  it("swaps whole words in any case and keeps the rest as typed", () => {
    expect(replaceWords("Parentel leave, P1?", new Map([["parentel", "parental"]]))).toBe("parental leave, P1?");
  });
});
