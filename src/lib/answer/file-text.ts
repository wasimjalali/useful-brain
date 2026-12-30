/** A person's own file cut into the pieces its quotes are shown as, and where a list item's quote starts (decision 0028). */

export type Range = { start: number; end: number };
/** A paragraph, heading, list item or table row. */
type Block = Range & { kind: "text" | "heading" | "item" | "row"; lastSegment: number };
/** A sentence, or a whole block that has none. `opens` and `closes`: it starts and ends where a line does. */
type Segment = Range & { block: number; body: number; opens: boolean; closes: boolean };
export type FileText = {
  /** The file with its wrapped lines joined and single spaces. Every range points in here. */
  flat: string;
  blocks: Block[];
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

function kindOf(line: string): Block["kind"] {
  if (line.includes("|")) return "row";
  if (/^#{1,6}\s/.test(line)) return "heading";
  return MARKER.test(line) ? "item" : "text";
}

export function readFileText(text: string): FileText {
  const raw: Array<{ kind: Block["kind"]; lines: string[] }> = [];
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
  const flat = raw.map(({ lines }) => lines.reduce((all, line) => `${all}${LINE_END.test(all) ? "\n" : " "}${line}`)).join("\n");
  const file: FileText = { flat, blocks: [], segments: [], lines: [] };
  let at = 0;
  for (const [block, { kind, lines }] of raw.entries()) {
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
      file.segments.push({ start: from, end: to, block, body: Math.max(from, words), opens: starts.has(from), closes: ends.has(to) });
      from = to + 1;
    }
    file.blocks.push({ start, end, kind, lastSegment: file.segments.length - 1 });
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

/**
 * Where a quote of this sentence or item starts, so what leads into it is read first: "The supplier must not:" above
 * "(b) share data". Everything from there on is shown, so a line that only might lead in does no harm. A start before
 * `floor` doesn't fit, and it's not looked for any further.
 */
export function leadStart(file: FileText, segment: number, floor: number): number {
  const { block } = file.segments[segment];
  return file.blocks[block].kind === "item" ? listStart(file, block, floor) : shortLinesStart(file, segment, floor);
}

/** The line with a colon above the whole list, also when a page number stands in it. Without one, the text right above. */
function listStart({ flat, blocks, segments }: FileText, item: number, floor: number): number {
  const hasColon = (at: number) => /[:：]/u.test(flat[blocks[at].end - 1]);
  const isText = (at: number) => blocks[at].kind === "text" || blocks[at].kind === "heading";
  let { start } = blocks[item];
  // Whether the start is an item, which can have a lead-in of its own.
  let isItem = true;
  for (let at = item - 1; at >= 0; at -= 1) {
    const block = blocks[at];
    const from = isText(at) && block.end - block.start > LONG_PARAGRAPH ? segments[block.lastSegment].start : block.start;
    if (from < floor || (isText(at) && hasColon(at))) return from;
    if (block.kind === "item" && hasColon(at)) {
      start = from;
      isItem = true;
    } else if (isText(at)) {
      if (isItem) start = from;
      isItem = false;
      if (at === 0 || (!hasColon(at - 1) && (block.kind === "heading" || isText(at - 1)))) return start;
    }
  }
  return start;
}

/** The same for short lines without a marker: a list whose bullets were lost, or one that never had any. */
function shortLinesStart({ flat, blocks, segments }: FileText, segment: number, floor: number): number {
  let { start } = segments[segment];
  const isShortLine = (at: number) => blocks[segments[at].block].kind === "text" && segments[at].opens && segments[at].closes;
  for (let at = segment; isShortLine(at) && at > 0 && segments[at].start >= floor; at -= 1) {
    const above = segments[at - 1];
    if (blocks[above.block].kind !== "text" || !above.closes) break;
    // A colon is no end of a sentence, so the line that leads in can be one with the first entry.
    if (/[:：]$/mu.test(flat.slice(above.start, above.end))) start = above.start;
  }
  return start;
}
