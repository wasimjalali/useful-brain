/** A fact the documents don't state, marked in a draft for a person to fill in: "[Fill in: number of weeks]". */
const BLANK = /\[Fill in: [^[\]\n]{1,160}\]/g;

export type Blank = { start: number; end: number; text: string };

export function blanksIn(text: string): Blank[] {
  return [...text.matchAll(BLANK)].map((match) => ({ start: match.index, end: match.index + match[0].length, text: match[0] }));
}

export const blank = (what: string) => `[Fill in: ${what}]`;

export const withoutBlanks = (text: string) => text.replace(BLANK, " ");
