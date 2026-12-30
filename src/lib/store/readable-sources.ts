import type { Principal } from "../acl/access";
import type { CitedRetrievalResult, GroundedAnswerParagraph } from "../answer/contract";
import type { ChatEvidenceRow } from "../contracts/chat";
import type { SqlExecutor } from "./corpus-d1";
import { loadEvidenceDates, type EvidenceDates } from "./library-queries";

/**
 * The cited documents the person can read today, in the version cited and the live one, with their dates, by
 * `evidenceDatesKey`. When that can't be checked there are none, so every source is hidden and the chat still opens.
 */
export async function loadReadableSources(
  corpus: SqlExecutor | undefined,
  reader: Principal | undefined,
  cited: Iterable<{ generationId: string; documentId: string }>,
): Promise<Map<string, EvidenceDates>> {
  if (!corpus || !reader) {
    return new Map();
  }
  try {
    return await loadEvidenceDates(corpus, reader, cited);
  } catch {
    console.error("source_access_check_failed");
    return new Map();
  }
}

/**
 * A stored answer's passages as the person may see them today, wherever a stored answer is sent. A cited one they can't
 * read keeps its number and nothing else, so [2] stays [2]; one that was only read is left out.
 */
export function readableSources<Row extends CitedRetrievalResult>(
  rows: Row[],
  paragraphs: GroundedAnswerParagraph[],
  isReadable: (documentId: string) => boolean,
): Array<Row | ChatEvidenceRow> {
  const cited = new Set(paragraphs.flatMap((paragraph) => paragraph.citations));
  return rows.flatMap((row): Array<Row | ChatEvidenceRow> => {
    if (row.documentId && isReadable(row.documentId)) {
      return [row];
    }
    return cited.has(row.citationLabel) ? [hiddenSource(row)] : [];
  });
}

/** Built from nothing but the row's place, so a field added to a row later can't slip through. */
function hiddenSource({ rank, citationLabel }: CitedRetrievalResult): ChatEvidenceRow {
  return {
    hidden: true,
    rank,
    citationLabel,
    chunkId: citationLabel,
    score: 0,
    source: "",
    section: "",
    text: "",
    tokenEstimate: 0,
    documentId: null,
    documentTitle: null,
  };
}
