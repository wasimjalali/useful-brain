/** Spellings that say the same thing read alike, for today's side and every candidate's. Nothing here changes a figure. */
const UNITS = "zero one two three four five six seven eight nine ten eleven twelve thirteen fourteen fifteen sixteen seventeen eighteen nineteen".split(" ");
const TENS = "twenty thirty forty fifty sixty seventy eighty ninety".split(" ");
const NUMBER = new RegExp(`\\b(?:(${TENS.join("|")})(?:[- ](${UNITS.slice(1, 10).join("|")}))?|(${UNITS.join("|")}))\\b`, "gi");

/** "19 %" is "19%", "€ 80" is "€80", "32 GB" is "32GB", and "×4" and "x 4" are "x4". */
export const sameSpaces = (text: string) =>
  text
    .replace(/×/g, "x")
    .replace(/(\d)\s+(?=[%€$£](?!\s*\d)|(?:GB|MB|m|x)\b)/g, "$1")
    .replace(/([€$£]|\bx)\s+(?=\d)/g, "$1");

/** "Four weeks" is "4 weeks", "twenty-four" is "24". */
export const sameNumbers = (text: string) =>
  text.replace(NUMBER, (_all, ten?: string, unit?: string, small?: string) =>
    String(ten ? (TENS.indexOf(ten.toLowerCase()) + 2) * 10 + (unit ? UNITS.indexOf(unit.toLowerCase()) : 0) : UNITS.indexOf(small!.toLowerCase())),
  );

const AMOUNT = String.raw`\d[\d,]*(?:\.\d+)?`;
const before = (names: string) => new RegExp(String.raw`\b(?:${names})\s*(?=\d)`, "gi");
const after = (names: string) => new RegExp(String.raw`(?<![\d.,$€])(${AMOUNT})\s*(?:${names})(?![\p{L}\p{N}]|\s*\d)`, "giu");
/** For answers, which may put a fact in their own words: amounts, percentages and spans of time. */
export const sameMeaning = (text: string) =>
  sameSpaces(sameNumbers(text))
    .replace(after("canadian dollars|CAD"), "CA$$$1")
    .replace(before(String.raw`CAD|CA\$|C\$`), "CA$$")
    .replace(after("(?:US )?dollars|USD"), "$$$1")
    .replace(before(String.raw`USD|US\$`), "$$")
    .replace(after("euros?|EUR|€"), "€$1")
    .replace(before("EUR"), "€")
    .replace(/(\d)\s*(?:percent|per cent)\b/gi, "$1%")
    .replace(/(\d)[- ](minute|hour|day|week|month|year)\b/gi, "$1 $2s");
