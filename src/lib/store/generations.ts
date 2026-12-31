export const GENERATION_STATES = [
  "draft",
  "indexing",
  "reconciling",
  "ready",
  "active",
  "archived",
  "failed",
] as const;

export type GenerationState = (typeof GENERATION_STATES)[number];

export type GenerationRecord = {
  id: string;
  state: GenerationState;
};

export class GenerationTransitionError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "GenerationTransitionError";
  }
}

const ALLOWED: Record<GenerationState, GenerationState[]> = {
  draft: ["indexing", "failed"],
  indexing: ["reconciling", "failed"],
  // Back to indexing: an upload draft takes another change and is checked again (decision 0018).
  reconciling: ["ready", "indexing", "failed"],
  ready: ["active", "indexing", "failed"],
  active: ["archived"],
  archived: [],
  failed: [],
};

export function assertTransition(from: GenerationState, to: GenerationState): void {
  if (!ALLOWED[from].includes(to)) {
    throw new GenerationTransitionError(`cannot transition generation from ${from} to ${to}`);
  }
}

export function promote(activeId: string | null, ready: GenerationRecord): { previousId: string | null; nextId: string } {
  if (ready.state !== "ready") {
    throw new GenerationTransitionError("only a ready generation can be promoted");
  }
  return { previousId: activeId, nextId: ready.id };
}

/**
 * Rollback moves the active pointer back to a retained previous generation: one
 * that was active before and was archived when another was promoted. Until the
 * scheduled job starts to empty it (src/lib/ingest/old-generations.ts, checked in
 * SQL by `rollbackGeneration`) its rows and its Vectorize namespace are all
 * there, so pointing at it again is enough. A draft that is open (being built, checked or mid-promotion) blocks
 * it, so a rollback never races a promotion or strands a draft on a base that
 * is no longer live. This is a pointer move, not a state transition: the
 * transition table above has no edge out of `archived`.
 */
export function rollback(activeId: string | null, previous: GenerationRecord, draftOpen: boolean): string {
  if (previous.state !== "archived") {
    throw new GenerationTransitionError("rollback requires a retained previous generation");
  }
  if (previous.id === activeId) {
    throw new GenerationTransitionError("rollback target is already active");
  }
  if (draftOpen) {
    throw new GenerationTransitionError("a draft is open; promote or discard it before rolling back");
  }
  return previous.id;
}

export function failGeneration(current: GenerationRecord, activeId: string | null): GenerationRecord {
  if (current.state === "active" || current.state === "archived") {
    throw new GenerationTransitionError("an active generation cannot fail in place");
  }
  if (current.id === activeId) {
    throw new GenerationTransitionError("a failed build must not change the active generation pointer");
  }
  assertTransition(current.state, "failed");
  return { ...current, state: "failed" };
}

export function canMarkReady(input: {
  auditStatus: "complete" | "partial" | "unsupported";
  auditClean: boolean;
  metadataIndexReady: boolean;
  dimensions: number;
  expectedDimensions: number;
}): void {
  if (input.auditStatus !== "complete" || !input.auditClean) {
    throw new GenerationTransitionError("partial or moving audits block promotion");
  }
  if (!input.metadataIndexReady) {
    throw new GenerationTransitionError("acl_group metadata index is not ready");
  }
  if (input.dimensions !== input.expectedDimensions) {
    throw new GenerationTransitionError("embedding dimensions do not match the generation");
  }
}

export const UPSERT_CHUNK_SQL = `INSERT INTO chunks (
  chunk_id, document_id, document_version_id, generation_id, heading, chunk_index,
  content, start_offset, end_offset, content_digest, vector_id, acl_group,
  access_scope, allowed_roles, allowed_departments, metadata, created_at
) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
ON CONFLICT(chunk_id) DO UPDATE SET
  document_id = excluded.document_id,
  document_version_id = excluded.document_version_id,
  generation_id = excluded.generation_id,
  heading = excluded.heading,
  chunk_index = excluded.chunk_index,
  content = excluded.content,
  start_offset = excluded.start_offset,
  end_offset = excluded.end_offset,
  content_digest = excluded.content_digest,
  vector_id = excluded.vector_id,
  acl_group = excluded.acl_group,
  access_scope = excluded.access_scope,
  allowed_roles = excluded.allowed_roles,
  allowed_departments = excluded.allowed_departments,
  metadata = excluded.metadata`;

export const PROMOTE_SQL = `UPDATE corpus_state
SET active_generation_id = ?
WHERE singleton = 1
  AND ? IN (SELECT id FROM corpus_generations WHERE id = ? AND state = 'ready')`;
