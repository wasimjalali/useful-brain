/**
 * Eval-only Worker for evals/attach, started by evals/attach/run.sh and never deployed. It's the real Brain on local data,
 * with three things swapped: OpenRouter is behind a hard stop, a chat's file is read by Ingestion's own reader in here,
 * and the library's vectors are kept locally, so no shared index is touched.
 */
import { callsAfter, ledgerState, meteredAi, openLedger, type Ai, type Ledger } from "../../../evals/attach/meter";
import { createOpenRouterRunner } from "../../../src/lib/models/openrouter";
import type { VectorizeIndex } from "../../../src/lib/retrieve/cloudflare-pipeline";
import { readFileText } from "../../ingestion/src/file-text";
import brain, { type BrainEnv } from "../src";

export { ApprovalWorkflow, ConversationRunLock } from "../src";

/** `PAID` stands in for OpenRouter in a test. */
export type AttachEvalEnv = Omit<BrainEnv, "VECTORIZE"> & { LEDGER: D1Database; PAID?: Ai };
type Vector = { id: string; namespace: string; aclGroup: string; values: number[] };

/** Vectorize's part in retrieval: the nearest vectors of one library that the asker's groups may read. */
function localVectors(db: D1Database): VectorizeIndex {
  let loaded: Promise<Vector[]> | null = null;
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
      const matches = (await (loaded ??= load()))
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
      loaded = null;
      await db.batch(
        vectors.map(({ id, namespace, metadata, values }) =>
          db
            .prepare(`INSERT OR REPLACE INTO eval_vectors (id, namespace, acl_group, "values") VALUES (?, ?, ?, ?)`)
            .bind(id, namespace, metadata!.acl_group, JSON.stringify(values)),
        ),
      );
      return { mutationId: crypto.randomUUID() };
    },
  };
}

let vectors: VectorizeIndex | null = null;
/** Whether the money stop has refused a call in this run. */
let capReached = false;

const worker = {
  async fetch(request: Request, env: AttachEvalEnv, ctx: ExecutionContext): Promise<Response> {
    const { pathname, searchParams } = new URL(request.url);
    const operations = env.OPERATIONS_DB as unknown as D1Database;
    const ledger = env.LEDGER as unknown as Ledger;
    if (pathname === "/eval/prepare") {
      capReached = false;
      await openLedger(ledger);
      await env.LEDGER.prepare(
        `CREATE TABLE IF NOT EXISTS eval_vectors (id TEXT PRIMARY KEY, namespace TEXT NOT NULL, acl_group TEXT NOT NULL, "values" TEXT NOT NULL)`,
      ).run();
      // The admin's switch, for this local Brain only.
      await operations.prepare(`UPDATE connector_states SET status = 'active', revoked_at = NULL, revoked_by = NULL WHERE connector_id = 'chat-files'`).run();
    }
    if (pathname === "/eval/prepare" || pathname === "/eval/state") {
      const stored = await env.LEDGER.prepare(`SELECT COUNT(*) AS vectors FROM eval_vectors`).first<number>("vectors");
      return Response.json({ ...(await ledgerState(ledger)), capReached, vectors: stored });
    }
    if (pathname === "/eval/calls") return Response.json(await callsAfter(ledger, Number(searchParams.get("after"))));
    if (pathname === "/eval/file-text") {
      const text = await operations.prepare(`SELECT text FROM chat_files WHERE id = ?`).bind(searchParams.get("id")).first<string>("text");
      return Response.json({ text });
    }
    // The eval adds more files than one person may in a day.
    if (pathname === "/chat-files") await operations.prepare(`DELETE FROM chat_file_people`).run();
    const paid = env.PAID ?? createOpenRouterRunner({ apiKey: env.OPENROUTER_API_KEY ?? "" });
    const ai = meteredAi(paid, ledger, () => (capReached = true));
    const swapped = {
      ...env,
      // Brain has no way to a model but the one behind the stop.
      OPENROUTER_API_KEY: undefined,
      PAID: undefined,
      MODELS: ai,
      VECTORIZE: (vectors ??= localVectors(env.LEDGER)),
      DRIVE_ACCESS: { readFile: (file: Parameters<typeof readFileText>[1]) => readFileText(ai as Parameters<typeof readFileText>[0], file) },
    };
    return brain.fetch(request as never, swapped as never, ctx);
  },
};

export default worker;
