import { blank, blanksIn } from "./blanks";

const NUMBER_WORDS = [
  "zero", "one", "two", "three", "four", "five", "six", "seven", "eight", "nine", "ten", "eleven", "twelve",
];

/** "1,500.00" and "1500" are one figure, and so are "two" and "2". */
function figureOf(token: string): string {
  const word = NUMBER_WORDS.indexOf(token.toLowerCase());
  if (word !== -1) {
    return String(word);
  }
  const plain = token.replace(/,/g, "");
  return plain.includes(".") ? plain.replace(/0+$/, "").replace(/\.$/, "") : plain.replace(/^0+(?=\d)/, "");
}

/** Digits, or a number written as a word. "One" and "zero" are left out: "one of the managers" states no figure. */
const FIGURE = new RegExp(`\\d+(?:,\\d{3})*(?:\\.\\d+)?|\\b(?:${NUMBER_WORDS.slice(2).join("|")})\\b`, "gi");

export function figuresIn(text: string): Set<string> {
  const figures = new Set([...text.matchAll(FIGURE)].map((match) => figureOf(match[0])));
  // A source's "one" and "zero" still back a draft's 1 and 0.
  for (const match of text.matchAll(/\b(?:zero|one)\b/gi)) {
    figures.add(figureOf(match[0]));
  }
  return figures;
}

/** The text with every figure its sources don't state turned into a blank. Figures inside a blank are left alone. */
export function blankUnbackedFigures(text: string, sources: string[]): string {
  const backed = figuresIn(sources.join("\n"));
  const blanks = blanksIn(text);
  // The whole amount goes: "$1,200" and "30%" don't leave their sign behind.
  return text.replace(new RegExp(`[$€£]?\\s?(${FIGURE.source})(?:\\s?%)?`, "gi"), (match, figure: string, offset: number) => {
    if (blanks.some(({ start, end }) => offset >= start && offset < end) || backed.has(figureOf(figure))) {
      return match;
    }
    return `${/^\s/.test(match) ? " " : ""}${blank("figure")}`;
  });
}
