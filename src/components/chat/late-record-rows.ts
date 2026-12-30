// The row formatter loads after the page (the saved chat's first load has no room for it). late-parts.tsx warms it from
// a blank chat's first load, so this file imports nothing that draws.
import type { formatRecordRows } from "./record-rows";

export let format: typeof formatRecordRows | undefined;

export async function loadRecordRows(): Promise<void> {
  format ??= (await import("./record-rows")).formatRecordRows;
}
