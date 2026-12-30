// Property tests for marks.ts: chips and highlights placed anywhere in any Markdown never change what it says or how
// it is built. Seeded, so a failure names a case that replays (MARKS_SEED=<seed> to start there).
import { cleanup, render } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";

import { encodeMarks, revealPrefix, visibleLength, type TextMark } from "./marks";
import { Markdown, type MarkdownLook } from "./markdown";

afterEach(cleanup);

/** mulberry32: a small seeded generator. */
function generator(seed: number) {
  let a = seed >>> 0;
  const next = () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  const int = (n: number) => Math.floor(next() * n);
  const pick = <T,>(items: readonly T[]) => items[int(items.length)];
  return { int, pick };
}

const WORDS = ["leave", "weeks", "Relay", "18", "3,264", "policy", "the", "is", "paid", "on-call", "P1", "2027-01-01"];

/** The rare syntax of #191. Each is also tried with a mark at every offset. */
const RARE: Record<string, string> = {
  "a fence right after a list marker": "- ```\n  paid leave\n  ```\n\nthe policy",
  "a tilde fence after a numbered marker": "1. ~~~\n   paid leave\n   ~~~\n\nthe policy",
  "a fence left open in a list item": "- ```\n  paid leave\n\nthe policy\n\n18 weeks",
  "a quote right after a list marker": "- > paid leave\n- > the policy",
  "a setext underline in a quote": "> paid leave\n> ===\n\n> the policy\n> ---",
  "trailing spaces before a chip": "paid leave   \nthe policy  \n18 weeks   ",
  "inline code in backticks opening a list item": "- ```npm ci``` installs it\n- Paid leave is 18 weeks",
  "indented code": "paid leave\n\n    the policy\n\n    18 weeks",
  "a bare link with | outside a table": "Read https://x.io/p|b now.",
  "a bare link with < in it": "[https://x.io/p<b now.",
  "an escaped angle bracket before an address": "Read \\<https://x.io/a> now.",
  "an address glued to link syntax": "See https://x.io/a[1](https://x.io/b) or [leave](https://x.io/c)https://x.io/d now.",
};

function documentFrom(seed: number): string {
  const { int, pick } = generator(seed);
  const words = (n: number) => Array.from({ length: 1 + int(n) }, () => pick(WORDS)).join(" ");
  const inline = () =>
    pick([
      () => `${words(6)}.`,
      () => `${words(3)} **${words(3)}** ${words(3)}.`,
      () => `${words(3)} *${words(2)}* and \`${pick(WORDS)}\`.`,
      () => `See [${words(2)}](https://brightwell.example/${pick(WORDS)}) now.`,
      () => `Read https://brightwell.example/a.b today.`,
      () => `${words(2)} \\*not bold\\* &amp; ${words(2)}.`,
      () => `This is _${words(2)}_ and __${words(2)}__ now.`,
      () => `Logo ![${words(2)}](https://brightwell.example/p.png) here.`,
      () => `See [${words(1)}][ref] for more.`,
      () => `See [ref] or [ref][] for more.`,
      () => `**${words(3)}.** ~~${words(2)}~~ *"${words(1)}"*`,
      () => `${words(2)} \\_${words(1)}\\_ and \\![${words(1)}](https://brightwell.example/x) end.`,
      () => `See [${words(1)}](https://brightwell.example/a_(b) "${words(2)}") or https://brightwell.example/c_ ok.`,
      () => `Path C:\\\\![${words(1)}](https://brightwell.example/p.png) and **C:\\\\** and a \\\\**${words(1)}** end.`,
      () => `**"${words(1)}"**, ${words(2)} (https://brightwell.example/d). Source: https://brightwell.example/e.`,
      () => `See [1][${words(1)}](https://brightwell.example/f) and **https://brightwell.example/g** now.`,
      () => RARE["a bare link with | outside a table"],
      () => RARE["a bare link with < in it"],
      () => RARE["an escaped angle bracket before an address"],
      () => RARE["an address glued to link syntax"],
      () => `Source: [https://brightwell.example/h] and https://brightwell.example/i<br> or www.brightwell.example/j&amp;k now.`,
    ])();
  const block = () =>
    pick([
      () => `${inline()} ${inline()}`,
      () => `${inline()}\n${inline()}`,
      () => `## ${words(3)}`,
      () => Array.from({ length: 1 + int(3) }, () => `- ${inline()}`).join("\n"),
      () => Array.from({ length: 1 + int(3) }, (_, i) => `${i + 1}. ${inline()}`).join("\n"),
      () => `- [ ] ${words(3)}\n- [x] ${words(3)}`,
      () => `> ${inline()}`,
      () => RARE["a fence right after a list marker"],
      () => RARE["a tilde fence after a numbered marker"],
      () => RARE["a fence left open in a list item"],
      () => RARE["a quote right after a list marker"],
      () => RARE["inline code in backticks opening a list item"],
      () => RARE["a setext underline in a quote"],
      () => RARE["trailing spaces before a chip"],
      () => RARE["indented code"],
      () => "```\n" + words(4) + "\n```",
      () => "---",
      () => `## ${words(2)} ##`,
      () => `${words(3)}\n===`,
      () => `[ref]: https://brightwell.example/${pick(WORDS)}`,
      () => `> [ref]: https://brightwell.example/q\n> see [ref]`,
      () => `<div>\n**${words(2)}**\n</div>`,
      () => {
        const rows = Array.from({ length: 1 + int(3) }, () => `| ${words(2)} | ${pick([pick(WORDS), "cost \\| tax"])} |`);
        return ["| Plan | Value |", "|---|---:|", ...rows].join("\n");
      },
    ])();
  // A document may open on a blank line (line 0 is then empty).
  return (int(4) === 0 ? "\n" : "") + Array.from({ length: 1 + int(5) }, block).join("\n\n");
}

function marksFor(seed: number, length: number): TextMark[] {
  const { int } = generator(seed * 7919 + 1);
  const marks: TextMark[] = [];
  for (let id = 0; id < int(4); id += 1) {
    const start = int(length + 1);
    marks.push({ kind: "highlight", start, end: start + int(length - start + 1), id });
  }
  // A highlight the same as, or inside, another.
  const outer = marks[0];
  if (outer?.kind === "highlight" && int(2) === 0) {
    const start = outer.start + int(outer.end - outer.start + 1);
    marks.push({ kind: "highlight", start, end: start + int(outer.end - start + 1), id: marks.length });
  }
  for (let i = 0; i < int(3); i += 1) marks.push({ kind: "cite", at: int(length + 1), n: 1 + i });
  return marks;
}

const STRUCTURE = "p,h4,h5,h6,ul,ol,li,input,table,thead,tbody,tr,th,td,blockquote,pre,strong,em,code,a,hr,br,del";
const shape = (root: HTMLElement) =>
  [...root.querySelectorAll(STRUCTURE)].map((el) => el.tagName.toLowerCase() + (el.getAttribute("href") ?? "")).join(" ");

const START = Number(process.env.MARKS_SEED ?? 1);
const CASES = Number(process.env.MARKS_CASES ?? 150);
// The slow properties take their cases ten to a test, so a busy machine never has one test do them all.
const BATCH = 10;
const BATCHES = Array.from({ length: Math.ceil(CASES / BATCH) }, (_, i) => {
  const from = START + i * BATCH;
  return { from, to: Math.min(from + BATCH, START + CASES) - 1 };
});

describe("marks", () => {
  it("never change the text: taking the marks out gives it back", () => {
    for (let seed = START; seed < START + CASES * 4; seed += 1) {
      const text = documentFrom(seed);
      const source = encodeMarks(text, marksFor(seed, text.length));
      expect(source.replace(/\uE000\d+\uE001|\uE002\d+\uE001|\uE003/g, ""), `seed ${seed}`).toBe(text);
      expect(visibleLength(source), `seed ${seed}`).toBe(text.length);
    }
  });

  it.each(BATCHES)("reveal shows exactly the asked number of characters, as a prefix (seeds $from to $to)", ({ from, to }) => {
    for (let seed = from; seed <= to; seed += 1) {
      const text = documentFrom(seed);
      const source = encodeMarks(text, marksFor(seed, text.length));
      let previous = "";
      for (let shown = 0; shown <= text.length + 2; shown += 1 + (seed % 5)) {
        const prefix = revealPrefix(source, shown);
        expect(source.startsWith(prefix), `seed ${seed} shown ${shown}`).toBe(true);
        expect(visibleLength(prefix), `seed ${seed} shown ${shown}`).toBe(Math.min(shown, text.length));
        expect(prefix.length).toBeGreaterThanOrEqual(previous.length);
        previous = prefix;
      }
    }
  });

  it.each(BATCHES)("never change how the Markdown is built or what it reads (seeds $from to $to)", ({ from, to }) => {
    const looks: MarkdownLook[] = ["answer", "passage", "reader"];
    for (let seed = from; seed <= to; seed += 1) {
      const text = documentFrom(seed);
      const look = looks[seed % looks.length];
      const marks = marksFor(seed, text.length);
      const plain = render(<Markdown look={look} text={text} />).container;
      const marked = render(<Markdown look={look} marks={marks} text={text} />).container;
      const context = `seed ${seed}, look ${look}\n${JSON.stringify(text)}\n${JSON.stringify(marks)}`;
      expect(shape(marked), context).toBe(shape(plain));
      expect(marked.textContent, context).toBe(plain.textContent);
      expect(marked.textContent, context).not.toMatch(/[\uE000-\uE003]/);
      cleanup();
    }
  });

  it.each(Object.entries(RARE))("leaves %s as it was, wherever the mark is", (_, text) => {
    const plain = render(<Markdown look="reader" text={text} />).container;
    const expected = [shape(plain), plain.textContent];
    cleanup();
    const wrong: string[] = [];
    for (let at = 0; at <= text.length; at += 1) {
      const tries: TextMark[] = [
        { kind: "cite", at, n: 1 },
        { kind: "highlight", start: at, end: text.length, id: 0 },
        { kind: "highlight", start: 0, end: at, id: 0 },
      ];
      for (const mark of tries) {
        const marked = render(<Markdown look="reader" marks={[mark]} renderers={{ cite: () => <i data-chip /> }} text={text} />).container;
        // A chip inside a code block is lost: it has to draw too.
        const lost = mark.kind === "cite" && !marked.querySelector("[data-chip]");
        if (lost || shape(marked) !== expected[0] || marked.textContent !== expected[1]) wrong.push(JSON.stringify(mark));
        cleanup();
      }
    }
    expect(wrong).toEqual([]);
  });

  it("keeps a chip in its own cell when an address ends the cell before it", () => {
    const text = "| Plan | Value |\n|---|---|\n| https://x.io/a|leave |";
    const marks: TextMark[] = [{ kind: "cite", at: text.indexOf("leave") + 5, n: 1 }];
    const { container } = render(<Markdown look="reader" marks={marks} renderers={{ cite: () => <i data-chip /> }} text={text} />);
    expect(container.querySelector("[data-chip]")?.closest("td")?.textContent).toBe("leave");
  });
});
