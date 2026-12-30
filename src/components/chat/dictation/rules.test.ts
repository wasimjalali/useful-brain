import { describe, expect, it } from "vitest";

import { pick, seeded, times } from "@/lib/dictation/random-text";

import { finishTimeout, fitText, hintFor, startsByItself, timeLeft, timerFor, waterLine } from "./rules";

const none = new Set<string>();

describe("fitText", () => {
  /** `|` is the caret. */
  const fit = (draft: string, said: string, names: ReadonlySet<string> = none) => {
    const at = draft.indexOf("|");
    return fitText(draft.replace("|", ""), said, at, at, names);
  };

  it("puts a whole sentence in an empty draft as it was said", () => {
    expect(fit("|", "What does ERR-7702 mean?")).toEqual({
      value: "What does ERR-7702 mean?",
      caret: 24,
      text: "What does ERR-7702 mean?",
      inserted: "What does ERR-7702 mean?",
      cut: false,
    });
  });
  it("drops the capital and the full stop inside a sentence", () => {
    expect(fit("Summarise the policy| and list the dates.", "For parental leave.").value).toBe(
      "Summarise the policy for parental leave and list the dates.",
    );
  });
  it("keeps the capital after a sentence, a colon or a line break", () => {
    for (const before of ["Done. |", "Do this: |", "First\n|"]) {
      expect(fit(before, "Then check the date.").text).toBe("Then check the date.");
    }
  });
  it('keeps "I", names, days, codes and words with other capitals', () => {
    for (const said of ["I think so", "I'll check", "Friday works", "SEV-1 is out", "A-12 is out", "McKay called"]) {
      expect(fit("and |", said).text).toBe(said);
    }
    expect(fit("ask |", "Brightwell's team", new Set(["brightwell"])).text).toBe("Brightwell's team");
    expect(fit("ask |", "Every team").text).toBe("every team");
  });
  it("keeps an ellipsis before the rest of the draft", () => expect(fit("a | b", "Wait...").text).toBe("wait..."));
  it("puts a space on each side that needs one, and none before punctuation", () => {
    expect(fit("Check this:| please", "the plan").value).toBe("Check this: the plan please");
    expect(fit("Where is |?", "section 7.3").value).toBe("Where is section 7.3?");
    expect(fit("(a|)", "x").value).toBe("(a x)");
    expect(fitText("a b", "x", 1, 2, none).value).toBe("a x b");
  });
  it("clamps a caret past the end of a field that got shorter", () => {
    expect(fitText("ab", "x", 50, 60, none)).toMatchObject({ value: "ab x", caret: 4 });
  });

  it("cuts the dictated text to the limit, never the draft", () => {
    expect(fitText("one two", "three four", 3, 3, none, 13)).toMatchObject({
      value: "one three two",
      text: "three",
      cut: true,
    });
    expect(fitText("one", "two", 3, 3, none, 7)).toMatchObject({ value: "one two", cut: false });
    expect(fitText("full", "more", 4, 4, none, 4)).toEqual({
      value: "full",
      caret: 4,
      text: "",
      inserted: "",
      cut: true,
    });
    // An emoji is two characters to a string: it goes whole.
    expect(fitText("", "ab😀cd", 0, 0, none, 3).value).toBe("ab");
  });

  it("keeps the draft on both sides, puts the caret after the text and stays within the limit, whatever is said", () => {
    const random = seeded(5);
    const signs = [..."abzAIZ .,;:!?()'\n\t-19é😀"];
    const text = (most: number) => times(Math.floor(random() * most), () => pick(random, signs)).join("");
    for (let run = 0; run < 3000; run += 1) {
      const draft = text(30);
      const said = `${pick(random, ["A", "b"])}${text(20)}`.trimEnd();
      const [a, b] = [Math.floor(random() * 40), Math.floor(random() * 40)];
      const start = Math.min(a, b, draft.length);
      const end = Math.min(Math.max(a, b), draft.length);
      const limit = draft.length + Math.floor(random() * 25);
      const landing = fitText(draft, said, start, end, none, limit);
      expect(landing.value.length).toBeLessThanOrEqual(limit);
      if (landing.text === "") {
        expect(landing.value).toBe(draft);
        continue;
      }
      expect(landing.value).toBe(draft.slice(0, start) + landing.inserted + draft.slice(end));
      expect(landing.value.slice(0, landing.caret).endsWith(landing.text)).toBe(true);
    }
  });
});

describe("what the bar says", () => {
  const at = (ms: number, o: Partial<Parameters<typeof hintFor>[0]> = {}) => {
    const { lead, keys } = hintFor({ ms, heard: false, byItself: false, cued: false, ...o });
    return `${lead} ${keys}`.trim();
  };
  it("follows the voice", () => {
    expect(at(0)).toBe("Listening. Enter to finish, Esc to cancel");
    expect(at(0, { byItself: true })).toBe("Start talking. Enter to finish, Esc to cancel");
    expect(at(0, { byItself: true, cued: true })).toBe("Enter to finish, Esc to cancel");
    expect(at(4001)).toBe("No sound yet. Is your microphone on?");
    expect(at(9000, { heard: true })).toBe("Enter to finish, Esc to cancel");
  });
  it("counts up, then down for the last 10 seconds", () => {
    expect([0, 999, 9_000, 49_999, 50_000, 59_001, 60_000].map(timerFor)).toEqual([
      "0:00",
      "0:00",
      "0:09",
      "0:49",
      "10s left",
      "1s left",
      "1s left",
    ]);
  });
  it("says how long a download has left in coarse steps", () => {
    expect([5, 6, 11, 54, 60, 100].map((s) => timeLeft(s, 1))).toEqual([
      "a few seconds left",
      "about 10 seconds left",
      "about 15 seconds left",
      "about 55 seconds left",
      "about a minute left",
      "about 2 minutes left",
    ]);
    expect(timeLeft(100, 0)).toBe("a few minutes left");
  });
});

it("starts by itself only when every one of its conditions holds", () => {
  const waiting = { panelOpen: true, typed: false, inFront: true, microphone: "granted" as const };
  expect(startsByItself(waiting)).toBe(true);
  for (const change of [
    { panelOpen: false },
    { typed: true },
    { inFront: false },
    { microphone: "prompt" as const },
    { microphone: "unknown" as const },
  ]) {
    expect(startsByItself({ ...waiting, ...change })).toBe(false);
  }
});

it("waits twice the sound still waiting, and never under 15 seconds", () => {
  expect([0, 7, 30, 60].map(finishTimeout)).toEqual([15_000, 15_000, 60_000, 120_000]);
});

describe("waterLine", () => {
  const tops = (line: string) => [...line.matchAll(/(\d+)px (-?[\d.]+)px/g)].slice(1, -1).map((m) => Number(m[2]));
  it("is flat with no swell, and at the level", () => {
    expect(new Set(tops(waterLine(0.5, 0, 3)))).toEqual(new Set([28]));
    expect(new Set(tops(waterLine(0, 1, 3)))).toEqual(new Set([57]));
  });
  it("covers the whole disc when full, swell and all", () => {
    for (const top of tops(waterLine(1.06, 1, 2))) expect(top).toBeLessThanOrEqual(0);
  });
});
