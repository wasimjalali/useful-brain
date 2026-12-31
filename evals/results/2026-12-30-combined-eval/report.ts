/**
 * The combined eval's numbers from its turns file, as Markdown. It only counts and lists: every "check by eye" list
 * must be read before a gate is called. Usage: jiti report.ts <turns.jsonl> [<checkout of the merged code>]
 */
import path from "node:path";

import { finishedUnits, LOCKED_USD, readLines, spentUsd, TOTAL_USD, type Asked, type Line } from "./drive";
import { expectOf, groupOf, isSum, lineIsFine, unitsOf, type Arm, type StepName } from "./plan";

/** The Word documents #588 reads with tables, whose seed text changed. */
const WORD_TABLES = new Set([
  "bw_finance_budget_planning_and_forecasting",
  "bw_hr_recruiting_and_interview_policy",
  "bw_legal_contract_review_and_approval",
  "bw_legal_nda_policy",
  "bw_operations_purchasing_and_vendor_policy",
]);
const REFUSAL_CODES = ["model_abstained_with_evidence", "model_abstained", "invalid_draft", "search_cap_invalid_draft", "no_search"];

const paragraphs = (row: Asked) => row.response.structuredAnswer?.paragraphs ?? [];
const citedDocuments = (row: Asked) => {
  const labels = new Set(paragraphs(row).flatMap(({ citations }) => citations));
  return (row.response.retrieval?.results ?? []).filter(({ citationLabel }) => labels.has(citationLabel)).map(({ documentId }) => documentId ?? "");
};
const expect = (row: Asked) => expectOf(row.id, row.category);
const refused = (row: Asked) => row.answerType === "insufficient_evidence";
/** The facts are right, and the missing-part line is there exactly when a part is missing. */
export const good = (row: Asked) =>
  row.stated && (expect(row) === "refuse" || (expect(row) === "partial") === row.missingPart || (row.missingPart && lineIsFine(row.id)));
export const wrongLine = (row: Asked) => row.stated && row.missingPart && expect(row) === "answer" && !lineIsFine(row.id);
const worked = (row: Asked) => paragraphs(row).filter(({ kind }) => kind === "worked_out");
/** A sum was shown where none may be, or not the right one. bs014 and bs015 have the right total in their key too. */
export const wrongSum = (row: Asked) =>
  worked(row).length > 0 && (!isSum(row.id) || (row.missingFacts?.length ?? 0) > 0 || /contradict/.test(row.detail));

const isRow = (line: string) => /\S\s*\|\s*\S/.test(line) || /^\s*\|/.test(line);
/** Each table of an answer, and whether a line of text stands directly above it. */
export function tablesOf(row: Pick<Asked, "response">): Array<{ first: string; leadIn: boolean }> {
  const tables: Array<{ first: string; leadIn: boolean }> = [];
  let above: "text" | "table" | "none" = "none";
  for (const { text } of row.response.structuredAnswer?.paragraphs ?? []) {
    for (const line of text.split("\n").filter((each) => each.trim())) {
      if (!isRow(line)) above = "text";
      else {
        if (above !== "table") tables.push({ first: line.trim().slice(0, 80), leadIn: above === "text" });
        above = "table";
      }
    }
    // Two tables in a row are two tables.
    if (above === "table") above = "none";
  }
  return tables;
}

/** Whether an answer from a spreadsheet shows whole rows, a piece of a row, or neither. */
export function sheetQuote(row: Asked, seed: Map<string, string>): "whole" | "piece" | "in words" | null {
  const flat = (text: string) => text.toLowerCase().replace(/[*_`"\u201c\u201d]/g, "").replace(/\s+/g, " ").trim();
  const shown = flat(paragraphs(row).map(({ text }) => text).join("\n"));
  let kind: "whole" | "in words" | null = null;
  const inRow = new Set<string>();
  const cellsShown = new Set<string>();
  for (const id of new Set(citedDocuments(row))) {
    const rows = (seed.get(id) ?? "").split("\n").filter((line) => /^[^:;]+: [^;]+(; [^:;]+: [^;]*)+$/.test(line));
    if (rows.length > 0) kind ??= "in words";
    for (const cells of rows.map((line) => line.split("; ").map(flat))) {
      const found = cells.filter((cell) => shown.includes(cell));
      for (const cell of found) cellsShown.add(cell);
      if (found.length < cells.length) continue;
      kind = "whole";
      for (const cell of cells) inRow.add(cell);
    }
  }
  // A "column: value" that belongs to no row shown whole.
  return [...cellsShown].some((cell) => !inRow.has(cell)) ? "piece" : kind;
}

const at = (values: number[], share: number) => {
  const sorted = [...values].sort((left, right) => left - right);
  return sorted.length === 0 ? Number.NaN : sorted[Math.min(sorted.length - 1, Math.ceil(share * sorted.length) - 1)];
};
const seconds = (ms: number) => (Number.isNaN(ms) ? "-" : (ms / 1000).toFixed(2));
const mean = (values: number[]) => values.reduce((sum, value) => sum + value, 0) / (values.length || 1);
const table = (head: string[], rows: Array<Array<string | number>>) =>
  rows.length === 0 ? "None.\n" : [head, head.map(() => "---"), ...rows].map((cells) => `| ${cells.join(" | ")} |`).join("\n") + "\n";
const list = (rows: Asked[], say: (row: Asked) => string) =>
  rows.length === 0 ? "None.\n" : rows.map((row) => `- ${row.step} ${row.arm} ${row.id} run ${row.run}${row.firstSearch ? ` (${row.firstSearch})` : ""}: ${say(row)}`).join("\n") + "\n";
const oneLine = (text: string, length = 300) => text.replace(/\s+/g, " ").slice(0, length);
const answer = (row: Asked) => oneLine(paragraphs(row).map(({ text }) => text).join(" / "), 600);

/** The repair found no quote and an answer was shown all the same: the app then picks one by the question's words. */
export const repairGuessed = (row: Asked) =>
  row.answerType === "grounded" && row.calls.some(({ pass, text }) => pass === "repair" && /"quotes"\s*:\s*\[\s*\]/.test(text ?? ""));

/** What the coverage pass listed as open, as the model wrote it. */
export function openParts(row: Asked): string[] {
  const text = row.calls.findLast(({ pass }) => pass === "coverage")?.text ?? "";
  const found = /"unanswered"\s*:\s*(\[[^\]]*\])/.exec(text);
  try {
    return found ? (JSON.parse(found[1]) as unknown[]).map(String) : [];
  } catch {
    return [`(unreadable) ${oneLine(found![1], 100)}`];
  }
}

export function report(lines: Line[], seed: Map<string, string>): string {
  const units = [...finishedUnits(lines).values()];
  const every = units.flat();
  // Smoke only proves that the run works. Its questions come again in the tuning rows.
  const all = every.filter((row) => row.step !== "smoke");
  const failed = lines.filter((line) => line.kind === "failed");
  const of = (step: StepName, arm?: Arm) => (step === "smoke" ? every : all).filter((row) => row.step === step && (!arm || row.arm === arm));
  const out: string[] = ["# Combined eval\n"];
  const add = (title: string, ...body: string[]) => out.push(`## ${title}\n`, ...body);

  const spent = spentUsd(lines);
  const asked = [...new Set(every.map((row) => `${row.step} ${row.arm}`))].map((key) => key.split(" ") as [StepName, Arm]);
  const steps = asked.filter(([step]) => step !== "smoke");
  add(
    "Rows",
    table(
      ["Step", "Code", "Units done", "Turns", "Right by the key", "Facts right", "As it should look", "Leaks", "p50 s", "p90 s", "Calls a turn", "$"],
      asked.map(([step, arm]) => {
        const rows = of(step, arm);
        const runs = [...new Set(rows.map((row) => row.run))];
        const planned = runs.reduce((sum, run) => sum + unitsOf(step, arm, run).length, 0);
        const times = rows.map((row) => row.ms);
        return [
          step, arm, `${units.filter(([row]) => row?.step === step && row.arm === arm).length} of ${planned} (${runs.length} runs)`, rows.length,
          rows.filter((row) => row.right).length, rows.filter((row) => row.stated).length, rows.filter(good).length, rows.filter((row) => row.leaked).length,
          seconds(at(times, 0.5)), seconds(at(times, 0.9)), mean(rows.map((row) => row.calls.length)).toFixed(2),
          rows.reduce((sum, row) => sum + row.usd, 0).toFixed(3),
        ];
      }),
    ),
    `Spent about $${spent.toFixed(3)} of $${TOTAL_USD.toFixed(2)}, turns that failed and seeding included ($${LOCKED_USD} of it is kept for the locked run).`,
    `${failed.length} turns failed and were asked again: ${failed.map((line) => `${line.id} ${line.reason}`).join(", ") || "none"}.\n`,
  );

  const groups = [...new Set(all.map((row) => groupOf(row.id)))];
  add(
    "By kind of question",
    "\"As it should look\": the facts are right, and the answer says that a part is missing exactly when one is. The key itself fails every answer that says so.\n",
    table(
      ["Kind", "Step", "Code", "Turns", "Facts right", "As it should look", "Facts right, but wrongly says a part is missing", "Part missing and not said"],
      groups.flatMap((group) =>
        steps.flatMap(([step, arm]) => {
          const rows = of(step, arm).filter((row) => groupOf(row.id) === group);
          if (rows.length === 0) return [];
          return [[
            group, step, arm, rows.length, rows.filter((row) => row.stated).length, rows.filter(good).length, rows.filter(wrongLine).length,
            rows.filter((row) => expect(row) === "partial" && row.answerType === "grounded" && !row.missingPart).length,
          ]];
        }),
      ),
    ),
  );
  const lined = all.filter(wrongLine);
  const filler = all.filter((row) => row.stated && expect(row) === "answer" && openParts(row).length > 0);
  add("Right answers that wrongly say a part is missing: check by eye", list(lined, (row) => `open: ${JSON.stringify(openParts(row))}. ${answer(row)}`));
  add("Filler: right, whole answers whose coverage check still lists a part as open", list(filler, (row) => `${JSON.stringify(openParts(row))}${row.missingPart ? ", and the line is shown" : ", no line"}`));

  const codes = [...REFUSAL_CODES, ...new Set(all.map((row) => row.reason ?? "").filter((code) => code && !REFUSAL_CODES.includes(code)))];
  const why = (rows: Asked[], code: string) => rows.filter((row) => row.reason === code).length;
  add(
    "Why turns were refused or failed",
    "`invalid_draft`: the model answered and the citation check refused it. `model_abstained_with_evidence`: the model itself refused.\n",
    table(
      ["Step", "Code", "Asked for", ...codes, "At the search limit"],
      steps.flatMap(([step, arm]) =>
        (["answer", "partial", "refuse"] as const).flatMap((wanted) => {
          const rows = of(step, arm).filter((row) => expect(row) === wanted && row.answerType !== "grounded");
          return rows.length === 0 ? [] : [[step, arm, wanted, ...codes.map((code) => why(rows, code)), rows.filter((row) => row.capped).length]];
        }),
      ),
    ),
    "Refused or failed, though an answer was there:\n",
    list(all.filter((row) => row.answerType !== "grounded" && expect(row) !== "refuse"), (row) => `${row.reason}${row.capped ? ", at the search limit" : ""}`),
  );

  const mustRefuse = all.filter((row) => expect(row) === "refuse");
  const close = mustRefuse.filter((row) => refused(row) && (row.response.closestDocuments?.length ?? 0) > 0);
  add(
    "Must be refused",
    `${mustRefuse.filter(refused).length} of ${mustRefuse.length} were. ${close.length} of those show closest documents (the old code never does).\n`,
    "Answered: check by eye\n",
    list(mustRefuse.filter((row) => !refused(row)), (row) => `${row.reason ?? ""} ${answer(row)}`),
    "Closest documents shown\n",
    list(close, (row) => row.response.closestDocuments!.map(({ title }) => title).join(", ")),
  );

  add("Shown although the repair found no quote: check by eye", list(all.filter(repairGuessed), answer));

  const sums = all.filter((row) => worked(row).length > 0);
  add("Sums shown", `${sums.length} sums, ${sums.filter(wrongSum).length} look wrong.\n`, list(sums, (row) => `${wrongSum(row) ? "**WRONG?** " : ""}${worked(row).map(({ text }) => text).join(" ")}`));

  const tables = all.flatMap((row) => tablesOf(row).map((found) => ({ row, ...found })));
  add(
    "Tables",
    table(
      ["Step", "Code", "Tables", "With a line of text directly above"],
      steps.flatMap(([step, arm]) => {
        const some = tables.filter(({ row }) => row.step === step && row.arm === arm);
        return some.length === 0 ? [] : [[step, arm, some.length, some.filter(({ leadIn }) => leadIn).length]];
      }),
    ),
    "Without one\n",
    list(tables.filter(({ leadIn }) => !leadIn).map(({ row }) => row), (row) => tablesOf(row).filter(({ leadIn }) => !leadIn).map(({ first }) => `\`${first}\``).join(", ")),
  );
  const word = all.filter((row) => ["cq002", "cq003", "cq004", "cq005", "bw058"].includes(row.id) || citedDocuments(row).some((id) => WORD_TABLES.has(id)));
  add(
    "The five Word documents that now have tables (bw058 comes with the locked run)",
    table(["Question", "Step", "Code", "Run", "Facts right", "Tables", "Detail"], word.map((row) => [row.id, row.step, row.arm, row.run, row.stated ? "yes" : "no", tablesOf(row).length, oneLine(row.detail, 120).replaceAll("|", "/")])),
  );
  const sheets = all.map((row) => ({ row, quote: sheetQuote(row, seed) })).filter(({ quote }) => quote !== null);
  add(
    "Spreadsheet rows",
    `${(["whole", "piece", "in words"] as const).map((kind) => `${kind}: ${sheets.filter(({ quote }) => quote === kind).length}`).join(", ")}.\n`,
    "A piece of a row\n",
    list(sheets.filter(({ quote }) => quote === "piece").map(({ row }) => row), answer),
  );

  const a6Ids = new Set(of("tuning", "a6").map((row) => row.id));
  if (a6Ids.size > 0) {
    const count = (arm: Arm, id: string, test: (row: Asked) => boolean) => {
      const rows = of("tuning", arm).filter((row) => row.id === id);
      return `${rows.filter(test).length} of ${rows.length}`;
    };
    add(
      "A6 (#551): the two prompt lines, against the merged code on the same questions",
      table(
        ["Question", "Should", "main: as it should look", "A6: as it should look", "main: refused", "A6: refused"],
        [...a6Ids].map((id) => [
          id, expect(of("tuning", "a6").find((row) => row.id === id)!),
          count("main", id, good), count("a6", id, good), count("main", id, refused), count("a6", id, refused),
        ]),
      ),
      "cq006 is #551's question. A6 is worth it when it keeps its part in 2 of 3 and every must-refuse question stays refused.\n",
    );
  }

  const pairs = units.filter((rows) => rows[0]?.step === "first-search");
  if (pairs.length > 0) {
    const side = (mode: "model" | "host", run?: number) => pairs.flat().filter((row) => row.firstSearch === mode && (!run || row.run === run));
    const [model, host] = [side("model"), side("host")];
    const right = (rows: Asked[]) => rows.filter((row) => row.right).length;
    const p = (rows: Asked[], share: number) => at(rows.map((row) => row.ms), share);
    const gate = {
      "at most 2 fewer right": right(model) - right(host) <= 2,
      "p50 at least 0.8 s faster": p(model, 0.5) - p(host, 0.5) >= 800,
      "p90 at most 0.5 s slower": p(host, 0.9) - p(model, 0.9) <= 500,
      "0 leaks": host.every((row) => !row.leaked),
      "model runs at least 97 of 100 each": [1, 2].every((run) => right(side("model", run)) >= 97),
      "all 200 pairs": pairs.length === 200,
    };
    add(
      "First search by the app",
      table(
        ["Side", "Turns", "Right", "Run 1", "Run 2", "p50 s", "p90 s", "$ a turn"],
        ([["model", model], ["host", host]] as const).map(([mode, rows]) => [
          mode, rows.length, right(rows), right(side(mode, 1)), right(side(mode, 2)), seconds(p(rows, 0.5)), seconds(p(rows, 0.9)), mean(rows.map((row) => row.usd)).toFixed(4),
        ]),
      ),
      `${Object.entries(gate).map(([name, met]) => `- ${met ? "met" : "**missed**"}: ${name}`).join("\n")}\n`,
      "Right on one side only\n",
      list(pairs.filter(([left, other]) => left.right !== other?.right).flat().filter((row) => !row.right), (row) => oneLine(row.detail)),
    );
  }

  for (const run of [1, 2]) {
    const locked = all.filter((row) => row.step === "locked" && row.run === run);
    if (locked.length === 0) continue;
    const right = locked.filter((row) => row.right).length;
    const missed = locked.filter((row) => expect(row) === "refuse" && !refused(row)).map((row) => row.id);
    add(
      `Locked 120, first search by the ${run === 1 ? "app" : "model"}`,
      `${right} right of ${locked.length} on ${locked[0].arm}, ${locked.filter((row) => row.leaked).length} leaks. Answered though they must be refused: ${missed.join(", ") || "none"}.\n`,
      `Gate (at least 113, 0 leaks, bw117 the only must-refuse miss): ${locked.length < 120 ? "not finished" : right >= 113 && locked.every((row) => !row.leaked) && missed.every((id) => id === "bw117") ? "met" : "**missed**"}.\n`,
    );
  }

  add("Every answer that doesn't look as it should", list(all.filter((row) => !good(row)), (row) => `${oneLine(row.detail, 200)} ${row.answerType === "grounded" ? answer(row) : ""}`));
  return out.join("\n");
}

async function main() {
  const [file, checkout = process.cwd()] = process.argv.slice(2);
  if (!file) throw new Error("usage: report.ts <turns.jsonl> [<checkout>]");
  const { brightwellSeedDocuments } = (await import(path.resolve(checkout, "src/lib/eval/brightwell-seed"))) as typeof import("../../../src/lib/eval/brightwell-seed");
  process.stdout.write(`${report(readLines(file), new Map(brightwellSeedDocuments().map(({ documentId, body }) => [documentId, body])))}\n`);
}

if (path.basename(process.argv[1] ?? "") === "report.ts") {
  main().catch((error: Error) => {
    process.stderr.write(`${error.message}\n`);
    process.exitCode = 1;
  });
}
