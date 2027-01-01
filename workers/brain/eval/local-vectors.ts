import type { VectorizeIndex } from "../../../src/lib/retrieve/cloudflare-pipeline";

type Vector = { id: string; namespace: string; aclGroup: string; values: number[] };

/**
 * Vectorize's part in retrieval, kept in a database on this machine: the nearest vectors of one library that the asker's
 * groups may read. It compares every vector, where Vectorize's own search is approximate, so an eval on it can find a
 * neighbour the real index would miss. Everything after it is the app's own.
 */
export async function openLocalVectors(db: D1Database): Promise<VectorizeIndex> {
  await db.prepare(`CREATE TABLE IF NOT EXISTS eval_vectors (id TEXT PRIMARY KEY, namespace TEXT NOT NULL, acl_group TEXT NOT NULL, "values" TEXT NOT NULL)`).run();
  // The rows and not their promise: a promise of one request can't always be awaited in another.
  let loaded: Vector[] | null = null;
  const load = async () => {
    const { results } = await db
      .prepare(`SELECT id, namespace, acl_group AS aclGroup, "values" FROM eval_vectors`)
      .all<Omit<Vector, "values"> & { values: string }>();
    return results.map((row) => ({ ...row, values: JSON.parse(row.values) as number[] }));
  };
  return {
    async query(vector, { topK, namespace, filter }) {
      const groups = (filter.acl_group as { $in: string[] }).$in;
      const length = Math.hypot(...vector);
      const matches = (loaded ??= await load())
        .filter((row) => row.namespace === namespace && groups.includes(row.aclGroup))
        .map((row) => ({
          id: row.id,
          score: row.values.reduce((sum, value, index) => sum + value * vector[index], 0) / (Math.hypot(...row.values) * length),
        }))
        .sort((left, right) => right.score - left.score)
        .slice(0, topK);
      return { matches };
    },
    async upsert(vectors) {
      await db.batch(
        vectors.map(({ id, namespace, metadata, values }) =>
          db
            .prepare(`INSERT OR REPLACE INTO eval_vectors (id, namespace, acl_group, "values") VALUES (?, ?, ?, ?)`)
            .bind(id, namespace, metadata!.acl_group, JSON.stringify(values)),
        ),
      );
      loaded = null;
      return { mutationId: crypto.randomUUID() };
    },
  };
}
