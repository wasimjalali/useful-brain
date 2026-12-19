/**
 * Commits the results of concurrent calls in the order the calls started,
 * whatever order their work finishes in. Each call takes its place in line
 * synchronously when it starts; its commit runs only after every earlier
 * call settled. A call whose work or commit fails still gives up its place,
 * and reports its failure only once every earlier call settled, so neither a
 * later commit nor a later failure overtakes an earlier call.
 *
 * Parallel search_knowledge calls use this so citation labels, the evidence
 * ledger and the search trace come out exactly as in a one-at-a-time run.
 */
export function createCallOrder(): <R, T>(work: Promise<R>, commit: (result: R) => T) => Promise<T> {
  let tail: Promise<void> = Promise.resolve();
  return async (work, commit) => {
    const earlier = tail;
    let settle!: () => void;
    const settled = new Promise<void>((resolve) => {
      settle = resolve;
    });
    tail = earlier.then(() => settled);
    try {
      let result: Awaited<typeof work>;
      try {
        result = await work;
      } catch (error) {
        // A failed call reports its failure only after every earlier call settled too,
        // as it would in a one-at-a-time run.
        await earlier;
        throw error;
      }
      await earlier;
      return await commit(result);
    } finally {
      settle();
    }
  };
}
