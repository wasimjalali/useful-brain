import type { UploadAcl } from "../ingest/upload-validation";
import { uploadDocumentId } from "../ingest/upload-validation";
import { uploadErrorMessage } from "../ingest/error-codes";
import type { DocumentDates } from "../contracts/library";
import type {
  ReplacedDatesChoice,
  UploadCreated,
  UploadDatesNeeded,
  UploadErrorCode,
  UploadStage,
  UploadStatus,
} from "../contracts/sources";
import { WorkerNotFoundError, WorkerValidationError } from "../cf/worker-errors";
import { auditFirst, type SqlExecutor } from "./corpus-d1";
import { datesOf, type DatesRow } from "./document-catalog";
import { newBoundedId } from "./conversations";
import { DRAFT_TAKES_CHANGES, reopenStatements } from "./draft-state";

const STAGE_RANK: Record<UploadStage, number> = {
  parsing: 0,
  chunking: 1,
  embedding: 2,
  ready: 3,
  failed: 3,
};

export type UploadFileRow = {
  id: string;
  batch_id: string;
  file_name: string;
  byte_size: number;
  document_id: string;
  r2_key: string | null;
  stage: UploadStage;
  error_code: string | null;
  chunks_total: number | null;
  chunks_embedded: number;
  /** The repository path or Drive file id of a synced file; null for an upload. */
  source_path: string | null;
  /** The page of a Drive file; null for everything else. */
  source_url: string | null;
};

export type UploadBatchRow = {
  id: string;
  generation_id: string;
  created_by: string;
  access_scope: "public" | "department" | "role";
  allowed_roles: string;
  allowed_departments: string;
  created_at: number;
  /** The connector source of a sync's batch; null for an upload batch. */
  source_id: string | null;
  replaced_dates: ReplacedDatesChoice | null;
  /** 1 when its one file replaces the document it names (corpus 0011). */
  replaces_document: number;
} & DatesRow;

/** A declared file must arrive within this long of its batch being created. */
export const UPLOAD_DELIVERY_TTL_MS = 30 * 60 * 1000;

export function batchAcl(batch: Pick<UploadBatchRow, "access_scope" | "allowed_roles" | "allowed_departments">): UploadAcl {
  return {
    accessScope: batch.access_scope,
    allowedRoles: JSON.parse(batch.allowed_roles) as string[],
    allowedDepartments: JSON.parse(batch.allowed_departments) as string[],
  };
}

/**
 * A file names a document that an unfinished or ready upload already holds in
 * the open draft. Two uploads of one document in one draft would share its
 * projection, so cleaning up a failed one could erase the other's content.
 */
export class UploadDocumentInDraftError extends WorkerValidationError {
  readonly reason = "DOCUMENT_IN_DRAFT";
  constructor(readonly fileName: string) {
    super(`${fileName} is already in the open draft. Promote or discard the draft before uploading it again.`);
    this.name = "UploadDocumentInDraftError";
  }
}

/** A new document's file name went to another document since it was picked. */
export class UploadNameTakenError extends Error {
  constructor() {
    super("The file name is taken.");
    this.name = "UploadNameTakenError";
  }
}

/** Files of an upload replace documents that have other dates, and the request doesn't say which dates win. */
export class UploadDatesNeededError extends Error {
  constructor(readonly datesNeeded: UploadDatesNeeded["datesNeeded"]) {
    super("The upload replaces documents that have dates.");
    this.name = "UploadDatesNeededError";
  }
}

type CreateBatchInput = {
  generationId: string;
  createdBy: string;
  acl: UploadAcl;
  idempotencyKey: string;
  files: { name: string; size: number }[];
  dates?: DocumentDates;
  replacedDates?: ReplacedDatesChoice;
  /**
   * The document the one file replaces, whatever the file is called. It keeps its readers (`acl` must be the ones it
   * has), dates (`replacedDates` must be "keep"), title and place in the library.
   */
  replaces?: string;
  /** The files are new documents: one that already exists where the draft started is never replaced. */
  newDocuments?: boolean;
  /** The admin's request, for the audit row. Seeds and tests leave it out. */
  requestId?: string;
  now?: number;
};

const NO_DATES: DocumentDates = { effectiveDate: null, reviewBy: null };

const sameDates = (left: DocumentDates, right: DocumentDates) =>
  left.effectiveDate === right.effectiveDate && left.reviewBy === right.reviewBy;

/** The dates a document has in a generation, or null when it isn't there or has neither. */
async function documentDatesIn(
  db: SqlExecutor,
  generationId: string | null,
  documentId: string,
): Promise<DocumentDates | null> {
  if (generationId === null) {
    return null;
  }
  const row = await db
    .prepare(
      `SELECT effective_date, review_by FROM document_catalog
       WHERE generation_id = ? AND document_id = ? AND (effective_date IS NOT NULL OR review_by IS NOT NULL)`,
    )
    .bind(generationId, documentId)
    .first<DatesRow>();
  return row ? datesOf(row) : null;
}

/**
 * Throws UploadDatesNeededError, naming the old dates, when the upload would
 * change the dates of a document this generation holds and the admin hasn't
 * said whether to keep or replace them.
 */
export async function assertReplacedDatesChosen(
  db: SqlExecutor,
  generationId: string | null,
  input: Pick<CreateBatchInput, "files" | "dates" | "replacedDates">,
): Promise<void> {
  if (input.replacedDates) {
    return;
  }
  const batchDates = input.dates ?? NO_DATES;
  const found = await Promise.all(
    input.files.map(async (file) => ({
      name: file.name,
      old: await documentDatesIn(db, generationId, await uploadDocumentId(file.name)),
    })),
  );
  const datesNeeded = found.flatMap(({ name, old }) => (old && !sameDates(old, batchDates) ? [{ name, ...old }] : []));
  if (datesNeeded.length > 0) {
    throw new UploadDatesNeededError(datesNeeded);
  }
}

/**
 * The dates an uploaded file's document gets: the batch's, or the replaced
 * document's own when the admin chose to keep them. The base generation never
 * changes, so a replayed step reads the same answer.
 */
export async function uploadedDocumentDates(
  db: SqlExecutor,
  batch: Pick<UploadBatchRow, "replaced_dates" | keyof DatesRow>,
  baseGenerationId: string | null,
  documentId: string,
): Promise<DocumentDates> {
  const kept = batch.replaced_dates === "keep" ? await documentDatesIn(db, baseGenerationId, documentId) : null;
  return kept ?? datesOf(batch);
}

/**
 * The batch an idempotency key already created, or null for a new key. A key
 * is bound to the whole normalized request: creator, readers, dates and the
 * exact set of files with their sizes. Replaying it with anything different is
 * rejected, so a retry can never hand back a batch with other readers or dates
 * than were asked for.
 * File order does not matter; the answer follows the order of the request.
 */
export async function resolveUploadReplay(
  db: SqlExecutor,
  input: Omit<CreateBatchInput, "generationId" | "requestId" | "now">,
): Promise<(UploadCreated & { generationId: string }) | null> {
  const existing = await db
    .prepare(
      `SELECT id, generation_id, created_by, access_scope, allowed_roles, allowed_departments,
              effective_date, review_by, replaced_dates, replaces_document
       FROM upload_batches WHERE idempotency_key = ?`,
    )
    .bind(input.idempotencyKey)
    .first<Omit<UploadBatchRow, "created_at" | "source_id">>();
  if (!existing) {
    return null;
  }
  const rows = await db
    .prepare(`SELECT id, file_name, byte_size, document_id FROM upload_files WHERE batch_id = ?`)
    .bind(existing.id)
    .all<{ id: string; file_name: string; byte_size: number; document_id: string }>();
  const stored = new Map(rows.results.map((row) => [row.file_name, row]));
  const same =
    existing.created_by === input.createdBy &&
    existing.access_scope === input.acl.accessScope &&
    existing.allowed_roles === JSON.stringify(input.acl.allowedRoles) &&
    existing.allowed_departments === JSON.stringify(input.acl.allowedDepartments) &&
    sameDates(datesOf(existing), input.dates ?? NO_DATES) &&
    existing.replaced_dates === (input.replacedDates ?? null) &&
    (existing.replaces_document === 1 ? rows.results[0]?.document_id : undefined) === input.replaces &&
    stored.size === input.files.length &&
    input.files.every((file) => stored.get(file.name)?.byte_size === file.size);
  if (!same) {
    throw new WorkerValidationError();
  }
  return {
    batchId: existing.id,
    generationId: existing.generation_id,
    files: input.files.map((file) => ({ id: stored.get(file.name)!.id, name: file.name })),
  };
}

/**
 * What holds a document in the draft: any upload but a failed one, whose content was already removed,
 * and an admin removal or reader change (src/lib/store/draft-actions.ts). Binds the generation id twice.
 */
const LIVE_DOCUMENT_HOLDERS = `SELECT f.document_id, f.file_name FROM upload_files f
  JOIN upload_batches b ON b.id = f.batch_id
  WHERE b.generation_id = ? AND f.stage <> 'failed'
  UNION ALL
  SELECT a.document_id, a.document_id FROM draft_actions a
  WHERE a.generation_id = ? AND a.document_id IS NOT NULL`;

/**
 * Creates a batch and its file rows in one atomic batch. The same
 * idempotency key with the same request returns the original ids; with a
 * different request it is rejected. A file whose document another live upload
 * of the draft already holds rejects the whole batch, and so does one that would
 * change a replaced document's dates without the admin's choice. The upload's
 * audit row joins the batch when `requestId` is given.
 */
export async function createUploadBatch(db: SqlExecutor, input: CreateBatchInput): Promise<UploadCreated> {
  const now = input.now ?? Date.now();
  const replay = await resolveUploadReplay(db, input);
  if (replay) {
    return { batchId: replay.batchId, files: replay.files };
  }
  const draft = await db
    .prepare(`SELECT base_generation_id FROM drafts WHERE generation_id = ?`)
    .bind(input.generationId)
    .first<{ base_generation_id: string | null }>();
  await assertReplacedDatesChosen(db, draft?.base_generation_id ?? null, input);
  const dates = input.dates ?? NO_DATES;
  const batchId = newBoundedId("ub");
  const files: UploadCreated["files"] = [];
  if (input.replaces !== undefined && (input.files.length !== 1 || input.replacedDates !== "keep")) {
    throw new Error("a replacement is one file that keeps the document's dates");
  }
  const documentIds: string[] = [];
  for (const file of input.files) {
    documentIds.push(input.replaces ?? (await uploadDocumentId(file.name)));
  }
  const documentList = documentIds.map(() => "?").join(", ");
  if (input.newDocuments && draft?.base_generation_id) {
    // The draft's base never changes, so there's nothing to race.
    const taken = await db
      .prepare(`SELECT 1 AS n FROM document_catalog WHERE generation_id = ? AND document_id IN (${documentList}) LIMIT 1`)
      .bind(draft.base_generation_id, ...documentIds)
      .first<{ n: number }>();
    if (taken) {
      throw new UploadNameTakenError();
    }
  }
  // Conditional on the draft still being open, and on none of its documents
  // being held by another live upload of the draft. The check is part of the
  // batch's first write, so a racing batch cannot slip in.
  const audit = auditFirst(
    db,
    input.requestId ? { adminPrincipalId: input.createdBy, requestId: input.requestId } : null,
    {
      action: "upload.create",
      targetType: "upload",
      targetId: batchId,
      before: null,
      after: {
        generationId: input.generationId,
        files: input.files.map((file, index) => ({ documentId: documentIds[index], name: file.name })),
      },
    },
    {
      sql: `${DRAFT_TAKES_CHANGES}
        AND NOT EXISTS (
          SELECT 1 FROM (${LIVE_DOCUMENT_HOLDERS}) held WHERE held.document_id IN (${documentList})
        )`,
      params: [input.generationId, input.generationId, input.generationId, ...documentIds],
    },
    now,
  );
  const statements = [
    ...audit.statements,
    db
      .prepare(
        `INSERT INTO upload_batches (
           id, generation_id, created_by, access_scope, allowed_roles, allowed_departments,
           idempotency_key, effective_date, review_by, replaced_dates, replaces_document, created_at
         ) SELECT ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?
         WHERE ${audit.condition.sql}`,
      )
      .bind(
        batchId,
        input.generationId,
        input.createdBy,
        input.acl.accessScope,
        JSON.stringify(input.acl.allowedRoles),
        JSON.stringify(input.acl.allowedDepartments),
        input.idempotencyKey,
        dates.effectiveDate,
        dates.reviewBy,
        input.replacedDates ?? null,
        input.replaces === undefined ? 0 : 1,
        now,
        ...(audit.condition.params as string[]),
      ),
  ];
  for (const [index, file] of input.files.entries()) {
    const fileId = newBoundedId("uf");
    files.push({ id: fileId, name: file.name });
    statements.push(
      db
        .prepare(
          `INSERT INTO upload_files (
             id, batch_id, file_name, byte_size, document_id, stage, created_at, updated_at
           ) SELECT ?, ?, ?, ?, ?, 'parsing', ?, ?
           WHERE EXISTS (SELECT 1 FROM upload_batches WHERE id = ?)`,
        )
        .bind(fileId, batchId, file.name, file.size, documentIds[index], now, now, batchId),
    );
  }
  // A draft that was being checked, or passed, goes back to building with this batch in it.
  statements.push(
    ...reopenStatements(
      db,
      input.generationId,
      { sql: `EXISTS (SELECT 1 FROM upload_batches WHERE id = ?)`, params: [batchId] },
      input.createdBy,
      now,
    ),
  );
  let results: Awaited<ReturnType<SqlExecutor["batch"]>>;
  try {
    results = await db.batch(statements);
  } catch (error) {
    // Two requests with one key raced and this one hit the unique key: answer
    // it as the replay it is. Anything else is a real failure.
    const winner = await resolveUploadReplay(db, input);
    if (winner) {
      return { batchId: winner.batchId, files: winner.files };
    }
    throw error;
  }
  if ((results[audit.statements.length]?.meta?.changes ?? 0) !== 1) {
    const held = await db
      .prepare(`SELECT document_id FROM (${LIVE_DOCUMENT_HOLDERS}) held WHERE held.document_id IN (${documentList}) LIMIT 1`)
      .bind(input.generationId, input.generationId, ...documentIds)
      .first<{ document_id: string }>();
    if (held) {
      if (input.newDocuments) {
        throw new UploadNameTakenError();
      }
      throw new UploadDocumentInDraftError(input.files[documentIds.indexOf(held.document_id)].name);
    }
    throw new WorkerValidationError("Promote or discard the current draft first.");
  }
  return { batchId, files };
}

export async function getUploadFile(db: SqlExecutor, fileId: string): Promise<UploadFileRow | null> {
  return db
    .prepare(
      `SELECT id, batch_id, file_name, byte_size, document_id, r2_key, stage, error_code,
              chunks_total, chunks_embedded, source_path, source_url
       FROM upload_files WHERE id = ?`,
    )
    .bind(fileId)
    .first<UploadFileRow>();
}

export async function getUploadBatch(db: SqlExecutor, batchId: string): Promise<UploadBatchRow | null> {
  return db
    .prepare(
      `SELECT id, generation_id, created_by, access_scope, allowed_roles, allowed_departments, created_at, source_id,
              effective_date, review_by, replaced_dates, replaces_document
       FROM upload_batches WHERE id = ?`,
    )
    .bind(batchId)
    .first<UploadBatchRow>();
}

/**
 * Attaches the stored object to its file. False when the file already left the
 * parsing stage (it expired or was failed) or its draft is no longer open and
 * being built: the object is then unwanted and the caller deletes it. The draft
 * check is part of the same UPDATE, so a discard that lands while the bytes
 * stream always wins.
 */
export async function recordUploadedObject(
  db: SqlExecutor,
  fileId: string,
  r2Key: string,
  now = Date.now(),
  /** Only when no object is attached yet: of two saves at once, one wins. */
  first = false,
): Promise<boolean> {
  const result = await db
    .prepare(
      `UPDATE upload_files SET r2_key = ?, updated_at = ?
       WHERE id = ? AND stage = 'parsing' AND source_path IS NULL ${first ? "AND r2_key IS NULL" : ""}
         AND EXISTS (
           SELECT 1 FROM upload_batches b
           JOIN drafts d ON d.generation_id = b.generation_id
           JOIN corpus_generations g ON g.id = d.generation_id
           WHERE b.id = upload_files.batch_id AND d.closed_at IS NULL AND g.state IN ('draft', 'indexing')
         )`,
    )
    .bind(r2Key, now, fileId)
    .run();
  return (result.meta?.changes ?? 0) > 0;
}

/**
 * Fails every file of the batch whose bytes never arrived, so a half-uploaded
 * batch cannot hold the draft open for ever. Files that arrived are untouched.
 */
export async function expireUndeliveredFiles(db: SqlExecutor, batchId: string, now = Date.now()): Promise<number> {
  const result = await db
    .prepare(
      `UPDATE upload_files SET stage = 'failed', error_code = 'NOT_RECEIVED', updated_at = ?
       WHERE batch_id = ? AND stage = 'parsing' AND r2_key IS NULL`,
    )
    .bind(now, batchId)
    .run();
  return result.meta?.changes ?? 0;
}

/** Files whose text arrived by `before` and that nothing has started to read. A synced file has its sync's job. */
export async function unreadFileIds(db: SqlExecutor, generationId: string, before: number): Promise<string[]> {
  const { results } = await db
    .prepare(
      `SELECT f.id FROM upload_files f JOIN upload_batches b ON b.id = f.batch_id
       WHERE b.generation_id = ? AND f.stage = 'parsing' AND f.r2_key IS NOT NULL AND f.source_path IS NULL
         AND f.updated_at <= ? ORDER BY f.created_at, f.id`,
    )
    .bind(generationId, before)
    .all<{ id: string }>();
  return results.map((row) => row.id);
}

/** Frees the key of a one-file batch that never got anywhere: its file failed, or its draft was discarded. */
export async function releaseFailedKey(db: SqlExecutor, idempotencyKey: string): Promise<void> {
  await db
    .prepare(
      `UPDATE upload_batches SET idempotency_key = idempotency_key || ':' || id
       WHERE idempotency_key = ? AND (
         EXISTS (SELECT 1 FROM upload_files f WHERE f.batch_id = upload_batches.id AND f.stage = 'failed')
         OR EXISTS (SELECT 1 FROM corpus_generations g WHERE g.id = upload_batches.generation_id AND g.state = 'failed')
       )`,
    )
    .bind(idempotencyKey)
    .run();
}

/** Stages only move forward; failed and ready are terminal. Returns true when the row moved. */
export async function advanceStage(
  db: SqlExecutor,
  fileId: string,
  stage: Exclude<UploadStage, "failed">,
  now = Date.now(),
): Promise<boolean> {
  const rank = STAGE_RANK[stage];
  const result = await db
    .prepare(
      `UPDATE upload_files SET stage = ?, updated_at = ?
       WHERE id = ? AND stage <> 'failed' AND stage <> 'ready'
         AND CASE stage WHEN 'parsing' THEN 0 WHEN 'chunking' THEN 1 WHEN 'embedding' THEN 2 ELSE 3 END < ?`,
    )
    .bind(stage, now, fileId, rank)
    .run();
  return (result.meta?.changes ?? 0) > 0;
}

export async function failUploadFile(
  db: SqlExecutor,
  fileId: string,
  code: UploadErrorCode,
  now = Date.now(),
): Promise<void> {
  await db
    .prepare(
      `UPDATE upload_files SET stage = 'failed', error_code = ?, updated_at = ?
       WHERE id = ? AND stage <> 'ready' AND stage <> 'failed'`,
    )
    .bind(code, now, fileId)
    .run();
}

export async function setChunksTotal(db: SqlExecutor, fileId: string, total: number, now = Date.now()): Promise<void> {
  await db
    .prepare(`UPDATE upload_files SET chunks_total = ?, chunks_embedded = 0, updated_at = ? WHERE id = ?`)
    .bind(total, now, fileId)
    .run();
}

/** Absolute and monotonic, so a replayed step cannot move the counter backwards. */
export async function setChunksEmbedded(db: SqlExecutor, fileId: string, embedded: number, now = Date.now()): Promise<void> {
  await db
    .prepare(
      `UPDATE upload_files SET chunks_embedded = MAX(chunks_embedded, ?), updated_at = ? WHERE id = ?`,
    )
    .bind(embedded, now, fileId)
    .run();
}

export async function markFileReady(db: SqlExecutor, fileId: string, now = Date.now()): Promise<void> {
  await db
    .prepare(
      `UPDATE upload_files SET stage = 'ready', chunks_embedded = COALESCE(chunks_total, chunks_embedded),
         updated_at = ?
       WHERE id = ? AND stage <> 'failed'`,
    )
    .bind(now, fileId)
    .run();
}

export async function getUploadStatus(db: SqlExecutor, batchId: string): Promise<UploadStatus> {
  const batch = await getUploadBatch(db, batchId);
  if (!batch) {
    throw new WorkerNotFoundError();
  }
  const rows = await db
    .prepare(
      `SELECT id, file_name, stage, error_code FROM upload_files WHERE batch_id = ? ORDER BY created_at, rowid`,
    )
    .bind(batchId)
    .all<{ id: string; file_name: string; stage: UploadStage; error_code: string | null }>();
  return {
    batchId,
    files: rows.results.map((row) => {
      const message = row.stage === "failed" ? uploadErrorMessage(row.error_code ?? "INTERNAL") : undefined;
      return {
        id: row.id,
        name: row.file_name,
        stage: row.stage,
        ...(message ? { errorMessage: message } : {}),
      };
    }),
  };
}
