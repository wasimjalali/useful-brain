// Citation chips and highlighted spans inside Markdown. Their places are character offsets into the raw text (where an
// answer's [n] marker stood, the sentence a citation relied on), and Markdown has to be parsed before anything can be
// drawn. So the places go into the text as private-use characters before parsing, and `rehypeMarks` turns them into
// elements after: a highlight that crosses bold text, cells or lines still marks every piece of text inside it.
// Pure, structural types only (the tree is hast), so a test can load it.

const CITE = "\uE000";
const OPEN = "\uE002";
const CLOSE = "\uE003";
const END = "\uE001";
const SENTINEL = /[\uE000-\uE003]/g;
const TOKEN = /\uE000(\d+)\uE001|\uE002(\d+)\uE001|\uE003/g;

export type TextMark =
  /** A citation chip at `at`. */
  | { kind: "cite"; at: number; n: number }
  /** A highlighted span; `id` picks how it draws (MarkRenderers.highlight). */
  | { kind: "highlight"; start: number; end: number; id: number };

/**
 * Lines that are structure, not text: a mark placed on one would break it (a blank line, a table's delimiter row, a
 * fence, a rule, a setext underline, a link reference definition) or an HTML block's first line.
 */
const STRUCTURE = new RegExp(
  [
    /^(?:\|?\s*:?-+:?\s*(?:\|\s*:?-+:?\s*)*\|?|`{3,}.*|~{3,}.*|(?:[-*_]\s*){3,}|=+)?$/.source,
    // A link reference definition, also inside a quote or a list item.
    /^[ \t]*(?:>[ \t]?)*[ \t]*(?:(?:[-*+]|\d{1,9}[.)])[ \t]+(?:>[ \t]?)*)*\[[^\]]+\]:.*$/.source,
  ].join("|"),
);
/** An HTML block's first line: a mark before it would make it a paragraph. Indented 4 or more, it's code. */
const HTML_BLOCK = /^[ \t]{0,3}<(?:[a-zA-Z][a-zA-Z0-9-]*(?:[\s/>]|$)|\/[a-zA-Z]|[!?])/;
/** What opens a line before its text: indentation, quote marks, list items (nested on one line, a task box, a quote), a heading, a table's pipe. */
const LINE_PREFIX = /^[ \t]*(?:>[ \t]?)*[ \t]*(?:(?:[-*+]|\d{1,9}[.)])(?:[ \t]+|$)(?:\[[ xX]\][ \t]+)?(?:>[ \t]?)*)*(?:#{1,6}(?:[ \t]+|$)|\|[ \t]*)?/;
/** A line's quote marks: a setext underline or a delimiter row behind them is structure all the same. */
const QUOTE = /^[ \t]*(?:>[ \t]?)+/;
/** A table's delimiter row, read without its quote marks and surrounding spaces; one with no `|` or `:` is a rule. */
const DELIMITER_ROW = /^(?=.*[|:])\|?\s*:?-+:?\s*(?:\|\s*:?-+:?\s*)*\|?$/;
/** A list item's first line, and a line indented as code. */
const LIST_ITEM = /^[ \t>]*(?:[-*+]|\d{1,9}[.)])(?:[ \t]|$)/;
const INDENTED = /^(?: {4}| {0,3}\t)/;
/** A heading's opening, after any quote marks, up to and including the space after its hashes. */
const HEADING_OPEN = /^(?:>[ \t]?)*[ \t]*#{1,6}[ \t]/;
const FENCE = /^[ \t>]*(?:(?:[-*+]|\d{1,9}[.)])[ \t]+(?:>[ \t>]*)?)*(`{3,}(?=[^`]*$)|~{3,})/;
const isSpace = (char: string | undefined) => char === " " || char === "\t";
/**
 * A structure line, tested without its surrounding spaces: patterns that read them next to other spaces would
 * backtrack over a long run of them, once per space.
 */
const isStructure = (content: string) => STRUCTURE.test(content.replace(QUOTE, "").trim()) || HTML_BLOCK.test(content);
/**
 * How many characters a heading's optional closing hashes take at the end of the line (with the spaces around them),
 * or 0. Scanned back from the end: a regex for it backtracks over long runs of spaces.
 */
function headingClose(content: string): number {
  const indent = content.length - content.trimStart().length;
  const open = HEADING_OPEN.exec(content.slice(indent));
  if (!open) {
    return 0;
  }
  let end = content.length;
  while (end > 0 && isSpace(content[end - 1])) end -= 1;
  let hashes = end;
  while (hashes > 0 && content[hashes - 1] === "#") hashes -= 1;
  let start = hashes;
  while (start > 0 && isSpace(content[start - 1])) start -= 1;
  // Closing hashes need a space before them, past the opening hashes' own space.
  return hashes < end && start < hashes && start >= indent + open[0].length ? content.length - start : 0;
}
/** Everything before a line's own text: indentation, quote marks and list markers. */
const ITEM_OPENING = /^[ \t>]*(?:(?:[-*+]|\d{1,9}[.)])[ \t]+(?:>[ \t>]*)?)*/;
/** How many columns a line's opening takes: a tab goes on to the next stop of four. */
const columnsOf = (opening: string) => [...opening].reduce((column, char) => (char === "\t" ? column + 4 - (column % 4) : column + 1), 0);
const CLOSING_FENCE = /^[ \t>]*(?:`{3,}|~{3,})[ \t]*$/;

/**
 * Spans a mark can't sit inside, each kind found on its own (they may overlap): a link's address and title
 * (`](...)`), a reference label (`][ref]`), an autolink, a bare web address, an entity.
 */
const ATOM_KINDS = [
  /\]\((?:[^()\n]|\([^()\n]*\))*\)/g,
  /\]\[[^\]\n]*\]/g,
  /<[a-z][a-z0-9+.-]*:[^<>\s]*>/gi,
  /&#?[a-z0-9]+;/gi,
];
/**
 * A bare web address. GFM reads one up to the next space (`|` and `<` too), except in a table, where `|` ends the
 * cell; so a mark anywhere in it or right after it joins the link.
 */
const BARE_URL = /(?:https?:\/\/|www\.)\S*/gi;
/** A link reference definition's label, and a bracketed label that may use one (`[label]`, a shortcut reference). */
const DEFINITION = /^[ \t>]*\[([^\]\n]+)\]:/gm;
const BRACKETED = /\[([^[\]\n]+)\]/g;
const label = (value: string) => value.trim().replace(/\s+/g, " ").toLowerCase();
/** Delimiter runs a mark can't split: `**` opens bold only as one run. */
const DELIMITERS = "*_~`";
/** A character reference that would decode to a mark's character, written as U+FFFD instead (same length). */
const HEX_REFERENCE = /&#([xX])(0*)[eE]00[0-3];/g;
const DECIMAL_REFERENCE = /&#(0*)5734[4-7];/g;

type Span = readonly [start: number, end: number];
const spansOf = (text: string, pattern: RegExp): Span[] =>
  [...text.matchAll(pattern)].map((match) => [match.index, match.index + match[0].length]);

/** Where each of `kinds` matches; a `<` a backslash escapes opens no autolink. */
const kindSpans = (text: string, kinds: readonly RegExp[]): Span[] =>
  kinds.flatMap((kind) => spansOf(text, kind)).filter(([start]) => text[start] !== "<" || !escaped(text, start));

/** Spans in start order, with how far the spans up to each one reach: what `firstReaching` searches. */
interface Spans {
  spans: readonly Span[];
  reach: readonly number[];
}
function indexed(spans: readonly Span[]): Spans {
  let far = 0;
  return { spans, reach: spans.map(([, end]) => (far = Math.max(far, end))) };
}
/** The first span that ends at or after `end` (none before it does); the number of spans if none does. */
function firstReaching({ reach }: Spans, end: number): number {
  let low = 0;
  let high = reach.length;
  while (low < high) {
    const middle = (low + high) >> 1;
    if (reach[middle] < end) low = middle + 1;
    else high = middle;
  }
  return low;
}
/** The first span `pos` is strictly inside, if any. */
function around(all: Spans, pos: number): Span | undefined {
  const span = all.spans[firstReaching(all, pos + 1)];
  return span && span[0] < pos ? span : undefined;
}

/** The text's atoms, in order: the fixed kinds, plus a shortcut reference whose label is defined (a mark would undefine it). */
function atomsOf(text: string, urls: readonly Span[]): Span[] {
  const atoms = [...kindSpans(text, ATOM_KINDS), ...urls];
  const defined = new Set([...text.matchAll(DEFINITION)].map((definition) => label(definition[1])));
  for (const bracketed of defined.size > 0 ? text.matchAll(BRACKETED) : []) {
    if (defined.has(label(bracketed[1]))) atoms.push([bracketed.index, bracketed.index + bracketed[0].length]);
  }
  return atoms.sort((a, b) => a[0] - b[0]);
}

/** Whether the character at `i` is escaped: an odd number of backslashes right before it. */
function escaped(text: string, i: number): boolean {
  let count = 0;
  while (text[i - 1 - count] === "\\") count += 1;
  return count % 2 === 1;
}

/** The nearest place at or after `pos` that splits no syntax: out of an atom, a delimiter run, an escape. */
function settle(text: string, atoms: Spans, pos: number): number {
  for (let before = -1; before !== pos; ) {
    before = pos;
    // Spans that end at or before `pos` can't move it.
    for (let i = firstReaching(atoms, pos + 1); i < atoms.spans.length; i += 1) {
      const [start, end] = atoms.spans[i];
      if (start >= pos) break;
      if (pos < end) pos = end;
    }
    while (pos > 0 && pos < text.length && DELIMITERS.includes(text[pos]) && text[pos - 1] === text[pos]) pos += 1;
    if (pos < text.length && escaped(text, pos)) pos += 1;
  }
  // Between an image's `!` and its `[`: before the `!`, so the picture stays a picture (an escaped `\!` is text).
  if (pos > 0 && text[pos - 1] === "!" && text[pos] === "[" && !escaped(text, pos - 1)) pos -= 1;
  return pos;
}

/**
 * `*`, `_` and `~` runs open or close emphasis by what touches them (CommonMark's flanking rules), and a mark reads as
 * a letter. So a mark goes only where every run beside it can still open and close just as before: a start moves on
 * and an end moves back until it is there (never splitting a run). A run character a backslash escapes is text.
 */
const RUNS = "*_~";
const SPACE = " \t";
const isRun = (text: string, i: number) => i >= 0 && i < text.length && RUNS.includes(text[i]) && !escaped(text, i);
const inside = (atoms: readonly Span[], i: number) => atoms.some(([start, end]) => start < i && i < end);
const WHITESPACE = /\s/;
const PUNCTUATION = /[\p{P}\p{S}]/u;
const LETTER = "a";
/** Whether a run of `char` between `before` and `after` can open and close emphasis (CommonMark 6.2). */
function roles(char: string, before: string, after: string): string {
  const left = !WHITESPACE.test(after) && (!PUNCTUATION.test(after) || WHITESPACE.test(before) || PUNCTUATION.test(before));
  const right = !WHITESPACE.test(before) && (!PUNCTUATION.test(before) || WHITESPACE.test(after) || PUNCTUATION.test(after));
  const opens = char === "_" ? left && (!right || PUNCTUATION.test(before)) : left;
  const closes = char === "_" ? right && (!left || PUNCTUATION.test(after)) : right;
  return `${opens}${closes}`;
}
/**
 * Whether a mark at `pos` leaves the syntax beside it as it was: it splits no delimiter run, escape or image's `![`,
 * and each emphasis run beside it keeps its roles.
 */
function fits(text: string, pos: number): boolean {
  if (pos > 0 && DELIMITERS.includes(text[pos]) && text[pos - 1] === text[pos]) return false;
  if (escaped(text, pos) || (text[pos - 1] === "!" && text[pos] === "[" && !escaped(text, pos - 1))) return false;
  const runEdge = (from: number, step: number) => {
    let at = from;
    while (isRun(text, at + step) && text[at + step] === text[from]) at += step;
    return at;
  };
  if (isRun(text, pos - 1)) {
    const before = text[runEdge(pos - 1, -1) - 1] ?? "\n";
    if (roles(text[pos - 1], before, text[pos] ?? "\n") !== roles(text[pos - 1], before, LETTER)) return false;
  }
  if (isRun(text, pos)) {
    const after = text[runEdge(pos, 1) + 1] ?? "\n";
    if (roles(text[pos], text[pos - 1] ?? "\n", after) !== roles(text[pos], LETTER, after)) return false;
  }
  return true;
}

function lineAt(text: string, pos: number): { start: number; end: number } {
  const start = pos === 0 ? 0 : text.lastIndexOf("\n", pos - 1) + 1;
  const newline = text.indexOf("\n", start);
  return { start, end: newline < 0 ? text.length : newline };
}

/**
 * The starts of the lines of code, where a mark would be lost: a fenced block, its fences included, and an indented
 * one. In a list, indented lines are taken for the item's own text, and a fence left open ends with its item.
 */
function codeLines(text: string): Set<number> {
  const code = new Set<number>();
  let list = false;
  let blank = true;
  let indented = false;
  let open: { char: string; length: number; item: number } | null = null;
  /** The columns the text of each list item the line may be in starts at, outermost first. */
  let items: number[] = [];
  let start = 0;
  for (const line of text.split("\n")) {
    const fence = FENCE.exec(line);
    const own = columnsOf(/^[ \t>]*/.exec(line)![0]);
    if (open && line.replace(QUOTE, "").trim() && own < open.item) open = null;
    if (!open && line.replace(QUOTE, "").trim()) {
      items = items.filter((column) => column <= own);
      if (LIST_ITEM.test(line)) items.push(columnsOf(ITEM_OPENING.exec(line)![0]));
    }
    if (LIST_ITEM.test(line)) list = true;
    else if (blank && /^\S/.test(line)) list = false;
    // Indented code starts after a blank line and goes on while the lines stay indented.
    indented = !list && INDENTED.test(line) && line.trim() !== "" && (indented || blank);
    blank = !line.trim();
    if (open || fence || indented) code.add(start);
    if (!open && fence) open = { char: fence[1][0], length: fence[1].length, item: items.at(-1) ?? 0 };
    else if (open && fence && fence[1][0] === open.char && fence[1].length >= open.length && CLOSING_FENCE.test(line)) open = null;
    start += line.length + 1;
  }
  return code;
}

/** The starts of the lines of the paragraphs that hold a table. */
function tableLines(text: string): Set<number> {
  const table = new Set<number>();
  let block: number[] = [];
  let delimited = false;
  let start = 0;
  for (const line of [...text.split("\n"), ""]) {
    const content = line.replace(QUOTE, "").trim();
    if (content) {
      block.push(start);
      delimited ||= DELIMITER_ROW.test(content);
    } else {
      if (delimited) for (const at of block) table.add(at);
      block = [];
      delimited = false;
    }
    start += line.length + 1;
  }
  return table;
}

/** A table row: its pipes and cell padding are syntax, and a mark among them would move text between cells. */
const isRow = (line: string) => line.includes("|");
const isCellGap = (text: string, i: number) => text[i] === " " || text[i] === "\t" || (text[i] === "|" && !escaped(text, i));

interface Layout {
  text: string;
  atoms: Spans;
  urls: Spans;
  code: Set<number>;
}
/** The bare web address `pos` is inside or right after, if any. */
function urlAt(urls: Spans, pos: number): Span | undefined {
  const url = urls.spans[firstReaching(urls, pos)];
  return url && url[0] <= pos ? url : undefined;
}

/** Where a line's text ends: before its trailing spaces (a mark after them would keep them) and closing hashes. */
const textEnd = (content: string) => content.slice(0, content.length - headingClose(content)).trimEnd().length;

/**
 * Where a mark that starts at `pos` can start: on text, never on a blank, structure or code line, never inside a
 * line's opening syntax or touching a run's outside, and in a table row on a cell's text (a line with no text left goes
 * on to the next).
 */
function startAt({ text, atoms, urls, code }: Layout, pos: number): number | null {
  for (;;) {
    const line = lineAt(text, pos);
    const content = text.slice(line.start, line.end);
    if (!isStructure(content) && !code.has(line.start)) {
      const opening = line.start + (LINE_PREFIX.exec(content)?.[0].length ?? 0);
      pos = Math.max(pos, opening);
      const row = isRow(content);
      for (let before = -1; before !== pos; ) {
        before = pos;
        while (pos < line.end && !fits(text, pos)) pos += 1;
        if (row) while (pos < line.end && isCellGap(text, pos)) pos += 1;
        // After a bare web address: past the spaces that end it.
        const url = urlAt(urls, pos);
        if (url) for (pos = url[1]; pos < line.end && SPACE.includes(text[pos]); ) pos += 1;
        // Still against its end (no space after it): one on, so the mark doesn't join it.
        if (url && pos === url[1] && pos < line.end) pos += 1;
        const atom = around(atoms, pos);
        if (atom) pos = atom[1];
      }
      // Some of this line's text after `pos` (not only its end, its trailing spaces or closing hashes): here.
      if (pos < line.start + textEnd(content)) return pos;
    }
    if (line.end + 1 >= text.length) return null;
    pos = line.end + 1;
  }
}

/**
 * Where a mark that ends at `pos` can end: after text, never on a blank, structure or code line, never inside a
 * line's opening syntax or a heading's closing hashes or touching a run's outside, and in a table row right after a
 * cell's text (a line with no text before it goes back to the line before).
 */
function endAt({ text, atoms, urls, code }: Layout, pos: number): number | null {
  // An end just past a newline belongs to the line before it.
  if (pos > 0 && text[pos - 1] === "\n") pos -= 1;
  for (;;) {
    const line = lineAt(text, pos);
    const content = text.slice(line.start, line.end);
    if (!isStructure(content) && !code.has(line.start)) {
      pos = Math.min(pos, line.start + textEnd(content));
      const row = isRow(content);
      for (let before = -1; before !== pos; ) {
        before = pos;
        while (pos > line.start && !fits(text, pos)) pos -= 1;
        if (row) while (pos > line.start && isCellGap(text, pos - 1)) pos -= 1;
        // In or right after a bare web address: before it, and before the spaces that start it.
        const url = urlAt(urls, pos);
        if (url) for (pos = url[0]; pos > line.start && SPACE.includes(text[pos - 1]); ) pos -= 1;
        // Still against its start (no space before it): one back, so the mark can't make or unmake the link.
        if (url && pos === url[0] && pos > line.start) pos -= 1;
        const atom = around(atoms, pos);
        if (atom) pos = atom[0];
      }
      // Some of this line's text before `pos` (past its opening syntax): here.
      if (pos > line.start + (LINE_PREFIX.exec(content)?.[0].length ?? 0)) return pos;
    }
    if (line.start === 0) return null;
    pos = line.start - 1;
  }
}

/**
 * The text with its marks written in. Highlights are kept in order: one that starts inside an earlier one starts
 * where that one ends. One with no text of its own left (inside an earlier one, or on syntax only) becomes an empty
 * highlight where it would start, so its chip and place still show. A chip goes after the words before it, or before
 * the first words when none come before. A mark character already in the text, or a character reference that would
 * decode to one, is replaced one for one (so offsets hold) and shows as U+FFFD: text can't forge a chip or highlight.
 */
export function encodeMarks(raw: string, marks: readonly TextMark[]): string {
  const text = raw
    .replace(SENTINEL, "\uFFFD")
    .replace(HEX_REFERENCE, (_, x: string, zeros: string) => `&#${x}${zeros}FFFD;`)
    .replace(DECIMAL_REFERENCE, (_, zeros: string) => `&#${zeros}65533;`);
  // A web address inside a link's target or an autolink is part of that, not a bare one: those are blanked first.
  // Unless it starts inside an address (`https://a[1](…)`): then GFM reads no link there.
  const blanked = text.split("");
  const inAddress = new Uint8Array(text.length);
  for (const [start, end] of spansOf(text, BARE_URL)) inAddress.fill(1, start + 1, end);
  for (const [start, end] of kindSpans(text, ATOM_KINDS.slice(0, 3))) {
    if (!inAddress[start]) blanked.fill(" ", start, end);
  }
  const table = tableLines(text);
  const urls = spansOf(blanked.join(""), BARE_URL).map(([start, end]): Span => {
    const pipe = table.has(lineAt(text, start).start) ? text.slice(start, end).indexOf("|") : -1;
    return [start, pipe < 0 ? end : start + pipe];
  });
  const atoms = atomsOf(text, urls);
  const layout: Layout = { text, atoms: indexed(atoms), urls: indexed(urls), code: codeLines(text) };
  const at = (pos: number) => settle(text, layout.atoms, Math.min(text.length, Math.max(0, pos)));
  // Inserted back to front; at one place a close comes first, then chips, then opens (each in the order given).
  const inserts: Array<{ at: number; order: number; value: string }> = [];
  const insert = (place: number, order: number, value: string) => inserts.push({ at: place, order, value });
  let lastEnd: number | null = null;
  const highlights = marks
    .filter((mark): mark is Extract<TextMark, { kind: "highlight" }> => mark.kind === "highlight")
    .sort((a, b) => a.start - b.start);
  for (const mark of highlights) {
    const start = startAt(layout, at(Math.max(mark.start, lastEnd ?? 0)));
    const end = endAt(layout, at(mark.end));
    if (start !== null && end !== null && end > start) {
      lastEnd = end;
      insert(start, 2, `${OPEN}${mark.id}${END}`);
      insert(end, 0, CLOSE);
      continue;
    }
    const empty = start ?? (end === null ? lastEnd : Math.max(end, lastEnd ?? end));
    if (empty !== null) insert(empty, 2, `${OPEN}${mark.id}${END}${CLOSE}`);
  }
  for (const mark of marks) {
    if (mark.kind !== "cite") continue;
    const place = mark.at <= 0 ? null : endAt(layout, at(mark.at));
    const chip = place ?? startAt(layout, at(mark.at));
    if (chip !== null) insert(chip, 1, `${CITE}${mark.n}${END}`);
  }
  const ordered = inserts.map((entry, seq) => ({ ...entry, seq })).sort((a, b) => b.at - a.at || b.order - a.order || b.seq - a.seq);
  let out = text;
  for (const entry of ordered) out = out.slice(0, entry.at) + entry.value + out.slice(entry.at);
  return out;
}

/** How many characters of an encoded text show: its marks count for none. */
export function visibleLength(source: string): number {
  return source.replace(TOKEN, "").replace(SENTINEL, "").length;
}

/**
 * The first `shown` visible characters of an encoded text, marks whole: a chip shows once the words before it have,
 * as the old paragraph renderer showed it.
 */
export function revealPrefix(source: string, shown: number): string {
  const at = new RegExp(TOKEN.source, "y");
  let count = 0;
  let i = 0;
  while (i < source.length) {
    at.lastIndex = i;
    const token = at.exec(source);
    if (token) {
      i += token[0].length;
      continue;
    }
    if (count >= shown) break;
    count += 1;
    i += 1;
  }
  return source.slice(0, i);
}

interface HastNode {
  type: string;
  value?: string;
  tagName?: string;
  properties?: Record<string, unknown>;
  children?: HastNode[];
}

const span = (properties: Record<string, unknown>, children: HastNode[] = []): HastNode => ({
  type: "element",
  tagName: "span",
  properties,
  children,
});

/** Elements whose own text a trailing chip can follow, as the last words of the text. */
const TEXT_BLOCKS = new Set(["p", "li", "td", "th", "h1", "h2", "h3", "h4", "h5", "h6"]);

const isCite = (node: HastNode) => node.properties?.dataMark === "cite";

/** How many chips of a run are held to the word before them. Later ones can wrap, so a long run fits a phone. */
const HELD_CHIPS = 4;

/** The spaces before a held chip move into its span, which never wraps: it stays with the word before it. */
function holdChips(children: HastNode[]): HastNode[] {
  let run = 0;
  children.forEach((child, index) => {
    if (!isCite(child)) {
      if (child.type !== "text" || child.value?.trim()) run = 0;
      return;
    }
    run += 1;
    if (run > HELD_CHIPS) {
      child.properties!.dataFree = true;
      return;
    }
    const before = children[index - 1];
    if (before?.type !== "text") return;
    const words = before.value ?? "";
    // Scanned back from the end: a regex for it backtracks over long runs of spaces.
    let start = words.length;
    while (start > 0 && isSpace(words[start - 1])) start -= 1;
    if (start === words.length) return;
    children[index - 1] = { type: "text", value: words.slice(0, start) };
    child.children = [{ type: "text", value: words.slice(start) }];
  });
  return children;
}

/**
 * Turns the written-in marks into `span` elements: `data-mark="cite"` with `data-n`, and `data-mark="highlight"` with
 * `data-id` around each piece of text inside a highlight (`data-first` on its first piece, an empty one if it has no
 * text). Whitespace between table rows or list items is never wrapped (a span is not allowed there). `trailing` chips
 * go after the last block's text.
 * Runs after the sanitizer (which would drop the data attributes); strips a mark from any property it landed in.
 */
export function rehypeMarks({ trailing = [] }: { trailing?: readonly number[] } = {}) {
  return (tree: HastNode) => {
    let open: number | null = null;
    let first = false;
    let lastBlock: HastNode | null = null;
    const pieces = (value: string): HastNode[] => {
      const out: HastNode[] = [];
      const text = (piece: string) => {
        const clean = piece.replace(SENTINEL, "");
        if (!clean) return;
        if (open === null || !clean.trim()) {
          out.push({ type: "text", value: clean });
          return;
        }
        out.push(span({ dataMark: "highlight", dataId: open, ...(first ? { dataFirst: true } : {}) }, [{ type: "text", value: clean }]));
        first = false;
      };
      let cursor = 0;
      for (const token of value.matchAll(TOKEN)) {
        text(value.slice(cursor, token.index));
        cursor = token.index + token[0].length;
        if (token[1] !== undefined) out.push(span({ dataMark: "cite", dataN: Number(token[1]) }));
        else if (token[2] !== undefined) {
          open = Number(token[2]);
          first = true;
        } else {
          // A highlight with no text of its own still shows where it is: an empty first piece.
          if (open !== null && first) out.push(span({ dataMark: "highlight", dataId: open, dataFirst: true }));
          open = null;
        }
      }
      text(value.slice(cursor));
      return out;
    };
    const walk = (node: HastNode) => {
      if (node.properties) {
        for (const [key, value] of Object.entries(node.properties)) {
          if (typeof value === "string") node.properties[key] = value.replace(TOKEN, "").replace(SENTINEL, "");
        }
      }
      if (node.type === "element" && TEXT_BLOCKS.has(node.tagName ?? "")) lastBlock = node;
      if (!node.children) return;
      node.children = holdChips(
        node.children.flatMap((child) => {
          if (child.type === "text") return pieces(child.value ?? "");
          walk(child);
          return [child];
        }),
      );
    };
    walk(tree);
    if (trailing.length === 0) return;
    const space = { type: "text", value: " " };
    const chips = trailing.flatMap((n, i) =>
      i < HELD_CHIPS ? [span({ dataMark: "cite", dataN: n }, [space])] : [space, span({ dataMark: "cite", dataN: n, dataFree: true })],
    );
    const target = lastBlock as HastNode | null;
    if (target) target.children = [...(target.children ?? []), ...chips];
    else tree.children = [...(tree.children ?? []), { type: "element", tagName: "p", properties: {}, children: [span({ dataMark: "cite", dataN: trailing[0] }), ...chips.slice(1)] }];
  };
}
