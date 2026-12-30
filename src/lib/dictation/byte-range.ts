/** What a `Range` header asks of a file: all of it, the bytes `start` to `end` (both included), or none it has. */
export type RangeAsk = { kind: "whole" } | { kind: "part"; start: number; end: number } | { kind: "unsatisfiable" };

/** One `first-last`, `first-` or `-suffix` in bytes. A unit's name is read in any case. */
const ONE_RANGE = /^bytes=(\d*)-(\d*)$/i;

/**
 * Reads a `Range` header (RFC 9110 §14) against a file of `size` bytes. A header that isn't one byte range (another
 * unit, several ranges, a last byte before the first) is ignored, as the RFC allows: the whole file goes out. A range
 * that starts at or past the end, or asks for the last 0 bytes, can't be met. A last byte past the end is the end.
 */
export function parseRange(header: string | null, size: number): RangeAsk {
  const match = header === null ? null : ONE_RANGE.exec(header.trim());
  if (!match || (match[1] === "" && match[2] === "")) return { kind: "whole" };
  if (match[1] === "") {
    const suffix = Number(match[2]);
    return suffix === 0 || size === 0 ? { kind: "unsatisfiable" } : { kind: "part", start: Math.max(0, size - suffix), end: size - 1 };
  }
  const start = Number(match[1]);
  const last = match[2] === "" ? size - 1 : Number(match[2]);
  if (match[2] !== "" && last < start) return { kind: "whole" };
  if (start >= size) return { kind: "unsatisfiable" };
  return { kind: "part", start, end: Math.min(last, size - 1) };
}
