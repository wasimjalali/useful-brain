// Dictation clean-up: what people say aloud to a knowledge assistant, written as its documents write it. A pure
// function, kept conservative: each rule needs a word that says what the numbers are, and every other word comes back
// exactly as it was.
//   "section seven point three b"         ->  "section 7.3(b)"      (also "section 7.3b", as the speech model writes it)
//   "E R R seven seven zero two"          ->  "ERR-7702"         "sev one"        ->  "SEV-1"
//   "EX dash 2026 dash 0147"              ->  "EX-2026-0147"     "a P zero"       ->  "a P0"
//   "ticket four eight two one three"     ->  "ticket 48213"     (an "oh" between two digits is a zero)
//   "ninety nine point nine percent"      ->  "99.9%"
//   "two thousand five hundred dollars"   ->  "$2,500"
// Anything that could be part of a longer number, a range or plain prose stays as it was said: "five to ten percent",
// "ticket one two people", "an article two people wrote", "a few hundred dollars".

const DIGITS: Readonly<Record<string, number>> = {
  zero: 0,
  one: 1,
  two: 2,
  three: 3,
  four: 4,
  five: 5,
  six: 6,
  seven: 7,
  eight: 8,
  nine: 9,
};
const TEENS: Readonly<Record<string, number>> = {
  ten: 10,
  eleven: 11,
  twelve: 12,
  thirteen: 13,
  fourteen: 14,
  fifteen: 15,
  sixteen: 16,
  seventeen: 17,
  eighteen: 18,
  nineteen: 19,
};
const TENS: Readonly<Record<string, number>> = {
  twenty: 20,
  thirty: 30,
  forty: 40,
  fifty: 50,
  sixty: 60,
  seventy: 70,
  eighty: 80,
  ninety: 90,
};
const SCALES: Readonly<Record<string, number>> = { thousand: 1e3, million: 1e6, billion: 1e9 };

/** One word: the whitespace before it, then its opening punctuation, its text and its closing punctuation. */
type Word = { gap: string; lead: string; core: string; trail: string };

const SHAPE = /^([("'“‘[]*)([\s\S]*?)([.,;:!?)"'”’\]]*)$/;

function split(text: string): Word[] {
  const words: Word[] = [];
  for (const [, gap, token] of text.matchAll(/(\s*)(\S+)/g)) {
    const [, lead, core, trail] = SHAPE.exec(token)!;
    words.push({ gap, lead, core, trail });
  }
  return words;
}

const low = (word: Word | undefined): string => word?.core.toLowerCase() ?? "";
const own = <T>(table: Readonly<Record<string, T>>, key: string): T | undefined =>
  Object.hasOwn(table, key) ? table[key] : undefined;

/** Whether word `i` was said right after the one before it: one plain space and no punctuation between them. */
const follows = (words: readonly Word[], i: number): boolean =>
  i > 0 && i < words.length && words[i].gap === " " && words[i].lead === "" && words[i - 1].trail === "";

/** Whether a word could be part of a number said aloud (its hyphenated forms too: "twenty-one", "four-teen"). */
function numberish(word: Word | undefined): boolean {
  const [head, ...rest] = low(word).split("-");
  return (
    /^\d/.test(head) ||
    [DIGITS, TEENS, TENS, SCALES].some((table) => Object.hasOwn(table, head)) ||
    ["hundred", "oh", "double", "triple"].includes(head) ||
    (rest.length > 0 && numberish({ gap: "", lead: "", core: rest.join("-"), trail: "" }) && head in DIGITS)
  );
}
/** Whether the number that ends before `next` goes on: then it isn't the whole number. */
const goesOn = (words: readonly Word[], next: number): boolean => follows(words, next) && numberish(words[next]);

type Replaced = { count: number; text: string; trail?: string };

/** Runs one rule over the words: `rule` answers what words `i` to `i + count` become, or null to leave word `i` alone. */
function pass(words: readonly Word[], rule: (words: readonly Word[], i: number) => Replaced | null): Word[] {
  const out: Word[] = [];
  for (let i = 0; i < words.length;) {
    const found = rule(words, i);
    if (found) {
      const last = words[i + found.count - 1];
      out.push({ ...words[i], core: found.text, trail: found.trail ?? last.trail });
      i += found.count;
    } else {
      out.push(words[i]);
      i += 1;
    }
  }
  return out;
}

// ---------- numbers ----------

/** A number below 100 at `i`: "seven", "twelve", "twenty five", "twenty-five". */
function belowHundred(words: readonly Word[], i: number): { value: number; next: number } | null {
  const word = low(words[i]);
  const small = own(DIGITS, word) ?? own(TEENS, word);
  if (small !== undefined) return { value: small, next: i + 1 };
  const [tens, unit, ...more] = word.split("-");
  const base = own(TENS, tens);
  if (base === undefined || more.length > 0) return null;
  if (unit !== undefined) return own(DIGITS, unit) ? { value: base + DIGITS[unit], next: i + 1 } : null;
  const after = follows(words, i + 1) ? own(DIGITS, low(words[i + 1])) : undefined;
  return after ? { value: base + after, next: i + 2 } : { value: base, next: i + 1 };
}

/** A number below 1,000: "three hundred and five". */
function belowThousand(words: readonly Word[], i: number): { value: number; next: number } | null {
  const first = belowHundred(words, i);
  if (
    !first ||
    first.value === 0 ||
    first.value > 9 ||
    !follows(words, first.next) ||
    low(words[first.next]) !== "hundred"
  )
    return first;
  const value = first.value * 100;
  let next = first.next + 1;
  if (follows(words, next) && low(words[next]) === "and" && follows(words, next + 1)) next += 1;
  const rest = follows(words, next) ? belowHundred(words, next) : null;
  return rest && rest.value > 0 ? { value: value + rest.value, next: rest.next } : { value, next: first.next + 1 };
}

/** The digits said one at a time from `i`: "nine", "one two", "09". */
function decimals(words: readonly Word[], i: number): { digits: string; next: number } | null {
  let digits = "";
  let next = i;
  while (follows(words, next)) {
    const word = low(words[next]);
    const said = /^\d+$/.test(word) ? word : own(DIGITS, word)?.toString();
    if (said === undefined) break;
    digits += said;
    next += 1;
  }
  return digits === "" ? null : { digits, next };
}

const NUMERAL = /^(?:\d{1,3}(?:,\d{3})+|\d+)(?:\.\d+)?$/;

/** The whole number at `i`, in words or figures, written in figures. `value` is null when a scale stays a word. */
function numberAt(words: readonly Word[], i: number): { text: string; next: number } | null {
  let text: string;
  let next: number;
  if (NUMERAL.test(words[i].core)) {
    text = words[i].core;
    next = i + 1;
  } else {
    let total = 0;
    let scale = Infinity;
    let at = i;
    for (;;) {
      const part = belowThousand(words, at);
      if (!part) break;
      const by = follows(words, part.next) ? own(SCALES, low(words[part.next])) : undefined;
      if (by !== undefined && by >= scale) return null;
      total += part.value * (by ?? 1);
      at = by === undefined ? part.next : part.next + 1;
      if (by === undefined) break;
      scale = by;
      if (!follows(words, at)) break;
      const and = low(words[at]) === "and" ? 1 : 0;
      if (!follows(words, at + and) || !belowThousand(words, at + and)) break;
      at += and;
    }
    if (at === i) return null;
    text = total.toLocaleString("en-US");
    next = at;
    if (follows(words, next) && low(words[next]) === "point") {
      const rest = decimals(words, next + 1);
      if (!rest) return null;
      text = `${text}.${rest.digits}`;
      next = rest.next;
    }
    // A round million reads better as a word: "$2 million".
    const round = /^(\d{1,3}),000,000$/.exec(text);
    if (round) text = `${round[1]} million`;
  }
  if (follows(words, next) && ["million", "billion"].includes(low(words[next])) && !text.endsWith("million")) {
    text = `${text} ${low(words[next])}`;
    next += 1;
  }
  return goesOn(words, next) ? null : { text, next };
}

/** Whether another number leads up to the one at `i`: "five to ten", "one or two", "two, three", "hundred and fifty". */
function continues(words: readonly Word[], i: number): boolean {
  if (i > 0 && numberish(words[i - 1])) return true;
  return i > 1 && ["to", "or", "and", "through", "by", "point"].includes(low(words[i - 1])) && numberish(words[i - 2]);
}

// ---------- digits said one at a time ----------

/** The run of digits from `i`, spoken or written, as one string. "Oh" is a zero only between two others. */
function digitRun(words: readonly Word[], i: number): { digits: string; count: number; next: number } | null {
  let digits = "";
  let next = i;
  for (; follows(words, next); next += 1) {
    const word = low(words[next]);
    const digit = own(DIGITS, word);
    if (digit !== undefined) digits += digit;
    else if (/^\d+$/.test(word)) digits += word;
    else if (
      word === "oh" &&
      next > i &&
      follows(words, next + 1) &&
      (own(DIGITS, low(words[next + 1])) !== undefined || /^(?:oh|\d+)$/.test(low(words[next + 1])))
    )
      digits += "0";
    else break;
  }
  if (digits === "" || goesOn(words, next)) return null;
  // "One, two, three" is a list, not one number.
  if (words[next - 1].trail.startsWith(",") && numberish(words[next])) return null;
  return { digits, count: next - i, next };
}

const DASH = new Set(["dash", "hyphen"]);
/** Codes our documents write with a hyphen, and how many digits each has. */
const CODES: Readonly<Record<string, { least: number; most: number; anyCase: boolean }>> = {
  ERR: { least: 3, most: 6, anyCase: true },
  // Capitals only: "Inc" and "esc" are words.
  INC: { least: 5, most: 7, anyCase: false },
  ESC: { least: 1, most: 1, anyCase: false },
  SEV: { least: 1, most: 1, anyCase: true },
};

/** The letters at `i`: a word in capitals ("ERR"), or 2 to 5 said one at a time ("E R R", "E.R.R."). */
function lettersAt(words: readonly Word[], i: number): { letters: string; next: number; spelled: boolean } | null {
  const { core } = words[i];
  if (/^[A-Za-z]{2,5}$/.test(core)) return { letters: core, next: i + 1, spelled: false };
  if (/^(?:[A-Za-z]\.){1,4}[A-Za-z]$/.test(core)) {
    // The last letter's full stop was read as punctuation.
    return { letters: core.replaceAll(".", "").toUpperCase(), next: i + 1, spelled: true };
  }
  let letters = "";
  let next = i;
  while (/^[A-Z]$/.test(words[next]?.core ?? "") && (next === i || follows(words, next))) {
    letters += words[next].core;
    next += 1;
  }
  return letters.length >= 2 && letters.length <= 5 ? { letters, next, spelled: true } : null;
}

/** "ERR 7702", "E R R seven seven zero two", "sev one", and any code whose dashes were said: "EX dash 2026 dash 0147". */
function code(words: readonly Word[], i: number): Replaced | null {
  if (i > 0 && follows(words, i) && /^[A-Z]$/.test(words[i - 1].core)) return null;
  const head = lettersAt(words, i);
  if (!head) return null;
  // The full stop that ends "E.R.R." isn't the end of a sentence.
  const said =
    head.spelled && words[head.next - 1].trail === "."
      ? words.map((w, at) => (at === head.next - 1 ? { ...w, trail: "" } : w))
      : words;
  const known = own(CODES, head.letters.toUpperCase());
  const dashed = follows(said, head.next) && DASH.has(low(said[head.next]));
  if (known && (known.anyCase || head.letters === head.letters.toUpperCase())) {
    const run = digitRun(said, head.next + (dashed ? 1 : 0));
    if (run && run.digits.length >= known.least && run.digits.length <= known.most) {
      return { count: run.next - i, text: `${head.letters.toUpperCase()}-${run.digits}` };
    }
  }
  if (!dashed || head.letters !== head.letters.toUpperCase()) return null;
  const parts = [head.letters];
  let next = head.next;
  while (follows(said, next) && DASH.has(low(said[next])) && follows(said, next + 1)) {
    const run = digitRun(said, next + 1);
    const letters = run ? null : lettersAt(said, next + 1);
    if (run) {
      parts.push(run.digits);
      next = run.next;
    } else if (letters && letters.letters === letters.letters.toUpperCase()) {
      parts.push(letters.letters);
      next = letters.next;
    } else return null;
  }
  return parts.length > 1 ? { count: next - i, text: parts.join("-") } : null;
}

/** "ERR7702", as the speech model can write it. Runs last: by then an amount after it ("$12") isn't a number going on. */
function gluedCode(words: readonly Word[], i: number): Replaced | null {
  const [, letters, digits] = /^([A-Za-z]{3})(\d+)$/.exec(words[i].core) ?? [];
  const known = letters && own(CODES, letters.toUpperCase());
  if (!known || !(known.anyCase || letters === letters.toUpperCase())) return null;
  if (digits.length < known.least || digits.length > known.most || goesOn(words, i + 1)) return null;
  return { count: 1, text: `${letters.toUpperCase()}-${digits}` };
}

const PRIORITIES: Readonly<Record<string, string>> = {
  zero: "0",
  oh: "0",
  one: "1",
  two: "2",
  three: "3",
  0: "0",
  1: "1",
  2: "2",
  3: "3",
};

/** "P zero", "p 1", "P-2". */
function priority(words: readonly Word[], i: number): Replaced | null {
  const { core } = words[i];
  if (/^P-[0-3]$/i.test(core)) return { count: 1, text: `P${core[2]}` };
  if (!/^p$/i.test(core) || (follows(words, i) && /^[A-Z]$/.test(words[i - 1].core))) return null;
  const level = follows(words, i + 1) ? own(PRIORITIES, low(words[i + 1])) : undefined;
  return level === undefined || goesOn(words, i + 2) ? null : { count: 2, text: `P${level}` };
}

const SECTION = /^(?:section|clause|article|paragraph|appendix|annex|schedule)$/;

/** The speech model's own "7.3b", "7.3-b", "7.3.b" and "three-b": a number and its letter in one word. */
const GLUED = /^(\d+(?:\.\d+)*)[-.]?([A-Za-z])$|^([A-Za-z-]+)-([A-Za-z])$/;
/** Could be a size or a time: "a section 1.5x longer", "paragraph 2.5g of sugar", "schedule 9.30a". */
const isUnit = (letter: string, name: string) => /[ghklmsx]/i.test(letter) || (name === "schedule" && /[ap]/i.test(letter));

/** "section seven point three b", "clause 6.4 c", "section 7 (b)", "section 7.3b". */
function section(words: readonly Word[], i: number): Replaced | null {
  if (!SECTION.test(low(words[i])) || !follows(words, i + 1)) return null;
  const parts: string[] = [];
  let next = i + 1;
  let spoken = false;
  for (;;) {
    const [, figures, after, said, afterSaid] = GLUED.exec(words[next].core) ?? [];
    const last = figures ?? (said && belowHundred([{ ...words[next], core: said }], 0)?.value);
    if (last !== undefined) {
      const letter = after ?? afterSaid;
      const number = [...parts, last].join(".");
      // "Section 7b" can be a section's own number (7A comes after 7), so only a dotted one is taken apart.
      if (!number.includes(".") || isUnit(letter, low(words[i]))) return null;
      return { count: next + 1 - i, text: `${words[i].core} ${number}(${letter.toLowerCase()})` };
    }
    if (/^\d+(?:\.\d+)*$/.test(words[next].core)) {
      parts.push(words[next].core);
      next += 1;
    } else {
      const number = belowHundred(words, next);
      if (!number) return null;
      parts.push(String(number.value));
      next = number.next;
      spoken = true;
    }
    if (!follows(words, next) || !["point", "dot"].includes(low(words[next])) || !follows(words, next + 1)) break;
    if (!numberish(words[next + 1])) return null;
    next += 1;
  }
  if (goesOn(words, next)) return null;
  const number = `${words[i].core} ${parts.join(".")}`;
  const letter = words[next];
  // "Article 6 G D P R" is an article of the GDPR, not 6(g).
  const spelled = follows(words, next + 1) && /^[A-Z]$/.test(words[next + 1].core);
  if (letter?.gap === " " && words[next - 1].trail === "" && /^[A-Za-z]$/.test(letter.core) && !spelled) {
    if (letter.lead === "(" && letter.trail.startsWith(")")) {
      return { count: next + 1 - i, text: `${number}(${letter.core.toLowerCase()})`, trail: letter.trail.slice(1) };
    }
    // "a" and "I" are words too: they're the letter only where the phrase ends.
    const ends = letter.trail !== "" || next + 1 === words.length;
    if (letter.lead === "" && (ends || !/^[ai]$/i.test(letter.core))) {
      return { count: next + 1 - i, text: `${number}(${letter.core.toLowerCase()})` };
    }
  }
  // "An article two people wrote": one number word alone is a section only where the phrase ends, and never "one".
  const ends = words[next - 1].trail !== "" || next === words.length;
  if (parts.length === 1 && spoken && (!ends || parts[0] === "1")) return null;
  return spoken || parts.length > 1 ? { count: next - i, text: number } : null;
}

const ID_WORDS = new Set(["number", "ticket", "incident", "invoice", "case", "request", "code", "error", "id"]);
const GROUP_WORDS = new Set(["ticket", "incident", "invoice", "case", "request"]);
const MIN_ID_DIGITS = 3;
const MIN_GROUP_DIGITS = 4;

/** Groups that read as a date (2026-12-05, 05-12-26), a year and month, a fiscal year (2025-26) or a phone number. */
function dateOrPhone(groups: readonly string[]): boolean {
  const lengths = groups.map((group) => group.length).join(",");
  if (["3,4", "3,3,4", "1,3,3,4"].includes(lengths)) return true;
  const [a, b, c] = groups.map(Number);
  if (lengths === "4,2") return a >= 1900 && a <= 2099 && ((b >= 1 && b <= 12) || b === (a + 1) % 100);
  const monthDay = (x: number, y: number) => x >= 1 && y >= 1 && x <= 31 && y <= 31 && (x <= 12 || y <= 12);
  return /^(?:4,[12],[12]|[12],[12],[24])$/.test(lengths) && (groups[0].length === 4 ? monthDay(b, c) : monthDay(a, b));
}

/** A spoken id: "ticket four eight two one three", "hash 104-42", "ticket number 9-1-2-3-4". */
function id(words: readonly Word[], i: number): Replaced | null {
  const name = low(words[i]);
  const hash = name === "hash";
  if ((!hash && !ID_WORDS.has(name)) || !follows(words, i + 1)) return null;
  const written = (digits: string) => (hash ? `#${digits}` : `${words[i].core} ${digits}`);
  const { core } = words[i + 1];
  if (/^\d{1,6}(?:-\d{1,6})+$/.test(core)) {
    const groups = core.split("-");
    const digits = groups.join("");
    const named =
      hash || GROUP_WORDS.has(name) || (name === "number" && follows(words, i) && GROUP_WORDS.has(low(words[i - 1])));
    // "Invoice 50-100": two groups that go up are a range.
    const range = !hash && groups.length === 2 && groups[1][0] !== "0" && Number(groups[1]) > Number(groups[0]);
    if (!named || range || digits.length < MIN_GROUP_DIGITS || dateOrPhone(groups) || goesOn(words, i + 2)) return null;
    return { count: 2, text: written(digits) };
  }
  const run = digitRun(words, i + 1);
  // Figures already written stay as they are, spaces included.
  if (!run || run.count < MIN_ID_DIGITS || words.slice(i + 1, run.next).some((word) => /\d/.test(word.core)))
    return null;
  return { count: run.next - i, text: written(run.digits) };
}

const CURRENCIES: Readonly<Record<string, string>> = { dollar: "$", dollars: "$", euro: "€", euros: "€" };

/** "five hundred dollars", "twelve dollars and fifty cents", "1.5 million euros". */
function money(words: readonly Word[], i: number): Replaced | null {
  if (!numberish(words[i]) || continues(words, i)) return null;
  const amount = numberAt(words, i);
  if (!amount || !follows(words, amount.next)) return null;
  const sign = own(CURRENCIES, low(words[amount.next]));
  const next = amount.next + 1;
  if (!sign || goesOn(words, next)) return null;
  if (follows(words, next) && low(words[next]) === "and" && follows(words, next + 1)) {
    const cents = numberAt(words, next + 1);
    if (cents && follows(words, cents.next) && /^cents?$/.test(low(words[cents.next]))) {
      if (!/^\d{1,2}$/.test(cents.text) || !/^[\d,]+$/.test(amount.text)) return null;
      return { count: cents.next + 1 - i, text: `${sign}${amount.text}.${cents.text.padStart(2, "0")}` };
    }
  }
  return { count: next - i, text: `${sign}${amount.text}` };
}

/** "ninety nine point nine percent", "10 per cent". */
function percent(words: readonly Word[], i: number): Replaced | null {
  if (!numberish(words[i]) || continues(words, i)) return null;
  const amount = numberAt(words, i);
  if (!amount || /[a-z]/.test(amount.text) || !follows(words, amount.next)) return null;
  const word = low(words[amount.next]);
  if (word === "percent") return { count: amount.next + 1 - i, text: `${amount.text}%` };
  const split = word === "per" && follows(words, amount.next + 1) && low(words[amount.next + 1]) === "cent";
  return split ? { count: amount.next + 2 - i, text: `${amount.text}%` } : null;
}

export function cleanDictation(text: string): string {
  const end = /\s*$/.exec(text)![0];
  const words = [code, priority, section, id, money, percent, gluedCode].reduce<Word[]>(pass, split(text));
  return words.map(({ gap, lead, core, trail }) => gap + lead + core + trail).join("") + end;
}
