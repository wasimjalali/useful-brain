import type { Principal } from "../acl/access";
import { WorkerNotFoundError } from "../cf/worker-errors";
import type { DraftDocumentResponse } from "../contracts/sources";
import type { SqlExecutor } from "./corpus-d1";
import { documentResponse, loadReadableDocument, splitSections } from "./library-queries";

/**
 * A file of the open draft as it was read, for an admin who is among its readers: the check is the Library's, on the
 * draft's own copy, and the admin role grants nothing. An admin who isn't gets only that answer. A file that isn't read
 * yet or failed, one with no passage to search, one a sync removed or is rewriting, one of another draft, and any file of a draft that was promoted or discarded are NOT_FOUND.
 */
export async function loadDraftDocument(
  db: SqlExecutor,
  draftId: string,
  principal: Principal,
  documentId: string,
): Promise<DraftDocumentResponse> {
  const file = await db
    .prepare(
      `SELECT 1 AS held FROM upload_files f
       JOIN upload_batches b ON b.id = f.batch_id
       JOIN drafts d ON d.generation_id = b.generation_id
       JOIN corpus_generations g ON g.id = d.generation_id
       JOIN document_catalog c ON c.generation_id = b.generation_id AND c.document_id = f.document_id
       WHERE d.generation_id = ? AND f.document_id = ? AND f.stage = 'ready' AND c.chunk_count > 0
         AND d.closed_at IS NULL AND g.state IN ('draft', 'indexing', 'reconciling', 'ready')
       LIMIT 1`,
    )
    .bind(draftId, documentId)
    .first<{ held: number }>();
  if (!file) {
    throw new WorkerNotFoundError();
  }
  let loaded: Awaited<ReturnType<typeof loadReadableDocument>>;
  try {
    loaded = await loadReadableDocument(db, draftId, principal, documentId);
  } catch (error) {
    if (error instanceof WorkerNotFoundError) {
      return { readable: false };
    }
    throw error;
  }
  return {
    readable: true,
    document: {
      ...documentResponse(loaded),
      // Everything the file was read as, so a heading with nothing under it shows too; the reader says it is not searched.
      sections: splitSections(loaded.body, loaded.row.title, true).map(({ heading, text }) => ({ heading, text })),
      // The download serves the live version only.
      hasOriginal: false,
      chunkCount: loaded.row.chunk_count,
    },
  };
}
