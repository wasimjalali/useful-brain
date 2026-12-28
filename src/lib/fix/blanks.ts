/**
 * A fact the documents don't state, marked in a draft for a person to fill in: "[Fill in: number of weeks]". A model or a
 * person also writes it in any case, without the colon or with nothing after it. Without a colon, one that opens a
 * Markdown link is a link's text and no blank. A citation label may stand inside.
 */
const BODY = String.raw`((?:[^[\]\n]|\[\d{1,2}\])*)\]`;
const BLANK = new RegExp(
  String.raw`\[[ \t]*fill[ \t-]?in(?![\p{L}\p{N}])(?:[ \t]*[:–—-]${BODY}|${BODY}(?!\(|\[(?!\d{1,2}\])))`,
  "giu",
);

/** `what` is what's missing, as written, or "" when it doesn't say. */
export type Blank = { start: number; end: number; text: string; what: string };

export function blanksIn(text: string): Blank[] {
  return [...text.matchAll(BLANK)].map((match) => ({
    start: match.index,
    end: match.index + match[0].length,
    text: match[0],
    what: (match[1] ?? match[2]).trim(),
  }));
}

export const blank = (what: string) => `[Fill in: ${what}]`;

export const withoutBlanks = (text: string) => text.replace(BLANK, " ");
