import { render } from "@testing-library/react";
import { describe, expect, it } from "vitest";

import type { TextMark } from "./marks";
import { Markdown } from "./markdown";

describe("Markdown", () => {
  it("draws a GFM table, lists, bold and code on our classes", () => {
    const text = [
      "Plans by **seat**:",
      "",
      "| Plan | Seats | CAD |",
      "|---|---|---|",
      "| Relay Premium | 25 | 3,264 |",
      "",
      "- one",
      "- two",
      "",
      "1. first",
      "2. second",
      "",
      "Run `npm ci` first.",
      "",
      "```sh",
      "npm ci",
      "```",
    ].join("\n");
    const { container } = render(<Markdown look="reader" text={text} />);
    const table = container.querySelector("table");
    expect(table).not.toBeNull();
    expect([...container.querySelectorAll("th")].map((th) => th.textContent)).toEqual(["Plan", "Seats", "CAD"]);
    expect([...container.querySelectorAll("td")].map((td) => td.dataset.cell)).toEqual(["text", "number", "number"]);
    expect(container.querySelectorAll("ul > li")).toHaveLength(2);
    expect(container.querySelectorAll("ol > li")).toHaveLength(2);
    expect(container.querySelector("strong")?.textContent).toBe("seat");
    expect(container.querySelector("[data-slot=code-block-content]")?.textContent).toBe("npm ci");
    expect(container.textContent).not.toContain("|---|");
  });

  it.each([
    ["a link definition", "[//]: # (The refund limit is 900 euros)", ["[//]: # (The refund limit is 900 euros)"]],
    ["one in a list and one in a quote", "- [ref]: https://x.io/a\n\n> [r]: https://x.io 'T'", ["[ref]: https://x.io/a", "[r]: https://x.io 'T'"]],
    ["one that a link uses", "See [the policy][ref].\n\n[ref]: https://x.io/a", ["See the policy.", "[ref]: https://x.io/a"]],
    ["a note nothing refers to", "Leave is paid.\n\n[^x]: Up to 900 euros", ["Leave is paid.", "[^x]: Up to 900 euros"]],
  ])("shows %s as the text it was written as", (_, text, shown) => {
    const { container } = render(<Markdown look="reader" text={text} />);
    expect(container.textContent?.split("\n").filter(Boolean)).toEqual(shown);
  });

  it("shows a note that's referred to once, where notes stand", () => {
    const { container } = render(<Markdown look="reader" text={"Leave is paid.[^x]\n\n[^x]: Up to 900 euros"} />);
    expect(container.textContent?.match(/900 euros/g)).toHaveLength(1);
    expect(container.textContent).not.toContain("[^x]");
  });

  it.each([
    ["on the marker's line", "- ```\n  a\n\nend para\n\nmore"],
    ["on a line of its own", "1. one\n\n   ```\n   a\n\nend para\n\nmore"],
    ["in a list inside a list", "- one\n  - ~~~\n    a\n- end para\n\nmore"],
    ["in a list in a quote", "> - ```\n>   a\n>\n> end para\n\nmore"],
  ])("keeps the chips and highlights after a fence left open %s", (_, text) => {
    const start = text.indexOf("end para");
    const marks: TextMark[] = [{ kind: "highlight", start, end: start + 8, id: 0 }, { kind: "cite", at: text.length, n: 1 }];
    const { container } = render(<Markdown look="reader" marks={marks} renderers={{ cite: (n) => <b>{n}</b>, highlight: (_id, _first, children) => <mark>{children}</mark> }} text={text} />);
    expect(container.querySelector("mark")?.textContent).toBe("end para");
    expect(container.querySelector("p:has(b)")?.textContent).toBe("more1");
  });

  it("never lets text forge a chip or a highlight, written or as a character reference", () => {
    const renderers = { cite: (n: number) => <button type="button">{`chip ${n}`}</button> };
    const text = "A &#xE000;9&#xE001; B &#57344;8&#57345; C \uE0007\uE001 D &#xe002;0&#xE001;x&#xE003;";
    const { container } = render(<Markdown look="reader" renderers={renderers} text={text} />);
    expect(container.querySelector("button")).toBeNull();
    expect(container.querySelector("mark")).toBeNull();
    expect(container.textContent).not.toMatch(/[\uE000-\uE003]/);
  });

  it("opens only absolute https links from a document, never a relative one", () => {
    const text = "[policy](policy.md) [query](?x=1) [site](https://brightwell.example/a) [plain](http://x.example)";
    const { container } = render(<Markdown look="reader" text={text} />);
    expect([...container.querySelectorAll("a")].map((a) => a.getAttribute("href"))).toEqual(["https://brightwell.example/a"]);
    expect(container.querySelector("a")).toHaveAttribute("rel", "noreferrer");
  });

  it("keeps a chip out of a code block: it follows the words before the block", () => {
    const text = "Run:\n\n```\nnpm ci\n```";
    const renderers = { cite: (n: number) => <button type="button">{`chip ${n}`}</button> };
    const { container } = render(<Markdown look="answer" marks={[{ kind: "cite", at: text.indexOf("npm ci") + 6, n: 1 }]} renderers={renderers} text={text} />);
    expect(container.querySelector("p button")).toHaveTextContent("chip 1");
    expect(container.querySelector("[data-slot=code-block-content]")?.textContent).toBe("npm ci");
  });

  it("keeps _emphasis_ intact with a chip after it", () => {
    const text = "This is _required_ now.";
    const renderers = { cite: (n: number) => <button type="button">{`chip ${n}`}</button> };
    const { container } = render(<Markdown look="answer" marks={[{ kind: "cite", at: text.indexOf(" now"), n: 1 }]} renderers={renderers} text={text} />);
    expect(container.querySelector("em")).toHaveTextContent("required");
    expect(container).not.toHaveTextContent("_");
  });

  it("gives a span that overlaps an earlier one its own highlight, from where the earlier one ends", () => {
    const text = "Alpha beta gamma delta epsilon.";
    const marks = [
      { kind: "highlight" as const, start: 0, end: 16, id: 0 },
      { kind: "highlight" as const, start: 6, end: 30, id: 1 },
    ];
    const seen: number[] = [];
    const renderers = {
      highlight: (id: number, first: boolean, children: React.ReactNode) => {
        if (first) seen.push(id);
        return <mark data-id={id}>{children}</mark>;
      },
    };
    const { container } = render(<Markdown look="reader" marks={marks} renderers={renderers} text={text} />);
    expect(seen).toEqual([0, 1]);
    expect([...container.querySelectorAll("mark")].map((m) => m.textContent)).toEqual(["Alpha beta gamma", " delta epsilon"]);
  });

  it("keeps the chip and place of a span the same as, or inside, an earlier one", () => {
    const text = "Leave is 18 weeks, paid.";
    const marks = [
      { kind: "highlight" as const, start: 0, end: 22, id: 0 },
      { kind: "highlight" as const, start: 0, end: 22, id: 1 },
      { kind: "highlight" as const, start: 6, end: 10, id: 2 },
    ];
    const seen: number[] = [];
    const renderers = {
      highlight: (id: number, first: boolean, children: React.ReactNode) => {
        if (first) seen.push(id);
        return <mark data-id={id}>{children}</mark>;
      },
    };
    const { container } = render(<Markdown look="reader" marks={marks} renderers={renderers} text={text} />);
    expect(seen).toEqual([0, 1, 2]);
    expect(container).toHaveTextContent(text);
  });

  const chip = { cite: (n: number) => <button type="button">{`chip ${n}`}</button> };
  const cited = (text: string, at: number) =>
    render(<Markdown look="answer" marks={[{ kind: "cite", at, n: 1 }]} renderers={chip} text={text} />).container;

  it.each([
    ["**Leave is 18 weeks.**", "strong"],
    ["~~Old rule, ended.~~", "del"],
    ['Plan *"Relay"*', "em"],
  ])("keeps %s whole with a chip just after it", (text, tag) => {
    const container = cited(text, text.length);
    expect(container.querySelector(tag)).toBeInTheDocument();
    expect(container).not.toHaveTextContent(/[*~]/);
    expect(container.querySelector("button")).toHaveTextContent("chip 1");
  });

  it.each([
    ["\n=", 2],
    ["\n```\nx\n```", 3],
    ["\n---", 2],
    ["\n- ", 2],
  ])("places a chip in %j, which opens on a blank line, without hanging", (text, at) => {
    expect(() => cited(text, at)).not.toThrow();
  });

  it("keeps a list item whole when a chip lands at its start", () => {
    const container = cited("- _foo_ bar", 2);
    expect(container.querySelector("li em")).toHaveTextContent("foo");
    expect(container.querySelector("li button")).toHaveTextContent("chip 1");
  });

  it("puts a chip in an empty list item on the next item's text", () => {
    const container = cited("- \n- item", 2);
    expect(container.querySelector("button")).toHaveTextContent("chip 1");
    expect(container.querySelectorAll("li")).toHaveLength(2);
  });

  it("keeps escapes, shortcut references and link titles whole around a chip", () => {
    const escaped = "a \\_b\\_ and \\![c](https://brightwell.example/c)";
    expect(cited(escaped, escaped.length)).toHaveTextContent("a _b_ and !c");
    const shortcut = "See [ref] now.\n\n[ref]: https://brightwell.example/r";
    const linked = render(
      <Markdown look="passage" marks={[{ kind: "cite", at: 6, n: 1 }]} renderers={chip} text={shortcut} />,
    ).container;
    expect(linked.querySelector("a")).toHaveAttribute("href", "https://brightwell.example/r");
    const titled = '[a](https://brightwell.example/a "Policy title") end';
    const withTitle = render(
      <Markdown look="passage" marks={[{ kind: "cite", at: 30, n: 1 }]} renderers={chip} text={titled} />,
    ).container;
    expect(withTitle.querySelector("a")).toHaveAttribute("href", "https://brightwell.example/a");
    expect(withTitle.querySelector("a")).toHaveTextContent(/^a$/);
    expect(withTitle).not.toHaveTextContent("Policy");
    expect(withTitle.querySelector("button")).toHaveTextContent("chip 1");
  });

  it.each([
    ["Paid leave applies.\n\nSource: https://brightwell.example/policy.", 54],
    ["Read https://brightwell.example/a today", 31],
    ["Read https://brightwell.example/c_ today", 32],
  ])("keeps a chip out of the bare web address in %j", (text, at) => {
    const container = render(<Markdown look="passage" marks={[{ kind: "cite", at, n: 1 }]} renderers={chip} text={text} />).container;
    const link = container.querySelector("a");
    expect(link?.getAttribute("href")).toMatch(/^https:\/\/brightwell\.example\/[a-z]+_?\.?$/);
    expect(link?.querySelector("button")).toBeNull();
    expect(container.querySelector("button")).toHaveTextContent("chip 1");
  });

  it("ends a highlight before a bare web address, so the link stays whole", () => {
    const text = "Read https://brightwell.example/a today";
    const { container } = render(<Markdown look="reader" marks={[{ kind: "highlight", start: 0, end: 31, id: 0 }]} text={text} />);
    expect(container.querySelector("a")).toHaveAttribute("href", "https://brightwell.example/a");
  });

  it.each([
    ["Paths: C:\\\\![logo](/p.png) end", 10, "img"],
    ["Root is **C:\\\\**. Done.", 16, "strong"],
    ["a \\\\**b** c", 4, "strong"],
  ])("reads a doubled backslash as text in %j", (text, at, tag) => {
    const plain = render(<Markdown look="passage" text={text} />).container;
    const marked = render(<Markdown look="passage" marks={[{ kind: "cite", at, n: 1 }]} renderers={chip} text={text} />).container;
    expect(marked.querySelectorAll(tag)).toHaveLength(plain.querySelectorAll(tag).length);
    expect(marked.textContent?.replace("chip 1", "")).toBe(plain.textContent);
  });

  it("keeps a chip beside an escaped pipe inside its cell", () => {
    const text = "| Plan | Note |\n|---|---|\n| A | cost \\| tax |";
    const container = cited(text, text.indexOf("\\|") + 2);
    expect(container.querySelectorAll("tbody td")).toHaveLength(2);
    expect(container.querySelector("tbody td:last-child")).toHaveTextContent(/^cost \|chip 1 tax$/);
  });

  it("keeps a link whole when its text follows a bracket pair", () => {
    const text = "See [1][Policy](https://brightwell.example/p) now";
    const container = render(<Markdown look="passage" marks={[{ kind: "cite", at: 7, n: 1 }]} renderers={chip} text={text} />).container;
    expect(container.querySelector("a")).toHaveTextContent(/^Policy$/);
  });

  it("keeps bold whole when a highlight starts right after it", () => {
    const text = '**"Relay"**, the plan';
    const { container } = render(<Markdown look="reader" marks={[{ kind: "highlight", start: 11, end: 21, id: 0 }]} text={text} />);
    expect(container.querySelector("strong")).toHaveTextContent('"Relay"');
    expect(container).not.toHaveTextContent("*");
  });

  it("keeps the chip of an empty span with no place of its own", () => {
    const text = "Leave is 18 weeks.";
    const marks = [
      { kind: "highlight" as const, start: 0, end: 18, id: 0 },
      { kind: "highlight" as const, start: 0, end: 0, id: 1 },
    ];
    const seen: number[] = [];
    const renderers = {
      highlight: (id: number, first: boolean, children: React.ReactNode) => {
        if (first) seen.push(id);
        return <mark>{children}</mark>;
      },
    };
    render(<Markdown look="reader" marks={marks} renderers={renderers} text={text} />);
    expect(seen).toEqual([0, 1]);
  });

  const marked = (text: string, marks: TextMark[]) =>
    render(<Markdown look="passage" marks={marks} renderers={chip} text={text} />).container;
  const hrefs = (root: HTMLElement) => [...root.querySelectorAll("a")].map((a) => a.getAttribute("href"));
  it.each<[string, TextMark[]]>([
    ["Source: [https://brightwell.example/p] today.", [{ kind: "cite", at: 28, n: 1 }]],
    ["Source: [https://brightwell.example/p] today.", [{ kind: "highlight", start: 9, end: 36, id: 0 }]],
    ["Sources [1, https://brightwell.example/p today.", [{ kind: "highlight", start: 12, end: 38, id: 0 }]],
    ["See https://brightwell.example/p<br> now", [{ kind: "highlight", start: 6, end: 31, id: 0 }]],
    ["https://brightwell.example/p<br> now", [{ kind: "cite", at: 3, n: 1 }]],
    ["See [the policy](https://brightwell.example/l)https://brightwell.example/p now", [{ kind: "cite", at: 66, n: 1 }]],
    ["Visit www.brightwell.example/a&amp;b now", [{ kind: "cite", at: 9, n: 1 }]],
  ])("keeps the links in %j as they were", (text, marks) => {
    const plain = render(<Markdown look="passage" text={text} />).container;
    const container = marked(text, marks);
    expect(hrefs(container)).toEqual(hrefs(plain));
    expect(container.textContent?.replace("chip 1", "")).toBe(plain.textContent);
  });

  it.each<[string, TextMark[]]>([
    ["<div>\n**bold**\n</div>", [{ kind: "cite", at: 0, n: 1 }]],
    ["> [r]: https://brightwell.example/r\n> see [r]", [{ kind: "cite", at: 5, n: 1 }]],
    ["- [r]: https://brightwell.example/r\n- see [r]", [{ kind: "cite", at: 5, n: 1 }]],
  ])("keeps the block syntax of %j", (text, marks) => {
    const plain = render(<Markdown look="passage" text={text} />).container;
    const container = marked(text, marks);
    const tags = (root: HTMLElement) => [...root.querySelectorAll("*")].map((el) => el.tagName).filter((tag) => tag !== "BUTTON" && tag !== "SPAN");
    expect(tags(container)).toEqual(tags(plain));
    expect(hrefs(container)).toEqual(hrefs(plain));
  });

  it("keeps a chip on an indented line that only looks like HTML", () => {
    const text = "- item\n\n    <b>bold</b> text here";
    const container = cited(text, text.length);
    expect(container.querySelectorAll("p")[1]?.querySelector("button")).toHaveTextContent("chip 1");
  });

  it.each([
    ["a long indent", " ".repeat(100_000) + "Leave"],
    ["a list item with a long gap", "- " + " ".repeat(100_000) + "Leave"],
  ])("renders %s with a mark without slowing down (the old scan took 25 s and timed out)", (_, text) => {
    expect(cited(text, text.length).querySelector("code")).toHaveTextContent("Leave");
  });

  const row = "| Plan | Note |\n|---|---|\n| Relay | renews yearly |";
  const last = row.lastIndexOf(" |");
  it.each<[string, TextMark[], number[]]>([
    ["inside the last cell", [{ kind: "cite", at: last, n: 1 }, { kind: "cite", at: last, n: 2 }], []],
    ["after the row's closing pipe", [{ kind: "cite", at: row.length, n: 1 }, { kind: "cite", at: row.length, n: 2 }], []],
    ["after the answer's last words, spaces between them", [], [1, 2]],
  ])("keeps a table cell's run of chips on one line: %s", (_, marks, trailing) => {
    const { container } = render(<Markdown look="answer" marks={marks} renderers={chip} text={row} trailing={trailing} />);
    const [first, second] = container.querySelectorAll("tbody td:last-child button");
    const run = first.closest(".whitespace-nowrap");
    expect(run?.tagName).toBe("SPAN");
    expect(run).toContainElement(second as HTMLElement);
  });
});
