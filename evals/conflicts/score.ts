// Scores a detector run against the labelled pairs. The rule was fixed before the first run: a flag is correct when
// its two documents match a labelled conflict and, on each side, the labelled quote lies inside the flagged chunk or
// overlaps the flagged quote. Every other flag is a false positive. Several flags for one conflict count once.
import type { ConflictDocument } from "../../src/lib/conflicts/types";
import type { LabelledPair, LabelledSide } from "./sets";

export type FlagSide = {
  documentId: string;
  /** Offsets into the document's body, [start, end). */
  chunk: [number, number];
  quote: [number, number];
};
export type Flag = { a: FlagSide; b: FlagSide };

export type Score = {
  labelledConflicts: number;
  flags: number;
  /** Labelled conflicts with at least one flag. */
  found: string[];
  missed: string[];
  /** Flags on a labelled conflict that already had one. They count neither way. */
  repeats: number;
  falsePositives: number;
  /** False positives by the kind of near miss they fell for. "unlabelled" is a pair nobody labelled. */
  falsePositivesByKind: Record<string, number>;
  /** Null without a flag. */
  precision: number | null;
  recall: number;
};

function overlaps([start, end]: [number, number], [otherStart, otherEnd]: [number, number]): boolean {
  return start < otherEnd && otherStart < end;
}

function sideMatches(flag: FlagSide, label: LabelledSide, bodies: Map<string, string>): boolean {
  if (flag.documentId !== label.document_id) {
    return false;
  }
  const start = bodies.get(label.document_id)!.indexOf(label.quote);
  const end = start + label.quote.length;
  return (flag.chunk[0] <= start && end <= flag.chunk[1]) || overlaps(flag.quote, [start, end]);
}

/** The labelled pairs a flag matches, in either order of its sides. */
export function matchingPairs(flag: Flag, pairs: LabelledPair[], documents: ConflictDocument[]): LabelledPair[] {
  const bodies = new Map(documents.map((document) => [document.documentId, document.body]));
  return pairs.filter(
    (pair) =>
      (sideMatches(flag.a, pair.a, bodies) && sideMatches(flag.b, pair.b, bodies)) ||
      (sideMatches(flag.a, pair.b, bodies) && sideMatches(flag.b, pair.a, bodies)),
  );
}

export function scoreFlags(flags: Flag[], pairs: LabelledPair[], documents: ConflictDocument[]): Score {
  const conflicts = pairs.filter((pair) => pair.label === "conflict");
  const found = new Set<string>();
  const falsePositivesByKind: Record<string, number> = {};
  let falsePositives = 0;
  let repeats = 0;
  for (const flag of flags) {
    const matches = matchingPairs(flag, pairs, documents);
    const hits = matches.filter((pair) => pair.label === "conflict");
    if (hits.length === 0) {
      const kind = matches[0]?.kind ?? "unlabelled";
      falsePositives += 1;
      falsePositivesByKind[kind] = (falsePositivesByKind[kind] ?? 0) + 1;
      continue;
    }
    if (hits.every((pair) => found.has(pair.id))) {
      repeats += 1;
    }
    for (const pair of hits) {
      found.add(pair.id);
    }
  }
  return {
    labelledConflicts: conflicts.length,
    flags: flags.length,
    found: [...found].sort(),
    missed: conflicts.map((pair) => pair.id).filter((id) => !found.has(id)),
    repeats,
    falsePositives,
    falsePositivesByKind,
    precision: found.size + falsePositives === 0 ? null : found.size / (found.size + falsePositives),
    recall: conflicts.length === 0 ? 0 : found.size / conflicts.length,
  };
}
