/**
 * A document version's `r2_key` names a stored file only under these prefixes: an upload's
 * (workers/brain/src/routes/admin-sources.ts) and a synced file's (`syncedObjectKey`). Indexing reads the object
 * before it writes the version, so such a key was always stored. A seeded document, and a document re-indexed
 * before re-indexing kept the key, hold `corpus/...` instead, which names nothing.
 */
const STORED = `(r2_key GLOB 'uploads/*' OR r2_key GLOB 'connectors/*')`;

/**
 * Scalar subquery for the R2 key of the original of one document as a generation holds it, or NULL when it has none.
 * A version without a stored key was copied or re-indexed from its draft's base generation, so the search goes back
 * through those, and stops at the first stored key: an older file the document replaced is never found.
 */
export function originalKeySql(generationId: string, documentId: string): { sql: string; params: string[] } {
  return {
    sql: `(WITH RECURSIVE lineage (generation_id, r2_key) AS (
             SELECT generation_id, r2_key FROM document_versions WHERE generation_id = ? AND document_id = ?
             UNION
             SELECT v.generation_id, v.r2_key FROM lineage l
             JOIN drafts d ON d.generation_id = l.generation_id
             JOIN document_versions v ON v.generation_id = d.base_generation_id AND v.document_id = ?
             WHERE NOT ${STORED.replaceAll("r2_key", "l.r2_key")}
           )
           SELECT r2_key FROM lineage WHERE ${STORED})`,
    params: [generationId, documentId, documentId],
  };
}

/** `attachment` with the file's own name: a plain ASCII one, and the exact one as RFC 5987 encodes it. */
export function attachmentDisposition(fileName: string): string {
  const ascii = fileName.replace(/[^\x20-\x7e]|["\\%]/g, "_");
  const encoded = encodeURIComponent(fileName).replace(
    /['()*]/g,
    (char) => `%${char.charCodeAt(0).toString(16).toUpperCase()}`,
  );
  return `attachment; filename="${ascii}"; filename*=UTF-8''${encoded}`;
}
