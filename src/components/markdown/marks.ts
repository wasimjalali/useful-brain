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
 * fence, a rule, a setext underline, a link reference definition).
 */
const STRUCTURE = /^\s*(?:\|?\s*:?-+:?\s*(?:\|\s*:?-+:?\s*)*\|?|`{3,}.*|~{3,}.*|(?:[-*_]\s*){3,}|=+|\[[^\]]+\]:.*)?\s*$/;
/** What opens a line before its text: indentation, quote marks, list items (nested on one line, a task box), a heading, a table's pipe. */
const LINE_PREFIX = /^[ \t]*(?:>[ \t]?)*[ \t]*(?:(?:[-*+]|\d{1,9}[.)])(?:[ \t]+|$)(?:\[[ xX]\][ \t]+)?)*(?:#{1,6}[ \t]+|\|[ \t]*)?/;
/** A heading's optional closing hashes, which are syntax after its text. */
const HEADING_CLOSE = /^[ \t]*(?:>[ \t]?)*[ \t]*#{1,6}[ \t].*?([ \t]+#+[ \t]*)$/;
const FENCE = /^[ \t>]*(`{3,}|~{3,})/;
const CLOSING_FENCE = /^[ \t>]*(?:`{3,}|~{3,})[ \t]*$/;

/** Spans a mark can't sit inside: a link's address (`](...)`) or reference label (`][ref]`), an autolink, a bare web address, an entity. */
const ATOMS = /\]\([^)\s]*\)|\]\[[^\]]*\]|<[a-z][a-z0-9+.-]*:[^>\s]*>|https?:\/\/[^\s<>|]+|&#?[a-z0-9]+;/gi;
/** Delimiter runs a mark can't split: `**` opens bold only as one run. */
const DELIMITERS = "*_~`";
/** A character reference that would decode to a mark's character, written as U+FFFD instead (same length). */
const HEX_REFERENCE = /&#([xX])(0*)[eE]00[0-3];/g;
const DECIMAL_REFERENCE = /&#(0*)5734[4-7];/g;

/** The nearest place at or after `pos` that splits no syntax: out of an address or entity, a delimiter run, an escape. */
function settle(text: string, pos: number): number {
  for (const atom of text.matchAll(ATOMS)) {
    if (atom.index >= pos) break;
    if (pos < atom.index + atom[0].length) pos = atom.index + atom[0].length;
  }
  while (pos > 0 && pos < text.length && DELIMITERS.includes(text[pos]) && text[pos - 1] === text[pos]) pos += 1;
  if (pos > 0 && pos < text.length && text[pos - 1] === "\\") pos += 1;
  // Between an image's `!` and its `[`: before the `!`, so the picture stays a picture.
  if (pos > 0 && text[pos - 1] === "!" && text[pos] === "[") pos -= 1;
  return pos;
}

/**
 * `_` emphasis only opens after a space or punctuation and only closes before one, and a mark reads as a letter. So a
 * mark never touches the outside of a `_` run: a start moves past a run it would precede, and off the spaces after a
 * run it would follow; an end or chip moves back before a run it would follow, and onto the spaces before a run it
 * would precede.
 */
const SPACE = " \t";
function startClearOfUnderscores(text: string, pos: number): number {
  while (pos < text.length && text[pos] === "_") pos += 1;
  if (pos > 0 && text[pos - 1] === "_") while (pos < text.length && SPACE.includes(text[pos])) pos += 1;
  return pos;
}
function endClearOfUnderscores(text: string, pos: number): number {
  while (pos > 0 && text[pos - 1] === "_") pos -= 1;
  if (text[pos] === "_") while (pos > 0 && SPACE.includes(text[pos - 1])) pos -= 1;
  return pos;
}

function lineAt(text: string, pos: number): { start: number; end: number } {
  const start = text.lastIndexOf("\n", pos - 1) + 1;
  const newline = text.indexOf("\n", start);
  return { start, end: newline < 0 ? text.length : newline };
}

/** The starts of the lines inside a fenced code block, its fences included: code, where a mark would be lost. */
function fencedLines(text: string): Set<number> {
  const fenced = new Set<number>();
  let open: { char: string; length: number } | null = null;
  let start = 0;
  for (const line of text.split("\n")) {
    const fence = FENCE.exec(line);
    if (open || fence) fenced.add(start);
    if (!open && fence) open = { char: fence[1][0], length: fence[1].length };
    else if (open && fence && fence[1][0] === open.char && fence[1].length >= open.length && CLOSING_FENCE.test(line)) open = null;
    start += line.length + 1;
  }
  return fenced;
}

/** A table row: its pipes and cell padding are syntax, and a mark among them would move text between cells. */
const isRow = (line: string) => line.includes("|");
const CELL_GAP = " \t|";

/**
 * Where a mark that starts at `pos` can start: on text, never on a blank, structure or code line, never inside a
 * line's opening syntax, and in a table row on a cell's text (a row with none left goes on to the next line).
 */
function startAt(text: string, fenced: Set<number>, pos: number): number | null {
  for (;;) {
    const line = lineAt(text, pos);
    const content = text.slice(line.start, line.end);
    const next = line.end + 1;
    if (STRUCTURE.test(content) || fenced.has(line.start)) {
      if (next >= text.length) return null;
      pos = next;
      continue;
    }
    pos = Math.max(pos, line.start + (LINE_PREFIX.exec(content)?.[0].length ?? 0));
    // Nothing of this line's text left after `pos` (its end, or a heading's closing hashes): the next line.
    if (pos >= line.end - (HEADING_CLOSE.exec(content)?.[1].length ?? 0)) {
      if (next >= text.length) return null;
      pos = next;
      continue;
    }
    if (isRow(content)) {
      while (pos < line.end && CELL_GAP.includes(text[pos])) pos += 1;
      if (pos === line.end) {
        if (next >= text.length) return null;
        pos = next;
        continue;
      }
    }
    return pos;
  }
}

/**
 * Where a mark that ends at `pos` can end: after text, never on a blank, structure or code line, never inside a
 * line's opening syntax or a heading's closing hashes, and in a table row right after a cell's text (a row with none
 * before it goes back to the line before).
 */
function endAt(text: string, fenced: Set<number>, pos: number): number | null {
  // An end just past a newline belongs to the line before it.
  if (pos > 0 && text[pos - 1] === "\n") pos -= 1;
  for (;;) {
    const line = lineAt(text, pos);
    const content = text.slice(line.start, line.end);
    if (STRUCTURE.test(content) || fenced.has(line.start)) {
      if (line.start === 0) return null;
      pos = line.start - 1;
      continue;
    }
    const prefix = LINE_PREFIX.exec(content)?.[0].length ?? 0;
    // A line that is all syntax (an empty list item) has no text to end after: the line before.
    if (prefix === content.length) {
      if (line.start === 0) return null;
      pos = line.start - 1;
      continue;
    }
    pos = Math.max(pos, line.start + prefix);
    const closing = HEADING_CLOSE.exec(content)?.[1].length ?? 0;
    pos = Math.min(pos, line.end - closing);
    if (isRow(content)) {
      while (pos > line.start && CELL_GAP.includes(text[pos - 1])) pos -= 1;
      if (pos === line.start) {
        if (line.start === 0) return null;
        pos = line.start - 1;
        continue;
      }
    }
    return pos;
  }
}

/**
 * The text with its marks written in. Highlights are kept in order: one that starts inside an earlier one starts
 * where that one ends (so each keeps its chip), and one with no text left once moved off syntax is left out, as is a
 * chip in a text with no words to follow. A mark character already in the text, or a character reference that would
 * decode to one, is replaced one for one (so offsets hold) and shows as U+FFFD: text can't forge a chip or highlight.
 */
export function encodeMarks(raw: string, marks: readonly TextMark[]): string {
  const text = raw
    .replace(SENTINEL, "\uFFFD")
    .replace(HEX_REFERENCE, (_, x: string, zeros: string) => `&#${x}${zeros}FFFD;`)
    .replace(DECIMAL_REFERENCE, (_, zeros: string) => `&#${zeros}65533;`);
  const fenced = fencedLines(text);
  const inserts: Array<{ at: number; order: number; value: string }> = [];
  let lastEnd = 0;
  const highlights = marks
    .filter((mark): mark is Extract<TextMark, { kind: "highlight" }> => mark.kind === "highlight")
    .map((mark) => ({ ...mark, start: Math.max(0, mark.start), end: Math.min(text.length, mark.end) }))
    .sort((a, b) => a.start - b.start);
  for (const mark of highlights) {
    const placed = startAt(text, fenced, settle(text, Math.max(mark.start, lastEnd)));
    const start = placed === null ? null : startClearOfUnderscores(text, settle(text, placed));
    const ended = endAt(text, fenced, settle(text, mark.end));
    const end = ended === null ? null : endClearOfUnderscores(text, ended);
    if (start === null || end === null || end <= start) continue;
    lastEnd = end;
    inserts.push({ at: start, order: 2, value: `${OPEN}${mark.id}${END}` }, { at: end, order: 0, value: CLOSE });
  }
  for (const mark of marks) {
    if (mark.kind !== "cite") continue;
    // A chip follows the words before it: never on a blank, structure or code line, never after a row's last pipe.
    const at = Math.min(text.length, Math.max(0, mark.at));
    const placed = at === 0 ? startAt(text, fenced, 0) : endAt(text, fenced, settle(text, at));
    if (placed !== null) {
      const where = at === 0 ? startClearOfUnderscores(text, placed) : endClearOfUnderscores(text, placed);
      inserts.push({ at: where, order: 1, value: `${CITE}${mark.n}${END}` });
    }
  }
  inserts.sort((a, b) => b.at - a.at || b.order - a.order);
  let out = text;
  for (const insert of inserts) out = out.slice(0, insert.at) + insert.value + out.slice(insert.at);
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

/**
 * Turns the written-in marks into `span` elements: `data-mark="cite"` with `data-n`, and `data-mark="highlight"` with
 * `data-id` around each piece of text inside a highlight (`data-first` on its first piece). Whitespace between table
 * rows or list items is never wrapped (a span is not allowed there). `trailing` chips go after the last block's text.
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
        } else open = null;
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
      node.children = node.children.flatMap((child) => {
        if (child.type === "text") return pieces(child.value ?? "");
        walk(child);
        return [child];
      });
    };
    walk(tree);
    if (trailing.length === 0) return;
    const chips = trailing.flatMap((n) => [{ type: "text", value: " " }, span({ dataMark: "cite", dataN: n })]);
    const target = lastBlock as HastNode | null;
    if (target) target.children = [...(target.children ?? []), ...chips];
    else tree.children = [...(tree.children ?? []), { type: "element", tagName: "p", properties: {}, children: chips.slice(1) }];
  };
}
