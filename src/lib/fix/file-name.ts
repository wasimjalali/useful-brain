import { uploadDocumentId } from "../ingest/upload-validation";
import type { SqlExecutor } from "../store/corpus-d1";
import { releaseFailedKey } from "../store/uploads";

const SLUG_MAX = 60;
const TRIES = 50;

function slugOf(title: string): string {
  const slug = title
    .normalize("NFKD")
    .replace(/\p{M}/gu, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .slice(0, SLUG_MAX)
    .replace(/^-+|-+$/g, "");
  return slug || "answer";
}

/**
 * The file name for a new document written in the app. A name another document has gets a number, and nobody is told:
 * that document may be one this admin can't read. The same key gives the same name again, while its file still stands.
 */
export async function newFileName(corpus: SqlExecutor, title: string, idempotencyKey: string): Promise<string> {
  // A failed file holds no name: another document may have taken it since.
  await releaseFailedKey(corpus, idempotencyKey);
  const earlier = await corpus
    .prepare(
      `SELECT f.file_name FROM upload_batches b JOIN upload_files f ON f.batch_id = b.id WHERE b.idempotency_key = ? LIMIT 1`,
    )
    .bind(idempotencyKey)
    .first<{ file_name: string }>();
  if (earlier) {
    return earlier.file_name;
  }
  const slug = slugOf(title);
  const names = Array.from({ length: TRIES }, (_, index) => `${slug}${index === 0 ? "" : `-${index + 1}`}.md`);
  const ids = await Promise.all(names.map(uploadDocumentId));
  const { results } = await corpus
    .prepare(
      `SELECT k.document_id AS id FROM corpus_state s JOIN document_catalog k ON k.generation_id = s.active_generation_id
       WHERE s.singleton = 1 AND k.document_id IN (SELECT value FROM json_each(?1))
       UNION
       SELECT f.document_id FROM drafts d JOIN upload_batches b ON b.generation_id = d.generation_id
       JOIN upload_files f ON f.batch_id = b.id
       WHERE d.closed_at IS NULL AND f.stage <> 'failed' AND f.document_id IN (SELECT value FROM json_each(?1))`,
    )
    .bind(JSON.stringify(ids))
    .all<{ id: string }>();
  const taken = new Set(results.map((row) => row.id));
  const free = names.find((_, index) => !taken.has(ids[index]));
  if (!free) {
    throw new Error("every numbered name for this title is taken");
  }
  return free;
}
