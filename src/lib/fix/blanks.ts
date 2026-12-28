/**
 * A fact the documents don't state, marked in a draft for a person to fill in: "[Fill in: number of weeks]". A model or a
 * person also writes it in any case, without the colon, with nothing after it, with extra or non-breaking spaces, over two
 * lines or with a bracket inside. Without a colon, a Markdown link's text and a reference definition are no blank.
 */
const SPACE = String.raw`(?:[^\S\n]|\n(?![^\S\n]*\n))`;
const BRACKETED = String.raw`\[[^[\]\n]*\]`;
const BLANK = new RegExp(
  String.raw`\[${SPACE}*fill(?:${SPACE}|-)*in(?![\p{L}\p{N}])((?:[^[\]\n]|\n(?![^\S\n]*\n)|${BRACKETED})*)\]`,
  "giu",
);
const COLON = /^\s*[:–—-]/;
/**
 * What a link points at, unlike a note such as "(TBD)", "(n/a)" or "(9.30am)": a web or mail address, an anchor, a path
 * from "/", "./" or "../", or a file with an extension.
 */
const ADDRESS = String.raw`(?:https?:|mailto:|#|\.{0,2}\/|[^\s()]*\.[a-z][a-z0-9]{0,4}(?=[\s)#?]|$))`;
const TARGET = new RegExp(String.raw`^\(${ADDRESS}`, "i");
/** What follows a reference definition's "[name]". */
const DEFINITION = String.raw`:[ \t]*<?${ADDRESS}`;

/** `what` is what's missing, as written, or "" when it doesn't say. */
export type Blank = { start: number; end: number; text: string; what: string };

export function blanksIn(text: string): Blank[] {
  return [...text.matchAll(BLANK)].flatMap((match) => {
    const [found, body] = match;
    const start = match.index;
    const end = start + found.length;
    if (!COLON.test(body) && isLink(text, start, end)) {
      return [];
    }
    return [{ start, end, text: found, what: body.replace(COLON, "").trim() }];
  });
}

function isLink(text: string, start: number, end: number): boolean {
  const after = text.slice(end);
  const definition = /(?:^|\n) {0,3}$/.test(text.slice(0, start)) && new RegExp(`^${DEFINITION}`, "i").test(after);
  if (definition || TARGET.test(after)) {
    return true;
  }
  // "[text][ref]", "[text][]" and "[text]" are links only when the text defines the reference.
  const ref = /^\[([^[\]\n]*)\]/.exec(after)?.[1];
  const name = ref || text.slice(start + 1, end - 1);
  return !/^\d{1,2}$/.test(name) && defines(text, name);
}

function defines(text: string, name: string): boolean {
  const escaped = name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  return new RegExp(`(?:^|\\n) {0,3}\\[${escaped}\\]${DEFINITION}`, "i").test(text);
}

/** The blanks in `text` that `before` didn't already have, matched one for one: a second copy of one is new. */
export function newBlanks(text: string, before: string): Blank[] {
  const had = blanksIn(before).map((found) => found.text);
  return blanksIn(text).filter((found) => {
    const at = had.indexOf(found.text);
    if (at !== -1) {
      had.splice(at, 1);
    }
    return at === -1;
  });
}

export const blank = (what: string) => `[Fill in: ${what}]`;

export const withoutBlanks = (text: string) =>
  blanksIn(text).reduceRight((rest, { start, end }) => `${rest.slice(0, start)} ${rest.slice(end)}`, text);
