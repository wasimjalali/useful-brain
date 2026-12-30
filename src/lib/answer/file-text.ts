/** A person's own file cut into the pieces its quotes are shown as, and what leads into each piece (decision 0028). */

export type Range = { start: number; end: number };
/** What stands in front of a list item. One marker can be read two ways: "(i)" follows "(h)", or opens a list. */
type Marker = { bullet: string } | { readings: Array<{ style: string; at: number }> };
/** A paragraph, heading, list item or table row. */
type Block = Range & { indent: number; marker: Marker | null; isRow: boolean; isHeading: boolean; lastSegment: number };
/** A sentence, or a whole block that has none. `opens` and `closes`: it starts and ends where a line does. */
type Segment = Range & { block: number; body: number; opens: boolean; closes: boolean };
export type FileText = {
  /** The file with its wrapped lines joined: one space between words, one line per block. Every range points in here. */
  flat: string;
  blocks: Block[];
  segments: Segment[];
  /** The file's own lines. */
  lines: Range[];
};

/** A line that stands alone: a list item, a heading or a table row. */
const OWN_LINE = /^\s*(?:[-*+•]\s|\d{1,3}(?:\.\d+)*[.)]\s|\([a-z\d]{1,5}\)\s|(?:[a-z]|[ivx]{2,5})[.)]\s|#{1,6}\s)|\|/iu;
/** The end of a sentence. Not before a small letter or a figure, so "approx. 5" stays whole. */
const SENTENCE_END = /[.!?]["'”’)\]]*(?=\s+["'“‘([]*\p{Lu})/gu;
const MARKER = /^(?:([-*+•])|\(([a-z\d]{1,5})\)|(\d{1,3}(?:\.\d+)*|[a-z]|[ivx]{2,5})([.)]))(?:\s+|$)/iu;
const ROMAN = ["", "i", "ii", "iii", "iv", "v", "vi", "vii", "viii", "ix", "x", "xi", "xii", "xiii", "xiv", "xv", "xvi", "xvii", "xviii", "xix", "xx"];

/** How far back a list's start is looked for. Past it, the line right above is shown instead. */
const REACH = 200;
/** How many short lines without a marker can still be one list. */
const ENTRIES = 30;

function markerOf(text: string): Marker | null {
  const match = MARKER.exec(text);
  if (!match) return null;
  if (match[1]) return { bullet: match[1] };
  const label = (match[2] ?? match[3]).toLowerCase();
  const shape = match[2] ? "()" : match[4];
  const readings: Array<{ style: string; at: number }> = [];
  const figures = /^(\d+(?:\.\d+)*\.)?(\d+)$/.exec(label);
  if (figures) readings.push({ style: `${shape}${figures[1] ?? ""}1`, at: Number(figures[2]) });
  if (/^[a-z]$/.test(label)) readings.push({ style: `${shape}a`, at: label.charCodeAt(0) - 96 });
  if (ROMAN.indexOf(label) > 0) readings.push({ style: `${shape}i`, at: ROMAN.indexOf(label) });
  return readings.length > 0 ? { readings } : null;
}

export function readFileText(text: string): FileText {
  const raw: Array<{ lines: string[]; indent: number }> = [];
  let isOpen = false;
  for (const line of text.split("\n")) {
    const words = line.replace(/\s+/gu, " ").trim();
    if (words === "") {
      isOpen = false;
    } else if (!isOpen || OWN_LINE.test(line)) {
      raw.push({ lines: [words], indent: line.length - line.trimStart().length });
      // A row is its line alone. A list item can wrap.
      isOpen = !line.includes("|");
    } else {
      raw.at(-1)!.lines.push(words);
    }
  }
  const file: FileText = { flat: raw.map(({ lines }) => lines.join(" ")).join("\n"), blocks: [], segments: [], lines: [] };
  let at = 0;
  for (const [block, { lines, indent }] of raw.entries()) {
    const start = at;
    const [starts, ends] = [new Set<number>(), new Set<number>()];
    for (const line of lines) {
      file.lines.push({ start: at, end: at + line.length });
      starts.add(at);
      ends.add(at + line.length);
      at += line.length + 1;
    }
    const end = at - 1;
    const body = file.flat.slice(start, end);
    const isRow = body.includes("|");
    const isHeading = /^#{1,6}\s/.test(body);
    const marker = isRow || isHeading ? null : markerOf(body);
    const words = start + (marker ? MARKER.exec(body)![0].length : 0);
    // A row's cells can hold sentences, and a piece of a row would lose its label. "4." in front of its clause is no sentence.
    const cuts = isRow ? [] : [...body.matchAll(SENTENCE_END)].map((match) => start + match.index + match[0].length).filter((cut) => cut >= words);
    let from = start;
    for (const to of [...cuts, end]) {
      file.segments.push({ start: from, end: to, block, body: Math.max(from, words), opens: starts.has(from), closes: ends.has(to) });
      from = to + 1;
    }
    file.blocks.push({ start, end, indent, marker, isRow, isHeading, lastSegment: file.segments.length - 1 });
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

export const endsInColon = ({ flat }: FileText, { end }: Range) => /[:：]/u.test(flat[end - 1] ?? "");

/** `isGuess`: nothing tells whether it still leads in, so what stands between has to be shown with it. */
export type Lead = Range & { isGuess: boolean };
/** The blocks right above an item in its outline, the outermost first, and the one to go on from. */
type Above = { show: Array<{ block: number; isGuess: boolean }>; next: number };

/** The first item of a numbered or lettered list, going back one number at a time. */
function firstOf(file: FileText, from: number): number {
  const { blocks } = file;
  let first = from;
  let readings = (blocks[from].marker as { readings: Array<{ style: string; at: number }> }).readings;
  const floor = Math.max(0, from - REACH);
  for (;;) {
    let found: { block: number; reading: { style: string; at: number } } | null = null;
    // An indent that was kept tells two lists of one style apart.
    for (const sameIndent of [true, false]) {
      for (let at = first - 1; at >= floor && !found; at -= 1) {
        const { marker, indent } = blocks[at];
        if (!marker || !("readings" in marker) || (sameIndent && indent !== blocks[first].indent)) continue;
        const reading = marker.readings.find((one) => readings.some((mine) => mine.style === one.style && mine.at === one.at + 1));
        if (reading) found = { block: at, reading };
      }
    }
    // "(h) …:" right above "(i)" opens a list of its own. Without a colon it's the item before.
    const canOpen = readings.some(({ at }) => at === 1);
    if (!found || (canOpen && (found.block !== first - 1 || endsInColon(file, blocks[found.block])))) return first;
    first = found.block;
    readings = [found.reading];
  }
}

function aboveItem(file: FileText, item: number): Above | null {
  const { blocks } = file;
  const { marker, indent } = blocks[item];
  if (!marker) return null;
  const colon = (at: number) => endsInColon(file, blocks[at]);
  /** A paragraph or heading above a list, past any table, and the line with a colon above that. */
  const intro = (from: number): Above | null => {
    let at = from;
    while (at >= 0 && blocks[at].isRow) at -= 1;
    if (at < 0) return null;
    const show = [{ block: at, isGuess: false }];
    if (!blocks[at].marker && !colon(at) && at > 0 && !blocks[at - 1].marker && !blocks[at - 1].isRow && colon(at - 1)) {
      show.unshift({ block: at - 1, isGuess: false });
    }
    return { show, next: at };
  };
  if ("readings" in marker) return intro(firstOf(file, item) - 1);
  const isSameList = (at: number) => {
    const other = blocks[at];
    return other.marker !== null && "bullet" in other.marker && other.marker.bullet === marker.bullet && other.indent === indent;
  };
  let between: Above["show"] = [];
  for (let at = item - 1; at >= Math.max(0, item - REACH); at -= 1) {
    const block = blocks[at];
    if (block.isRow) continue;
    if (block.marker === null) {
      // A page number in the middle of a list, or the line that leads into its second half.
      if (!colon(at) && at > 0 && isSameList(at - 1)) {
        between = [{ block: at, isGuess: false }];
        continue;
      }
      const above = intro(at)!;
      return { show: [...above.show, ...between], next: at };
    }
    if (block.indent > indent) continue;
    // One of the same list ends in a colon where a file lost its indents: this may be its sub-list, or the item after it.
    if (isSameList(at) && !colon(at)) continue;
    return { show: [{ block: at, isGuess: isSameList(at) }, ...between], next: at };
  }
  return null;
}

/** The line that leads into a short line without a marker: a list whose bullets were lost, or one that never had any. */
function aboveEntry(file: FileText, segment: number): Lead | null {
  const { blocks, segments } = file;
  const isPlain = (at: number) => {
    const { marker, isRow, isHeading } = blocks[segments[at].block];
    return !marker && !isRow && !isHeading;
  };
  const isEntry = (at: number) => isPlain(at) && segments[at].opens && segments[at].closes;
  if (!isEntry(segment)) return null;
  for (let at = segment - 1; at >= Math.max(0, segment - ENTRIES) && isPlain(at) && segments[at].closes; at -= 1) {
    const { start, end } = segments[at];
    // The colon is no end of a sentence, so the line that leads in can be one with the first entry.
    for (let line = indexAt(file.lines, end - 1); line >= 0 && file.lines[line].start >= start; line -= 1) {
      if (endsInColon(file, file.lines[line])) return { ...file.lines[line], isGuess: true };
    }
    if (!isEntry(at)) return null;
  }
  return null;
}

/**
 * What has to be read before this sentence or item, the outermost first: "The supplier must not:" above "(a) accept
 * gifts". When it isn't clear which line leads in, more is shown rather than less.
 */
export function leadsInto(file: FileText, segment: number): Lead[] {
  const { blocks, segments } = file;
  let at = segments[segment].block;
  if (!blocks[at].marker) {
    const lead = aboveEntry(file, segment);
    return lead ? [lead] : [];
  }
  const leads: Lead[] = [];
  // Every step goes back in the file, so this ends. No outline is this deep.
  for (let level = 0; level < 8 && blocks[at].marker; level += 1) {
    const above = aboveItem(file, at);
    if (!above) break;
    leads.unshift(
      ...above.show.map(({ block, isGuess }) => {
        const { start, end } = blocks[block];
        // A page without blank lines is one block: its last sentence is the one that leads in.
        const last = segments[blocks[block].lastSegment];
        return { ...(end - start > 300 || endsInColon(file, last) ? { start: last.start, end: last.end } : { start, end }), isGuess };
      }),
    );
    at = above.next;
  }
  return leads;
}
