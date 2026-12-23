import { describe, expect, it } from "vitest";

import type { DocumentReaders } from "../contracts/library";
import { reachesPast, reachOf, startingReaders } from "./readers";

const everyone = { kind: "everyone", names: [] } as const;
const hr = { kind: "departments", names: ["hr"] } as const;
const both = { kind: "departments", names: ["hr", "support"] } as const;
const managers = { kind: "roles", names: ["manager"] } as const;
const mutable = <T extends { names: readonly string[] }>(readers: T) => ({ ...readers, names: [...readers.names] }) as never;

describe("fix readers", () => {
  it("counts who a document would reach", () => {
    const people = [
      { roles: ["standard"], departments: ["hr"] },
      { roles: ["manager"], departments: ["support"] },
      { roles: ["standard"], departments: [] },
    ];
    expect([everyone, hr, both, managers].map((readers) => reachOf(mutable(readers), people))).toEqual([3, 1, 2, 1]);
  });

  it("knows when readers go past a source's own, and says so whenever it can't be sure", () => {
    expect(reachesPast(mutable(everyone), mutable(hr))).toBe(true);
    expect(reachesPast(mutable(both), mutable(hr))).toBe(true);
    expect(reachesPast(mutable(managers), mutable(hr))).toBe(true);
    expect(reachesPast(mutable(hr), mutable(both))).toBe(false);
    expect(reachesPast(mutable(everyone), mutable(everyone))).toBe(false);
  });

  it("starts from the first restricted source's readers", () => {
    const from = (...readers: unknown[]) => startingReaders(readers.map((item) => ({ readers: item as DocumentReaders })));
    expect(from(everyone, managers, hr)).toEqual(managers);
    expect(from(everyone)).toEqual({ kind: "everyone" });
    expect(from()).toEqual({ kind: "everyone" });
  });
});
