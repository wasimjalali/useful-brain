/** The corpus D1 as a local SQLite file, read-only, with the few D1 methods the search code calls. */
import { createRequire } from "node:module";

import type { CorpusSql } from "../../../src/lib/retrieve/cloudflare-pipeline";

// The repo's Node types are older than node:sqlite.
const { DatabaseSync } = createRequire(__filename)("node:sqlite") as {
  DatabaseSync: new (file: string, options: { readOnly: boolean }) => {
    prepare(sql: string): { all(...values: unknown[]): unknown[]; get(...values: unknown[]): unknown };
  };
};

export function openCorpus(file: string): CorpusSql {
  const db = new DatabaseSync(file, { readOnly: true });
  return {
    prepare: (sql) => {
      const statement = db.prepare(sql);
      const bind = (...values: unknown[]) => {
        return {
          all: async <T>() => ({ results: statement.all(...values) as T[] }),
          first: async <T>() => (statement.get(...values) ?? null) as T | null,
        };
      };
      // D1 also runs a statement that was never bound.
      return { bind, ...bind() };
    },
  };
}
