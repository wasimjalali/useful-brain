/**
 * Counts the D1 round trips on a request's critical path. Page latency scales with
 * sequential round trips (each one costs a network hop to the database), not with
 * how many queries run side by side, so each call is placed in a "wave": one after
 * the deepest call that had finished when it started. Queries started together share
 * a wave; a query that waits on another lands one wave deeper. `depth` is the number
 * of waves, `calls` the requests sent (a batch counts once) and `statements` the SQL statements they carried (a
 * batch counts each of its statements), which is where D1's own query time goes. `track` meters any
 * other round trip (a Durable Object call) the same way. `reset` starts a fresh count:
 * a call still in flight from before it is ignored when it finishes. `settled` resolves
 * once no metered call is in flight.
 */
export type RoundTripMeter = {
  depth: number;
  calls: number;
  statements: number;
  reset(): void;
  track<R>(send: () => Promise<R>): Promise<R>;
  settled(): Promise<void>;
};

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
  let epoch = 0;
  const state = { depth: 0, calls: 0, statements: 0 };
  const originals = new WeakMap<object, AnyStatement>();
  const inFlight = new Set<Promise<unknown>>();

  async function track<R>(send: () => Promise<R>, statements = 1): Promise<R> {
    const wave = finishedDepth + 1;
    const startedIn = epoch;
    state.calls += 1;
    state.statements += statements;
    const sent = send();
    inFlight.add(sent);
    try {
      return await sent;
    } finally {
      inFlight.delete(sent);
      if (startedIn === epoch) {
        finishedDepth = Math.max(finishedDepth, wave);
        state.depth = Math.max(state.depth, wave);
      }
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
      epoch += 1;
      finishedDepth = 0;
      state.depth = 0;
      state.calls = 0;
      state.statements = 0;
    },
    track,
    async settled() {
      while (inFlight.size > 0) {
        await Promise.allSettled([...inFlight]);
      }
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
