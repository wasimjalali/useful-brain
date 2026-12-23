import { canAccessChunk, readableCatalogRow, type Principal } from "../acl/access";
import type { RecentChange } from "../contracts/to-fix";
import { adminAuditStatement } from "./admin-audit";
import type { OperationsDatabase } from "./conversations";
import type { AdminChange, SqlExecutor } from "./corpus-d1";
import { fileNameOf } from "./document-catalog";
import { stillLive } from "./live-text";
import { findQuestion, loadGrants, peopleOf, questionId } from "./to-fix";

/** The most offered from the draft, and the newest that went live: a big draft never hides those. */
const CHANGES_MAX = 500;

type ChangeRow = {
  file_id: string;
  document_id: string;
  generation_id: string;
  title: string;
  file_name: string;
  live_at: number | null;
  access_scope: string;
  allowed_roles: string;
  allowed_departments: string;
};

type Change = RecentChange & { generationId: string };

/**
 * Documents that may answer a question now: the ones in the open draft, and the ones that went live after anyone it
 * affects last asked, however they got there. Only what this admin can read, and never a private document. A version
 * that isn't the live text any more (a newer one, a rollback) isn't one. A promoted draft closed when it went live; a
 * rollback to it moves its `promoted_at`, so that says nothing about what's new. Null when the question isn't a problem now.
 */
export async function loadRecentChanges(input: {
  operations: OperationsDatabase;
  corpus: SqlExecutor;
  principal: Principal;
  question: string;
  now: number;
}): Promise<{ key: string; people: number; changes: Change[] } | null> {
  const { operations, corpus, principal, question, now } = input;
  const group = await findQuestion(operations, question, now);
  if (!group) {
    return null;
  }
  const readable = readableCatalogRow(principal);
  const [people, { results }] = await Promise.all([
    loadGrants(operations, peopleOf(group)),
    corpus
      .prepare(
        `SELECT * FROM (
           SELECT f.id AS file_id, f.document_id, g.id AS generation_id, c.title, c.file_name,
                  d.closed_at AS live_at,
                  c.access_scope, c.allowed_roles, c.allowed_departments,
                  ROW_NUMBER() OVER (PARTITION BY d.closed_at IS NULL ORDER BY d.closed_at DESC, c.title, f.id) AS place
           FROM upload_files f
           JOIN upload_batches b ON b.id = f.batch_id
           JOIN corpus_generations g ON g.id = b.generation_id
           JOIN drafts d ON d.generation_id = g.id
           JOIN document_catalog c ON c.document_id = f.document_id AND c.generation_id = CASE
             WHEN d.closed_at IS NULL THEN g.id
             ELSE (SELECT active_generation_id FROM corpus_state WHERE singleton = 1) END
           WHERE f.stage = 'ready' AND c.access_scope <> 'private'
             AND CASE WHEN d.closed_at IS NULL THEN g.state <> 'failed'
               ELSE g.state IN ('active', 'archived') AND d.closed_at > ? AND ${stillLive("c", "g")} END
             AND ${readable.sql}
         ) WHERE place <= ? ORDER BY live_at IS NOT NULL, place`,
      )
      .bind(group.lastAt, ...readable.params, CHANGES_MAX)
      .all<ChangeRow>(),
  ]);
  return {
    key: group.key,
    people: people.length,
    changes: results.map((row) => ({
      fileId: row.file_id,
      documentId: row.document_id,
      generationId: row.generation_id,
      title: row.title,
      fileName: fileNameOf(row.file_name),
      liveAt: row.live_at,
      readable: people.filter((person) =>
        canAccessChunk(person, {
          accessScope: row.access_scope,
          allowedRoles: JSON.parse(row.allowed_roles) as string[],
          allowedDepartments: JSON.parse(row.allowed_departments) as string[],
        }).allowed,
      ).length,
    })),
  };
}

/**
 * Ties a question to a document that changed, as if the fix had been made on To fix: it waits for the draft, then the
 * people it affects are told. Marked again after an earlier mark was settled, it waits again. While one waits, a second
 * changes nothing.
 */
export async function markQuestionFixed(
  db: OperationsDatabase,
  input: { key: string; change: { fileId: string; generationId: string; documentId: string }; by: AdminChange; now: number },
): Promise<void> {
  const { key, change, by, now } = input;
  const targetId = await questionId(key);
  const id = `${change.fileId}.${targetId}`;
  const audit = adminAuditStatement(
    db,
    {
      adminPrincipalId: by.adminPrincipalId,
      action: "question.fixed",
      targetType: "question",
      targetId,
      before: null,
      after: { documentId: change.documentId },
      requestId: by.requestId,
    },
    { sql: `NOT EXISTS (SELECT 1 FROM question_marks WHERE id = ? AND status = 'waiting')`, params: [id] },
    now,
  );
  await db.batch([
    audit.statement,
    db
      .prepare(
        `INSERT INTO question_marks (id, file_id, question_normalized, generation_id, document_id, created_by, created_at)
         SELECT ?, ?, ?, ?, ?, ?, ? WHERE ${audit.ifAudited.sql}
         ON CONFLICT (id) DO UPDATE SET
           status = 'waiting', settled_at = NULL, created_by = excluded.created_by, created_at = excluded.created_at`,
      )
      .bind(id, change.fileId, key, change.generationId, change.documentId, by.adminPrincipalId, now, ...audit.ifAudited.params),
  ]);
}
