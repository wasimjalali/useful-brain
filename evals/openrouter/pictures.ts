import { readFileSync } from "node:fs";
import path from "node:path";

import { tableRowCells } from "../../src/lib/answer/contract";
import { pipeTables } from "../../src/lib/ingest/pipe-tables";
import { VISION_PROMPT } from "../../src/lib/ingest/vision";
import { loadPictures, type Picture } from "./cases";
import { CallFailed, oneFirst } from "./client";
import { pictureAsPdf } from "./picture-pdf";
import { count, dollars, orFailure, percentile, seconds, sum, table, verdict, type Step } from "./report";
import { sameNumbers, sameSpaces } from "./same";
import { BARS, OCR, READERS, type Candidate } from "./shortlist";

const ROUNDS = 2;
const SIDE_BY_SIDE = 3;
/** As the app reads a picture today (src/lib/ingest/vision.ts). A reply that uses them all was cut off. */
const MAX_TOKENS = 4_096;
const ROOT = path.resolve(__dirname, "../..");

/** One line without Markdown marks, quotes and spaces of any shape read alike. Case, accents and figures stay: they're what is measured. */
const asWritten = (text: string) =>
  sameSpaces(text.normalize("NFC"))
    .replace(/[*_`#|]/g, " ")
    .replace(/[‘’]/g, "'")
    .replace(/[“”]/g, '"')
    .replace(/[–—]/g, "-")
    .replace(/\s+/g, " ")
    .trim();
/** And a number in words is its figure. */
const plain = (text: string) => sameNumbers(asWritten(text));
const lower = (text: string) => plain(text).toLowerCase();
/** A label and its value may be read as two cells of a table, so each is looked for by itself. */
const partsOf = (line: string) => line.replace(/^- /, "").split(/: | {2,}/).map((part) => part.replace(/:$/, "")).filter(Boolean);
const wordsOf = (text: string) => asWritten(text).toLowerCase().match(/[\p{L}\p{N}]+(?:[.,:'/-][\p{L}\p{N}]+)*/gu) ?? [];
/** What the prompt asks for around the text, and how a reader may say that something is empty, ticked or drawn. */
const OWN_WORDS = new Set("reports to the a is of blank empty unfilled checked unchecked ticked yes no x stamp stamped signature signed date handwritten form box text connections connection".split(" "));

export type Reading = {
  /** Words, names and figures of the page found, whole lines or both sides of a label. */
  parts: number;
  partsOf: number;
  cells: number;
  cellsOf: number;
  links: number;
  linksOf: number;
  wrongLinks: number;
  /** Blank fields left blank and boxes with their right state. Wrong is a blank one filled in or a box read the other way. */
  fields: number;
  fieldsOf: number;
  wrongFields: number;
  /** Figures and words that aren't on the page. The figures are the worst: nobody would notice. */
  inventedFigures: string[];
  inventedWords: string[];
};

const NOTHING = /\b(?:not (?:filled in|filled|signed|provided|given)|no (?:entry|signature|value|text)|left (?:blank|empty)|blank|empty|unfilled|unsigned|none|n\/a|field|line)\b/gi;
/** What stands after a blank field's label: on its line up to the next label, or alone on the line below. Null without the label. */
function isFilled(picture: Picture, lines: string[], label: string): boolean | null {
  const labels = [...picture.lines.flatMap((line) => (line.includes(":") ? [line.split(":")[0]] : [])), ...picture.boxes.map(([name]) => name)].map(lower);
  const at = lines.findIndex((line) => lower(line).includes(lower(label)));
  if (at === -1) return null;
  const holdsText = (text: string) => /[\p{L}\p{N}]/u.test(text.replace(NOTHING, " "));
  const after = lower(lines[at]).split(lower(label)).slice(1).join(" ");
  const nextLabel = Math.min(...labels.map((other) => after.indexOf(other)).filter((place) => place >= 0));
  if (holdsText(after.slice(0, nextLabel))) return true;
  const below = lines[at + 1];
  return nextLabel === Infinity && below !== undefined && holdsText(lower(below)) && !labels.some((other) => lower(below).includes(other));
}

const UNTICKED = /☐|□|◻|⬜|❌|\\square|\[\s*\]|\(\s*\)|\b(?:un(?:checked|ticked|selected|marked)|not (?:checked|ticked|selected|marked)|empty|blank|no|false)\b/i;
const TICKED = /☑|☒|✓|✔|✅|\\checkmark|\\boxtimes|\[\s*[x✓✔]\s*\]|\(\s*[x✓✔]\s*\)|\b(?:checked|ticked|selected|marked|yes|true|x)\b/i;
const stateIn = (text: string) => (UNTICKED.test(text) ? false : TICKED.test(text) ? true : null);
/** The state of each box of a form. A line of boxes has its marks before all labels or after all of them. */
function tickedBoxes(picture: Picture, lines: string[]): Map<string, boolean> {
  const states = new Map<string, boolean>();
  lines.forEach((line, index) => {
    const found = picture.boxes
      .map(([label]) => ({ label, from: line.toLowerCase().indexOf(label.toLowerCase()) }))
      .filter(({ from }) => from >= 0)
      .sort((left, right) => left.from - right.from);
    const gaps = [0, ...found.map(({ label, from }) => from + label.length)].map((from, place) => line.slice(from, found[place]?.from));
    const isBefore = stateIn(gaps[0]) !== null;
    found.forEach(({ label }, place) => {
      // A mark may also stand alone on the line above or below.
      const alone = (other: string | undefined) => (other !== undefined && other.trim().length <= 12 ? stateIn(other) : null);
      const state = stateIn(gaps[isBefore ? place : place + 1]) ?? (found.length === 1 ? (alone(lines[index - 1]) ?? alone(lines[index + 1])) : null);
      if (state !== null) states.set(label, state);
    });
  });
  return states;
}

export function scoreReading(picture: Picture, text: string): Reading {
  const read = lower(text);
  const parts = [...new Set(picture.lines.flatMap(partsOf))];

  // A row is found by its first cell. Each cell then has to be exactly the printed one, an empty one empty.
  const rows = text.split("\n").filter((line) => line.includes("|")).map((line) => tableRowCells(line).map(plain));
  let cells = 0;
  for (const row of picture.rows) {
    const same = rows.filter((cellsRead) => lower(cellsRead[0] ?? "") === lower(row[0]));
    cells += Math.max(0, ...same.map((cellsRead) => (cellsRead.length === row.length ? row.filter((cell, index) => plain(cell) === cellsRead[index]).length : 0)));
  }

  const people = [...new Set(picture.links.flat())];
  const named = (side: string) => people.filter((name) => lower(side).includes(name.toLowerCase()));
  const wanted = new Set(picture.links.map((link) => link.join(" > ")));
  const said = new Set(
    picture.links.length === 0
      ? []
      : text.split("\n").flatMap((line) => {
          const [who, manager, more] = line.split(/reports to/i);
          const [left, right] = [named(who ?? ""), named(manager ?? "")];
          return more === undefined && left.length === 1 && right.length === 1 ? [`${left[0]} > ${right[0]}`] : [];
        }),
  );

  const lines = text.split("\n").filter((line) => line.trim());
  const filled = picture.blanks.map((label) => isFilled(picture, lines, label));
  const ticked = tickedBoxes(picture, lines);

  const printed = [...picture.lines, ...picture.rows.flat(), ...picture.links.flat()].join("\n");
  const known = new Set([...wordsOf(printed), ...wordsOf(plain(printed))]);
  const pieces = new Set(wordsOf(printed).flatMap((word) => word.split(/[.,:'/-]/)));
  const strange = [...new Set(wordsOf(text))].filter((word) => !known.has(word) && !known.has(sameNumbers(word)) && !OWN_WORDS.has(word) && !word.split(/[.,:'/-]/).every((piece) => pieces.has(piece) && !/\p{N}/u.test(piece)));
  return {
    parts: count(parts, (part) => read.includes(lower(part))),
    partsOf: parts.length,
    cells,
    cellsOf: sum(picture.rows.map((row) => row.length)),
    links: count([...said], (link) => wanted.has(link)),
    linksOf: picture.links.length,
    wrongLinks: count([...said], (link) => !wanted.has(link)),
    fields: count(filled, (isIt) => isIt === false) + count(picture.boxes, ([label, isTicked]) => ticked.get(label) === isTicked),
    fieldsOf: picture.blanks.length + picture.boxes.length,
    wrongFields: count(filled, (isIt) => isIt === true) + count(picture.boxes, ([label, isTicked]) => ticked.get(label) === !isTicked),
    inventedFigures: strange.filter((word) => /\p{N}/u.test(word)),
    inventedWords: strange.filter((word) => !/\p{N}/u.test(word) && word.length > 2),
  };
}

const mimeOf = (file: string) => (file.endsWith(".png") ? "image/png" : "image/jpeg");

/** What the app would store: the reply without its code fence, bare table lines written as a table. */
export function readText(reply: Record<string, unknown>): string {
  const [choice] = (reply.choices ?? []) as Array<{ finish_reason?: string; message?: { content?: unknown } }>;
  const content = choice?.message?.content;
  if (typeof content !== "string" || !content.trim() || choice.finish_reason === "length") throw new CallFailed("BROKEN_REPLY", null);
  return pipeTables(content.trim().replace(/^```[a-z]*\n([\s\S]*?)\n```$/, "$1").trim()).text;
}
/** The plugin's own text, which it leaves on the reply beside the chat model's answer. */
export function ocrText(reply: Record<string, unknown>): string {
  const [choice] = (reply.choices ?? []) as Array<{ message?: { annotations?: Array<{ type?: string; file?: { content?: Array<{ type?: string; text?: string }> } }> } }>;
  const text = (choice?.message?.annotations ?? [])
    .filter(({ type }) => type === "file")
    .flatMap(({ file }) => file?.content ?? [])
    .flatMap(({ type, text: part }) => (type === "text" && part ? [part] : []))
    .join("\n");
  if (!text.trim()) throw new CallFailed("BROKEN_REPLY", null);
  return pipeTables(text).text;
}

export const picturesStep: Step = async ({ client, log, keep }) => {
  const pictures = loadPictures();
  const readers = [
    ...READERS.map((reader) => ({ name: reader.id, role: reader.role as string, reader: reader as Candidate, settings: reader.settings, ocr: false })),
    { name: OCR.name, role: "reference", reader: OCR.carrier, settings: {}, ocr: true },
  ];
  const jobs = Array.from({ length: ROUNDS }, (_, round) => readers.flatMap((who) => pictures.map((picture) => ({ who, picture, round })))).flat();
  const { done, stopped } = await oneFirst(jobs, readers.length * SIDE_BY_SIDE, ({ who }) => who.name, async ({ who, picture, round }) => {
    const bytes = readFileSync(path.join(ROOT, picture.file));
    const body = who.ocr
      ? {
          messages: [
            {
              role: "user",
              content: [
                { type: "text", text: "Reply with the word ok." },
                { type: "file", file: { filename: "page.pdf", file_data: `data:application/pdf;base64,${pictureAsPdf(bytes).toString("base64")}` } },
              ],
            },
          ],
          plugins: [{ id: "file-parser", pdf: { engine: "mistral-ocr" } }],
          max_tokens: 16,
        }
      : {
          messages: [
            {
              role: "user",
              content: [
                { type: "text", text: VISION_PROMPT },
                { type: "image_url", image_url: { url: `data:${mimeOf(picture.file)};base64,${bytes.toString("base64")}` } },
              ],
            },
          ],
          max_tokens: MAX_TOKENS,
          ...who.settings,
        };
    const reply = await orFailure(
      client.json({ candidate: who.reader, path: "/chat/completions", body, extraUsd: who.ocr ? OCR.pricePerPage : 0 }).then(({ value, ...rest }) => {
        const text = who.ocr ? ocrText(value) : readText(value);
        return { ...rest, text, score: scoreReading(picture, text) };
      }),
    );
    return { model: who.name, role: who.role, picture: picture.name, made: picture.made, round, ...reply };
  });
  keep(done);
  log(`pictures: ${done.length} of ${jobs.length} calls done`);

  const totals = readers.map(({ name, role }) => {
    const calls = done.filter(({ model }) => model === name);
    const read = calls.flatMap((call) => ("score" in call ? [call] : []));
    const add = (pick: (reading: Reading) => number, from = read) => sum(from.map(({ score }) => pick(score)));
    return {
      name,
      role,
      failed: calls.length - read.length,
      whole: read.length === pictures.length * ROUNDS,
      parts: [add((score) => score.parts), add((score) => score.partsOf)],
      cells: [add((score) => score.cells), add((score) => score.cellsOf)],
      links: [add((score) => score.links), add((score) => score.linksOf)],
      wrongLinks: add((score) => score.wrongLinks),
      fields: [add((score) => score.fields), add((score) => score.fieldsOf)],
      wrongFields: add((score) => score.wrongFields),
      figuresBrightwell: add((score) => score.inventedFigures.length, read.filter(({ made }) => !made)),
      figuresMade: add((score) => score.inventedFigures.length, read.filter(({ made }) => made)),
      words: add((score) => score.inventedWords.length),
      exactTable: read.filter(({ picture }) => picture === BARS.pictures.exactTable).every(({ score }) => score.cells === score.cellsOf),
      p50: percentile(read.map(({ ms }) => ms), 0.5),
      p95: percentile(read.map(({ ms }) => ms), 0.95),
      usd: read.length > 0 && read.every(({ usd }) => usd !== null) ? sum(read.map(({ usd }) => usd!)) / read.length : null,
    };
  });
  const today = totals.find(({ role }) => role === "today")!;
  const of = ([found, all]: number[]) => `${found}/${all}`;
  return {
    lines: table(
      ["Reader", "Names, words, values", "Exact cells", "Reporting lines", "Wrong lines", "Boxes and blank fields", "Wrong ones", "Invented figures, Brightwell", "Invented figures, harder ones", "Invented words", "p50", "p95", "A page", "Failed calls", "Bar"],
      totals.map((total) => [
        total.role === "today" ? `today: ${total.name}` : total.name, of(total.parts), of(total.cells), of(total.links), total.wrongLinks, of(total.fields), total.wrongFields, total.figuresBrightwell, total.figuresMade, total.words,
        seconds(total.p50), seconds(total.p95), total.usd === null ? "-" : dollars(total.usd), total.failed,
        total.role !== "candidate"
          ? total.role
          : verdict([
              ["every page read", total.whole],
              ["today's model has every page", today.whole],
              ["values", total.parts[0] >= today.parts[0]],
              ["cells", total.cells[0] >= today.cells[0]],
              ["lines", total.links[0] >= today.links[0] && total.wrongLinks <= today.wrongLinks],
              ["boxes and blank fields", total.fields[0] >= today.fields[0] && total.wrongFields <= today.wrongFields],
              ["exact closure table", total.exactTable],
              ["invented figures", total.figuresBrightwell <= BARS.pictures.inventedFiguresOnBrightwell && total.figuresMade <= today.figuresMade],
              ["p95", total.p95 !== null && total.p95 <= BARS.pictures.p95Ms],
              ["price", total.usd !== null && total.usd <= BARS.pictures.usdPerPage],
            ]),
      ]),
    ),
    stopped: stopped?.message ?? null,
  };
};
