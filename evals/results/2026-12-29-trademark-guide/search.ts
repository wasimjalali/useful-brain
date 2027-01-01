/** Reads a recording: one JSON line per search. */
import { existsSync, readFileSync } from "node:fs";

import type { SearchRecord } from "./record";

export const jobKey = (userId: string, query: string) => `${userId}\n${query}`;

export function readRecords(file: string): SearchRecord[] {
  if (!existsSync(file)) return [];
  return readFileSync(file, "utf8").split("\n").filter(Boolean).map((line) => JSON.parse(line) as SearchRecord);
}
