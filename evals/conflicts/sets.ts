import { readFileSync } from "node:fs";
import path from "node:path";

import type { ConflictDocument } from "../../src/lib/conflicts/types";
import { brightwellSeedDocuments } from "../../src/lib/eval/brightwell-seed";

export const SETS = ["tuning", "held-out", "brightwell"] as const;
export type SetName = (typeof SETS)[number];

export type LabelledSide = { document_id: string; quote: string };
export type LabelledPair = {
  id: string;
  label: "conflict" | "clear";
  kind: string;
  a: LabelledSide;
  b: LabelledSide;
};

/** `pairs` is null for a library nobody has labelled. */
export type EvalSet = { name: SetName; documents: ConflictDocument[]; pairs: LabelledPair[] | null };

type LabelledFile = {
  documents: Array<{ id: string; title: string; effective_date: string | null; body: string }>;
  pairs: LabelledPair[];
};

export function loadSet(name: SetName): EvalSet {
  if (name === "brightwell") {
    const documents = brightwellSeedDocuments().map((document) => ({
      documentId: document.documentId,
      title: document.title,
      effectiveDate: typeof document.metadata?.effective_date === "string" ? document.metadata.effective_date : null,
      body: document.body,
    }));
    return { name, documents, pairs: null };
  }
  const file = JSON.parse(
    readFileSync(path.join(process.cwd(), "content", "conflicts", `${name}.json`), "utf8"),
  ) as LabelledFile;
  const documents = file.documents.map((document) => ({
    documentId: document.id,
    title: document.title,
    effectiveDate: document.effective_date,
    body: document.body,
  }));
  const bodies = new Map(documents.map((document) => [document.documentId, document.body]));
  for (const pair of file.pairs) {
    for (const side of [pair.a, pair.b]) {
      if (!bodies.get(side.document_id)?.includes(side.quote)) {
        throw new Error(`${name} ${pair.id}: the labelled quote isn't in ${side.document_id}`);
      }
    }
  }
  return { name, documents, pairs: file.pairs };
}
