import type { Principal } from "../acl/access";
import type { CitedRetrievalResult, GroundedAnswerParagraph } from "../answer/contract";
import type { ChatEvidenceRow, ChatTurnExtras } from "../contracts/chat";
import type { OperationsDatabase } from "./conversations";
import type { SqlExecutor } from "./corpus-d1";
import { loadEvidenceDates, readableTitles, type EvidenceDates } from "./library-queries";

/**
 * The cited documents the person can read today, in the version cited and the live one, with their dates, by
 * `evidenceDatesKey`. Null when that can't be checked: every source is hidden then, says so, and the chat still opens.
 */
export async function loadReadableSources(
  corpus: SqlExecutor | undefined,
  reader: Principal | undefined,
  cited: Iterable<{ generationId: string; documentId: string }>,
): Promise<Map<string, EvidenceDates> | null> {
  if (!corpus || !reader) {
    return null;
  }
  try {
    return await loadEvidenceDates(corpus, reader, cited);
  } catch (error) {
    console.error("source_access_check_failed", error instanceof Error ? error.name : "unknown");
    return null;
  }
}

/**
 * The documents stored answers cite from a generation. When it's emptied their catalog rows stay, or every quote from
 * it would be hidden: `loadReadableSources` reads there who may see it.
 */
export async function citedDocumentIds(operations: OperationsDatabase, generationId: string): Promise<string[]> {
  const { results } = await operations
    .prepare(`SELECT DISTINCT document_id FROM evidence_snapshots WHERE generation_id = ? AND document_id IS NOT NULL`)
    .bind(generationId)
    .all<{ document_id: string }>();
  return results.map((row) => row.document_id);
}

/**
 * Today's titles of the documents that questions were asked about, by id: only ones the person can read now. Null
 * when that can't be checked.
 */
export async function loadAskedDocuments(
  corpus: SqlExecutor | undefined,
  reader: Principal | undefined,
  documentIds: string[],
): Promise<Map<string, string> | null> {
  if (documentIds.length === 0) {
    return new Map();
  }
  if (!corpus || !reader) {
    return null;
  }
  try {
    return (await readableTitles(corpus, reader, [...new Set(documentIds)])).titles;
  } catch (error) {
    console.error("asked_documents_load_failed", error instanceof Error ? error.name : "unknown");
    return null;
  }
}

/** What a page is told of the one document a question was about: its id while the person can read it, else only that there was one. */
export function askedDocument(
  documentId: string | null | undefined,
  readable: Map<string, string> | null,
): Pick<ChatTurnExtras, "scopeDocumentId" | "scopeHidden"> {
  if (!documentId) {
    return {};
  }
  if (!readable) {
    return { scopeHidden: "unchecked" };
  }
  return readable.has(documentId) ? { scopeDocumentId: documentId } : { scopeHidden: "lost" };
}

/**
 * A stored answer's passages as the person may see them today, wherever a stored answer is sent. A cited one they can't
 * read keeps its number and nothing else, so [2] stays [2]; one that was only read is left out.
 */
export function readableSources<Row extends CitedRetrievalResult>(
  rows: Row[],
  paragraphs: GroundedAnswerParagraph[],
  /** Null when access couldn't be checked. */
  isReadable: ((documentId: string) => boolean) | null,
): Array<Row | ChatEvidenceRow> {
  const cited = new Set(paragraphs.flatMap((paragraph) => paragraph.citations));
  return rows.flatMap((row): Array<Row | ChatEvidenceRow> => {
    if (row.documentId && isReadable?.(row.documentId)) {
      return [row];
    }
    return cited.has(row.citationLabel) ? [hiddenSource(row, isReadable ? "lost" : "unchecked")] : [];
  });
}

/** Built from nothing but the row's place, so a field added to a row later can't slip through. */
function hiddenSource({ rank, citationLabel }: CitedRetrievalResult, hidden: ChatEvidenceRow["hidden"]): ChatEvidenceRow {
  return {
    hidden,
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
