import { describe, expect, it } from "vitest";

import { createCallOrder } from "./call-order";

type Deferred = { promise: Promise<number>; resolve: () => void; reject: () => void };

function deferred(value: number): Deferred {
  let resolve!: () => void;
  let reject!: () => void;
  const promise = new Promise<number>((ok, fail) => {
    resolve = () => ok(value);
    reject = () => fail(new Error(`work ${value} failed`));
  });
  return { promise, resolve, reject };
}

function permutations(values: number[]): number[][] {
  if (values.length <= 1) return [values];
  return values.flatMap((value, index) =>
    permutations([...values.slice(0, index), ...values.slice(index + 1)]).map((rest) => [value, ...rest]),
  );
}

const flush = async () => {
  for (let step = 0; step < 20; step += 1) await Promise.resolve();
};

describe("createCallOrder", () => {
  // Every finishing order of 1 to 5 calls, with every subset of failing
  // calls: commits happen exactly for the calls that succeeded, in the order
  // the calls started, and every call settles.
  it("commits in call order whatever order the work finishes in", async () => {
    for (let size = 1; size <= 5; size += 1) {
      const calls = Array.from({ length: size }, (_, index) => index);
      for (const finishOrder of permutations(calls)) {
        for (let failing = 0; failing < 1 << size; failing += 1) {
          const inCallOrder = createCallOrder();
          const committed: number[] = [];
          const works = calls.map(deferred);
          const outcomes = calls.map((call) =>
            inCallOrder(works[call]!.promise, (value) => {
              committed.push(value);
              return value;
            }).then(
              () => "ok",
              () => "failed",
            ),
          );
          for (const call of finishOrder) {
            if (failing & (1 << call)) works[call]!.reject();
            else works[call]!.resolve();
            await flush();
          }
          expect(await Promise.all(outcomes)).toEqual(
            calls.map((call) => (failing & (1 << call) ? "failed" : "ok")),
          );
          expect(committed).toEqual(calls.filter((call) => !(failing & (1 << call))));
        }
      }
    }
  });

  it("holds a finished call's commit until every earlier call settled", async () => {
    const inCallOrder = createCallOrder();
    const committed: number[] = [];
    const first = deferred(0);
    const second = deferred(1);
    void inCallOrder(first.promise, (value) => committed.push(value));
    const later = inCallOrder(second.promise, (value) => committed.push(value));

    second.resolve();
    await flush();
    expect(committed).toEqual([]);

    first.resolve();
    await later;
    expect(committed).toEqual([0, 1]);
  });

  it("gives up a place in line when the commit itself throws", async () => {
    const inCallOrder = createCallOrder();
    const committed: number[] = [];
    const failing = inCallOrder(Promise.resolve(0), () => {
      throw new Error("aborted");
    });
    const next = inCallOrder(Promise.resolve(1), (value) => committed.push(value));

    await expect(failing).rejects.toThrow("aborted");
    await next;
    expect(committed).toEqual([1]);
  });
});
