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

/** Lines that are structure, not text: a mark placed on one would break it (a table's delimiter row, a fence, a rule). */
const STRUCTURE = /^\s*(?:\|?\s*:?-+:?\s*(?:\|\s*:?-+:?\s*)*\|?|`{3,}.*|~{3,}.*|(?:[-*_]\s*){3,})?\s*$/;
/** What opens a line before its text: indentation, quote marks, a list item (and its task box), a heading, a table's pipe. */
const LINE_PREFIX = /^[ \t]*(?:>[ \t]?)*[ \t]*(?:(?:[-*+]|\d{1,9}[.)])[ \t]+(?:\[[ xX]\][ \t]+)?)?(?:#{1,6}[ \t]+|\|[ \t]*)?/;

/** Spans a mark can't sit inside: a link's address (`](...)`), an autolink, a bare web address, an entity. */
const ATOMS = /\]\([^)\s]*\)|<[a-z][a-z0-9+.-]*:[^>\s]*>|https?:\/\/[^\s<>|]+|&#?[a-z0-9]+;/gi;
/** Delimiter runs a mark can't split: `**` opens bold only as one run. */
const DELIMITERS = "*_~`";

/** The nearest place at or after `pos` that splits no syntax: out of an address or entity, a delimiter run, an escape. */
function settle(text: string, pos: number): number {
  for (const atom of text.matchAll(ATOMS)) {
    if (atom.index >= pos) break;
    if (pos < atom.index + atom[0].length) pos = atom.index + atom[0].length;
  }
  while (pos > 0 && pos < text.length && DELIMITERS.includes(text[pos]) && text[pos - 1] === text[pos]) pos += 1;
  if (pos > 0 && pos < text.length && text[pos - 1] === "\\") pos += 1;
  return pos;
}

function lineAt(text: string, pos: number): { start: number; end: number } {
  const start = text.lastIndexOf("\n", pos - 1) + 1;
  const newline = text.indexOf("\n", start);
  return { start, end: newline < 0 ? text.length : newline };
}

/** A table row: its pipes and cell padding are syntax, and a mark among them would move text between cells. */
const isRow = (line: string) => line.includes("|");
const CELL_GAP = " \t|";

/**
 * Where a mark that starts at `pos` can start: on text, never on a blank or structure line, never inside a line's
 * opening syntax, and in a table row on a cell's text (a row with none left goes on to the next line).
 */
function startAt(text: string, pos: number): number | null {
  for (;;) {
    const line = lineAt(text, pos);
    const content = text.slice(line.start, line.end);
    const next = line.end + 1;
    if (STRUCTURE.test(content)) {
      if (next >= text.length) return null;
      pos = next;
      continue;
    }
    pos = Math.max(pos, line.start + (LINE_PREFIX.exec(content)?.[0].length ?? 0));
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
 * Where a mark that ends at `pos` can end: after text, never on a blank or structure line, never inside a line's
 * opening syntax, and in a table row right after a cell's text (a row with none before it goes back to the line before).
 */
function endAt(text: string, pos: number): number | null {
  // An end just past a newline belongs to the line before it.
  if (pos > 0 && text[pos - 1] === "\n") pos -= 1;
  for (;;) {
    const line = lineAt(text, pos);
    const content = text.slice(line.start, line.end);
    if (STRUCTURE.test(content)) {
      if (line.start === 0) return null;
      pos = line.start - 1;
      continue;
    }
    pos = Math.max(pos, line.start + (LINE_PREFIX.exec(content)?.[0].length ?? 0));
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
 * The text with its marks written in. Highlights are kept in order and never overlap (a later one that starts inside
 * an earlier one is left out); one that has no text left once moved off a line's syntax is left out too, and so is a
 * chip in a text with no words to follow. A private-use
 * character already in the text is replaced (one for one, so offsets hold) and shows as U+FFFD.
 */
export function encodeMarks(raw: string, marks: readonly TextMark[]): string {
  const text = raw.replace(SENTINEL, "\uFFFD");
  const inserts: Array<{ at: number; order: number; value: string }> = [];
  let lastEnd = -1;
  const highlights = marks
    .filter((mark): mark is Extract<TextMark, { kind: "highlight" }> => mark.kind === "highlight")
    .map((mark) => ({ ...mark, start: Math.max(0, mark.start), end: Math.min(text.length, mark.end) }))
    .sort((a, b) => a.start - b.start);
  for (const mark of highlights) {
    const placed = startAt(text, settle(text, mark.start));
    const start = placed === null ? null : settle(text, placed);
    const end = endAt(text, settle(text, mark.end));
    if (start === null || end === null || end <= start || start < lastEnd) continue;
    lastEnd = end;
    inserts.push({ at: start, order: 2, value: `${OPEN}${mark.id}${END}` }, { at: end, order: 0, value: CLOSE });
  }
  for (const mark of marks) {
    if (mark.kind !== "cite") continue;
    // A chip follows the words before it: never on a blank or structure line, never after a table row's last pipe.
    const at = Math.min(text.length, Math.max(0, mark.at));
    const placed = at === 0 ? startAt(text, 0) : endAt(text, settle(text, at));
    if (placed !== null) inserts.push({ at: placed, order: 1, value: `${CITE}${mark.n}${END}` });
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
