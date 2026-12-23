import type { Principal } from "../acl/access";
import { WorkerNotFoundError } from "../cf/worker-errors";
import type { DocumentReaders } from "../contracts/library";
import type { FixRoute } from "../contracts/to-fix";
import { sha256Hex } from "../ingest/digests";
import { fileExtension, type UploadAcl } from "../ingest/upload-validation";
import type { SqlExecutor } from "../store/corpus-d1";
import { fileNameOf } from "../store/document-catalog";
import { loadReadableDocument, readersOf } from "../store/library-queries";

export type TargetDocument = {
  id: string;
  title: string;
  fileName: string;
  /** The generation it was read from. */
  generationId: string;
  /** A digest of everything an admin's change starts from: its text, stored file, title, file name and readers. */
  version: string;
  readers: DocumentReaders;
  acl: UploadAcl;
  body: string;
  route: FixRoute;
};

const TEXT_FORMATS = ["md", "markdown", "txt"];

/** The live document an admin wants to correct. One they can't read, or a private one, doesn't exist for them. */
export async function loadTargetDocument(
  corpus: SqlExecutor,
  generationId: string,
  principal: Principal,
  documentId: string,
): Promise<TargetDocument> {
  const { row, body, reconstructed, originalKey } = await loadReadableDocument(corpus, generationId, principal, documentId);
  if (row.access_scope === "private") {
    throw new WorkerNotFoundError();
  }
  const synced = await corpus
    .prepare(`SELECT 1 AS n FROM documents d JOIN synced_sources s ON s.source_id = d.source_id WHERE d.id = ? AND s.connected = 1`)
    .bind(documentId)
    .first<{ n: number }>();
  const fileName = fileNameOf(row.file_name);
  const acl: UploadAcl = {
    accessScope: row.access_scope as UploadAcl["accessScope"],
    allowedRoles: JSON.parse(row.allowed_roles) as string[],
    allowedDepartments: JSON.parse(row.allowed_departments) as string[],
  };
  // The readers too: a warning shown for the old ones says nothing about wider ones. The order of names means nothing.
  const readers = [acl.accessScope, [...acl.allowedRoles].sort(), [...acl.allowedDepartments].sort()];
  return {
    id: row.document_id,
    title: row.title,
    fileName,
    generationId,
    version: await sha256Hex(JSON.stringify([body, originalKey, row.title, fileName, readers])),
    readers: readersOf(row),
    acl,
    body,
    // Only a text file's stored text is the file itself, word for word.
    route: synced ? "source" : !reconstructed && TEXT_FORMATS.includes(fileExtension(fileName) ?? "") ? "edit" : "upload",
  };
}
