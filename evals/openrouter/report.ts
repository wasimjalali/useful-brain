import { CallFailed, type Client } from "./client";
import type { Candidate } from "./shortlist";

export type Step = (input: {
  client: Client;
  /** Who is asked. Steps with fixed models read their own list. */
  candidates: Candidate[];
  log: (line: string) => void;
  /** What was typed to confirm a step that asks for it. */
  confirmation?: string;
  /** Takes the paid results before anything is worked out from them, so a mistake in the scoring can't lose them. */
  keep: (raw: unknown) => void;
}) => Promise<{
  /** Markdown for the log: our own words and scores, never a reply's text. */
  lines: string[];
  stopped: string | null;
}>;

/** The smallest value that `share` of them don't pass. */
export function percentile(values: number[], share: number): number | null {
  if (values.length === 0) return null;
  const sorted = [...values].sort((left, right) => left - right);
  return sorted[Math.max(0, Math.ceil(share * sorted.length) - 1)];
}
export const seconds = (ms: number | null) => (ms === null ? "-" : `${(ms / 1_000).toFixed(2)} s`);
export const dollars = (usd: number, digits = 4) => `$${usd.toFixed(digits)}`;
export const sum = (values: number[]) => values.reduce((total, value) => total + value, 0);
export const count = <T>(items: T[], wanted: (item: T) => boolean) => items.filter(wanted).length;
export const table = (head: string[], rows: Array<Array<string | number>>) => [
  `| ${head.join(" | ")} |`,
  `|${head.map(() => " --- |").join("")}`,
  ...rows.map((row) => `| ${row.join(" | ")} |`),
];
/** The bars a candidate misses, or "met". */
export const verdict = (bars: Array<[name: string, met: boolean]>) => {
  const missed = bars.filter(([, met]) => !met).map(([name]) => name);
  return missed.length === 0 ? "met" : `missed: ${missed.join(", ")}`;
};

/** A call that failed for good is a result too: it's counted against its model. What ends the run passes through. */
export async function orFailure<T>(call: Promise<T>): Promise<T | { failed: string; refused: boolean }> {
  try {
    return await call;
  } catch (error) {
    if (error instanceof CallFailed) return { failed: error.message, refused: error.isRefusal };
    throw error;
  }
}
