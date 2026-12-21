import { describe, expect, it } from "vitest";
import { appendSearchHit, completeProseCitations, createLedger, markersValidForLedger } from "../agent/host-grounding";
import { chunkDocument } from "../ingest/chunker";
import { textSupportedByPassages } from "./contract";

const hit = (chunkId: string, documentId: string, text: string) => ({ chunkId, documentId, version: null, section: "", text });
const A_HEAD = "Rates for 2025.\n| Role | Day rate incl. VAT |\n|---|---|\n| Engineer | 1200 |\n| Designer | 1100 |";
const B_TAIL = "| Analyst | 700 |\n| Engineer | 1000 |\n| Designer | 900 |";
const B_FULL = "| Role | Day rate excl. VAT |\n|---|---|\n| Engineer | 1000 |\n| Designer | 900 |";

describe("split tables lend a header only from the chunk right before (round-3 decider)", () => {
  it("refuses a header from a chunk that is not the one right before", () => {
    const l = createLedger();
    appendSearchHit(l, hit("rates__rates_2025__003", "rates", A_HEAD));
    appendSearchHit(l, hit("rates__rates_2026__009", "rates", B_TAIL));
    const ans = "| Role | Day rate incl. VAT |\n|---|---|\n| Analyst | 700 |\n| Engineer | 1000 |";
    expect(markersValidForLedger(`${ans}[2]`, l)).toBe(false);
    expect(markersValidForLedger("| Role | Day rate incl. VAT |\n|---|---|\n| Engineer | 1200 |\n| Designer | 900 |[1][2]", l)).toBe(false);
    expect(completeProseCitations(ans, l)).toBe(ans);
    // same section, not consecutive
    const l1 = createLedger();
    appendSearchHit(l1, hit("rates__rates__003", "rates", A_HEAD));
    appendSearchHit(l1, hit("rates__rates__005", "rates", B_TAIL));
    expect(markersValidForLedger(`${ans}[2]`, l1)).toBe(false);
    // consecutive index but another section
    const l4 = createLedger();
    appendSearchHit(l4, hit("rates__rates_2025__003", "rates", A_HEAD));
    appendSearchHit(l4, hit("rates__rates_2026__004", "rates", B_TAIL));
    expect(markersValidForLedger(`${ans}[2]`, l4)).toBe(false);
    // consecutive: lends
    const l5 = createLedger();
    appendSearchHit(l5, hit("rates__rates__003", "rates", A_HEAD));
    appendSearchHit(l5, hit("rates__rates__004", "rates", B_TAIL));
    expect(markersValidForLedger(`${ans}[2]`, l5)).toBe(true);
  });
  it("never puts a foreign header over a chunk that opens with its own", () => {
    const l2 = createLedger();
    appendSearchHit(l2, hit("rates__rates__003", "rates", A_HEAD));
    appendSearchHit(l2, hit("rates__rates__004", "rates", B_FULL));
    expect(markersValidForLedger("| Role | Day rate incl. VAT |\n|---|---|\n| Engineer | 1000 |[2]", l2)).toBe(false);
    expect(markersValidForLedger("| Role | Day rate excl. VAT |\n|---|---|\n| Engineer | 1000 |[2]", l2)).toBe(true);
  });
  it("does not pool same-header tables of two documents", () => {
    const l3 = createLedger();
    appendSearchHit(l3, hit("p25__body__000", "p25", "| Office | Annual leave days |\n|---|---|\n| Dublin | 20 |\n| Denver | 15 |"));
    appendSearchHit(l3, hit("p26__body__000", "p26", "| Office | Annual leave days |\n|---|---|\n| Dublin | 24 |\n| Denver | 18 |"));
    expect(markersValidForLedger("| Office | Annual leave days |\n|---|---|\n| Dublin | 24 |\n| Denver | 15 |[1][2]", l3)).toBe(false);
  });
  it("reads a table's third chunk and later under the header the unbroken run before it leads back to", () => {
    const middle = "| Analyst | 700 |\n| Tester | 650 |";
    const last = "| Writer | 600 |\n| Editor | 620 |";
    const table = (rows: string) => `| Role | Day rate incl. VAT |\n|---|---|\n${rows}`;
    const chunks = (...texts: Array<[number, string]>) => {
      const l = createLedger();
      for (const [index, text] of texts) appendSearchHit(l, hit(`rates__rates__00${index}`, "rates", text));
      return l;
    };
    const whole = chunks([3, A_HEAD], [4, middle], [5, last]);
    expect(markersValidForLedger(`${table("| Writer | 600 |\n| Editor | 620 |")}[3]`, whole)).toBe(true);
    // Rows of the whole table read together once each chunk that holds them is cited, and only then.
    const across = table("| Engineer | 1200 |\n| Tester | 650 |\n| Writer | 600 |");
    expect(markersValidForLedger(`${across}[1][2][3]`, whole)).toBe(true);
    expect(markersValidForLedger(`${across}[1][3]`, whole)).toBe(false);
    expect(completeProseCitations(table("| Writer | 600 |"), whole)).toBe(`${table("| Writer | 600 |")}[3]`);
    // A gap in the run, or a middle chunk that isn't table rows to its end, lends nothing.
    expect(markersValidForLedger(`${table("| Writer | 600 |")}[2]`, chunks([3, A_HEAD], [5, last]))).toBe(false);
    const broken = chunks([3, A_HEAD], [4, `${middle}\nRates exclude travel.`], [5, last]);
    expect(markersValidForLedger(`${table("| Writer | 600 |")}[3]`, broken)).toBe(false);
  });
  it("lends nothing through a chunk whose one line above its rows may be a title or a cut row", () => {
    const cut = "650\n| Analyst | 700 |\n| Tester | 640 |";
    const l = createLedger();
    appendSearchHit(l, hit("rates__rates__003", "rates", A_HEAD));
    appendSearchHit(l, hit("rates__rates__004", "rates", cut));
    appendSearchHit(l, hit("rates__rates__005", "rates", "| Writer | 600 |\n| Editor | 620 |"));
    // Neither a data row of that chunk nor the earlier header may head the rows below it.
    expect(markersValidForLedger("| Analyst | 700 |\n|---|---|\n| Writer | 600 |[3]", l)).toBe(false);
    expect(markersValidForLedger("| Role | Day rate incl. VAT |\n|---|---|\n| Writer | 600 |[3]", l)).toBe(false);
  });
  it("reads the evidence once however many paragraphs an answer has", () => {
    const reads = (paragraphs: number) => {
      let count = 0;
      const l = createLedger();
      const identity = hit("rates__rates__003", "rates", A_HEAD);
      appendSearchHit(l, Object.defineProperty({ ...identity }, "text", { get: () => ((count += 1), A_HEAD) }));
      completeProseCitations(Array.from({ length: paragraphs }, (_, n) => `| Role | Day rate incl. VAT |\n|---|---|\n| Nobody ${n} | 1 |`).join("\n\n"), l);
      return count;
    };
    expect(reads(40)).toBe(reads(1));
  });
  it("drops cut rows", () => {
    const HEAD = "Cal\nDate | Day | Occasion | Denver | Dublin | Toronto\n2027-08-02 | Mon | August Bank Holiday";
    const TAIL = "/ Civic Holiday | Open | Closed | Closed\n2027-10-25 | Mon | October Bank Holiday | Open | Closed | Open";
    expect(textSupportedByPassages("| Occasion | Denver |\n|---|---|\n| Closed | Closed |", [TAIL], new Map([[TAIL, [HEAD]]]))).toBe(false);
  });
  it("real chunker: every row of a long table can be cited as a table from the chunks that hold it", () => {
    for (const delimiter of [true, false]) for (const lead of ["Day rates by role.\n\n", ""]) {
      const rows = Array.from({ length: 70 }, (_, r) => [`Role number ${r}`, `${1000 + r * 7}`, `${r % 9} weeks`, r % 2 ? "Dublin" : "Denver"]);
      const line = (c: string[]) => (delimiter ? `| ${c.join(" | ")} |` : c.join(" | "));
      const table = [line(["Role", "Day rate", "Notice", "Office"]), ...(delimiter ? ["|---|---|---|---|"] : []), ...rows.map(line)].join("\n");
      const chunks = chunkDocument({ documentId: "rates", content: `# Rates\n\n${lead}${table}\n` });
      const l = createLedger();
      for (const c of chunks) appendSearchHit(l, { chunkId: c.chunkId, documentId: c.documentId, version: null, section: c.sectionHeading, text: c.content });
      const stats = { ok: 0, refused: 0, wrong: 0 };
      expect(chunks.length).toBeGreaterThan(2);
      [...l.byLabel.entries()].forEach(([label, id]) => {
        const mine = rows.filter((r) => id.text.split("\n").some((ln) => ln.trim() === line(r)));
        if (mine.length === 0) return;
        const good = `| Role | Office |\n|---|---|\n${mine.slice(0, 3).map((r) => `| ${r[0]} | ${r[3]} |`).join("\n")}[${label}]`;
        if (markersValidForLedger(good, l)) stats.ok++;
        else stats.refused++;
        const bad = `| Role | Notice |\n|---|---|\n| ${mine[0][0]} | ${mine[0][3]} |[${label}]`;
        const bad2 = `| Role | Day rate |\n|---|---|\n| ${mine[0][0]} | ${mine[1]?.[1] ?? "1"} |[${label}]`;
        if (markersValidForLedger(bad, l) || markersValidForLedger(bad2, l)) stats.wrong++;
      });
      expect(stats.wrong).toBe(0);
      expect(stats.ok).toBeGreaterThan(0);
      // The delimiter row makes the header certain, so every chunk down to the last can be cited as a table.
      if (delimiter) expect(stats.refused).toBe(0);
    }
  });
});

describe("stored chunk ids", () => {
  it("lend across a generation suffix only within the same generation", () => {
    const ans = "| Role | Day rate incl. VAT |\n|---|---|\n| Analyst | 700 |\n| Engineer | 1000 |";
    const same = createLedger();
    appendSearchHit(same, hit("rates__rates__003--g-1", "rates", A_HEAD));
    appendSearchHit(same, hit("rates__rates__004--g-1", "rates", B_TAIL));
    expect(markersValidForLedger(`${ans}[2]`, same)).toBe(true);
    const mixed = createLedger();
    appendSearchHit(mixed, hit("rates__rates__003--g-1", "rates", A_HEAD));
    appendSearchHit(mixed, hit("rates__rates__004--g-2", "rates", B_TAIL));
    expect(markersValidForLedger(`${ans}[2]`, mixed)).toBe(false);
  });
});
