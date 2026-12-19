/**
 * Counts the D1 round trips on a request's critical path. Page latency scales with
 * sequential round trips (each one costs a network hop to the database), not with
 * how many queries run side by side, so each call is placed in a "wave": one after
 * the deepest call that had finished when it started. Queries started together share
 * a wave; a query that waits on another lands one wave deeper. `depth` is the number
 * of waves, `calls` the requests sent (a batch counts once) and `statements` the SQL statements they carried (a
 * batch counts each of its statements), which is where D1's own query time goes.
 */
export type RoundTripMeter = { depth: number; calls: number; statements: number; reset(): void };

type AnyStatement = {
  bind(...values: unknown[]): AnyStatement;
  first(...args: unknown[]): Promise<unknown>;
  all(...args: unknown[]): Promise<unknown>;
  run(...args: unknown[]): Promise<unknown>;
  raw(...args: unknown[]): Promise<unknown>;
};
type AnyDatabase = {
  prepare(query: string): AnyStatement;
  batch(statements: AnyStatement[]): Promise<unknown>;
};

export function createRoundTripMeter(): RoundTripMeter & {
  wrap<T>(db: T): T;
} {
  let finishedDepth = 0;
  const state = { depth: 0, calls: 0, statements: 0 };
  const originals = new WeakMap<object, AnyStatement>();

  async function track<R>(send: () => Promise<R>, statements = 1): Promise<R> {
    const wave = finishedDepth + 1;
    state.calls += 1;
    state.statements += statements;
    try {
      return await send();
    } finally {
      finishedDepth = Math.max(finishedDepth, wave);
      state.depth = Math.max(state.depth, wave);
    }
  }

  function wrapStatement(statement: AnyStatement): AnyStatement {
    const wrapped: AnyStatement = {
      bind: (...values) => wrapStatement(statement.bind(...values)),
      first: (...args) => track(() => statement.first(...args)),
      all: (...args) => track(() => statement.all(...args)),
      run: (...args) => track(() => statement.run(...args)),
      raw: (...args) => track(() => statement.raw(...args)),
    };
    originals.set(wrapped, statement);
    return wrapped;
  }

  return {
    get depth() {
      return state.depth;
    },
    get calls() {
      return state.calls;
    },
    get statements() {
      return state.statements;
    },
    reset() {
      finishedDepth = 0;
      state.depth = 0;
      state.calls = 0;
      state.statements = 0;
    },
    wrap<T>(db: T): T {
      const database = db as unknown as AnyDatabase;
      const wrapped: AnyDatabase = {
        prepare: (query) => wrapStatement(database.prepare(query)),
        batch: (statements) =>
          track(
            () => database.batch(statements.map((statement) => originals.get(statement) ?? statement)),
            statements.length,
          ),
      };
      return wrapped as unknown as T;
    },
  };
}
