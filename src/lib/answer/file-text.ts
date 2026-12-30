/** A person's own file cut into the pieces its quotes are shown as, and what leads into each piece (decision 0028). */

export type Range = { start: number; end: number };
type Kind = "text" | "heading" | "item" | "row";
/** A sentence, or a whole paragraph, heading, list item or table row that has none. */
type Segment = Range & {
  /** Where its words start, after a list item's marker. */
  body: number;
  /** Where the list item it's in starts. Its own start when it's in none. */
  item: number;
  /** Where what leads into it starts: "The supplier must not:" above "(b) share data". Its own start when nothing does. */
  lead: number;
};
export type FileText = {
  /** The file with its wrapped lines joined and single spaces. Every range points in here. */
  flat: string;
  segments: Segment[];
  /** The file's own lines. */
  lines: Range[];
};

/** What stands in front of a list item. */
const MARKER = /^(?:[-*+•]|\([a-z\d]{1,5}\)|(?:\d{1,3}(?:\.\d+)*|[a-z]|[ivx]{2,5})[.)])(?:\s+|$)/iu;
/** The end of a sentence. Not before a small letter or a figure, so "approx. 5" stays whole. */
const SENTENCE_END = /[.!?]["'”’)\]]*(?=\s+["'“‘([]*\p{Lu})/gu;
/** A line that ends like this isn't wrapped, so what's under it stays on a line of its own. */
const LINE_END = /[.!?:：;]["'”’)\]]*$/u;
/** In a longer paragraph above a list, only the last sentence is taken as leading into it. */
const LONG_PARAGRAPH = 300;

function kindOf(line: string): Kind {
  if (line.includes("|")) return "row";
  if (/^#{1,6}\s/.test(line)) return "heading";
  return MARKER.test(line) ? "item" : "text";
}

export function readFileText(text: string): FileText {
  const raw: Array<{ kind: Kind; lines: string[] }> = [];
  let isOpen = false;
  for (const line of text.split("\n")) {
    const words = line.replace(/\s+/gu, " ").trim();
    const kind = kindOf(words);
    if (words === "") {
      isOpen = false;
    } else if (!isOpen || kind !== "text") {
      raw.push({ kind, lines: [words] });
      // A row is its line alone. A list item can wrap.
      isOpen = kind !== "row";
    } else {
      raw.at(-1)!.lines.push(words);
    }
  }
  const flat = raw.map(({ lines }) => lines.map((line, n) => (n === 0 ? line : `${LINE_END.test(lines[n - 1]) ? "\n" : " "}${line}`)).join("")).join("\n");
  const file: FileText = { flat, segments: [], lines: [] };
  /** Where the lead-in of the list that's open starts, and whether a colon says it is one. */
  let list = null as { start: number; hasColon: boolean } | null;
  /** The same for short lines without a marker: a list whose bullets were lost, or one that never had any. */
  let shortLines: number | null = null;
  let above = null as { kind: Kind; hasColon: boolean } | null;
  let at = 0;
  for (const { kind, lines } of raw) {
    const start = at;
    const [starts, ends] = [new Set<number>(), new Set<number>()];
    for (const line of lines) {
      file.lines.push({ start: at, end: at + line.length });
      starts.add(at);
      ends.add(at + line.length);
      at += line.length + 1;
    }
    const end = at - 1;
    const body = flat.slice(start, end);
    const words = start + (kind === "item" ? MARKER.exec(body)![0].length : 0);
    // A row's cells can hold sentences, and a piece of a row would lose its label. "4." in front of its clause is no sentence.
    const cuts = kind === "row" ? [] : [...body.matchAll(SENTENCE_END)].map((match) => start + match.index + match[0].length).filter((cut) => cut >= words);
    let from = start;
    for (const to of [...cuts, end]) {
      const isShortLine = kind === "text" && starts.has(from) && ends.has(to);
      const segment = { start: from, end: to, body: Math.max(from, words), item: from, lead: from };
      if (kind === "item") Object.assign(segment, { item: start, lead: list?.start ?? start });
      else if (isShortLine) segment.lead = shortLines ?? from;
      file.segments.push(segment);
      if (!isShortLine) shortLines = null;
      // A colon is no end of a sentence, so the line that leads in can be one with the first entry.
      if (kind === "text" && ends.has(to) && /[:：]$/mu.test(flat.slice(from, to))) shortLines ??= from;
      from = to + 1;
    }
    const hasColon = /[:：]$/u.test(body);
    if (kind === "item" && hasColon) {
      list = { start: list?.start ?? start, hasColon };
    } else if (kind === "text" || kind === "heading") {
      // A page number or a line between can stand in a list that a colon opened. A heading, or text under text, ends it.
      const isInside = list?.hasColon && (above?.hasColon || (kind === "text" && (above?.kind === "item" || above?.kind === "row")));
      if (!isInside || (hasColon && !above?.hasColon)) list = { start: end - start > LONG_PARAGRAPH ? file.segments.at(-1)!.start : start, hasColon };
    }
    above = { kind, hasColon };
  }
  return file;
}

/** Which of these holds this character. They lie one after another. */
export function indexAt(ranges: Range[], at: number): number {
  let [low, high] = [0, ranges.length - 1];
  while (low < high) {
    const middle = (low + high) >> 1;
    if (ranges[middle].end <= at) low = middle + 1;
    else high = middle;
  }
  return low;
}
