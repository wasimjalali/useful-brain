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
  /** Where the nearest line that leads in starts, when others stand above it. */
  near: number;
  /** Whether it's in a list item or a table row. */
  isListed: boolean;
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
/**
 * The end of a sentence. Not before a small letter or a figure ("approx. 5"), and not after a short word with a capital
 * ("Mr. Jones", "Contract No. ABC"), unless it's a "No." or "Yes." that starts one: a sentence too many is better than half of one.
 */
const SENTENCE_END = /(?<!(?<!\p{L})(?!(?<=(?:^|[.!?:]["'”’)\]]*\s))(?:No|Yes)[.!?])\p{Lu}\p{L}{0,3})[.!?]["'”’)\]]*(?=\s+["'“‘([]*\p{Lu})/gu;
/** A line that ends like this isn't wrapped, so what's under it stays on a line of its own. */
const LINE_END = /[.!?:：;]["'”’)\]]*$/u;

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
  /** Where what leads into the next item or row starts, the nearest such line, and whether one of its items or rows has come. */
  let [lead, near] = [0, 0];
  let isInList = false;
  let isAfterColon = false;
  /** From a line with a colon on, while every line is one sentence at most: a list without markers looks like that. */
  let isUnderColon = false;
  let at = 0;
  for (const { kind, lines } of raw) {
    const start = at;
    for (const line of lines) {
      file.lines.push({ start: at, end: at + line.length });
      at += line.length + 1;
    }
    const end = at - 1;
    const body = flat.slice(start, end);
    const isListed = kind === "item" || kind === "row";
    const hasColon = /[:：]$/u.test(body);
    if (isListed) {
      isInList = true;
    } else if (!isAfterColon && (hasColon || kind === "heading" || !(isInList || isUnderColon))) {
      // Any other line can be a page's footer in the middle of a list. What stands right under a colon is led into itself.
      near = start;
      if (!isUnderColon || kind === "heading") lead = start;
      isInList = false;
    }
    const words = start + (kind === "item" ? MARKER.exec(body)![0].length : 0);
    // A row's cells can hold sentences, and a piece of a row would lose its label. "4." in front of its clause is no sentence.
    const cuts = kind === "row" ? [] : [...body.matchAll(SENTENCE_END)].map((match) => start + match.index + match[0].length).filter((cut) => cut >= words);
    /** In a paragraph, everything after a line with a colon: a list whose bullets were lost, or one that never had any. */
    let colonLine: number | null = isUnderColon && kind === "text" ? lead : null;
    let nearest = near;
    let from = start;
    for (const to of [...cuts, end]) {
      const above = isListed ? { lead, near } : { lead: colonLine ?? from, near: colonLine === null ? from : nearest };
      file.segments.push({ start: from, end: to, body: Math.max(from, words), item: isListed ? start : from, ...above, isListed });
      if (kind === "text" && /[:：]$/mu.test(flat.slice(from, to))) {
        colonLine ??= from;
        nearest = from;
      }
      from = to + 1;
    }
    isAfterColon = hasColon;
    isUnderColon = hasColon || (kind === "text" && colonLine !== null && cuts.every((cut) => flat[cut] === "\n"));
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
