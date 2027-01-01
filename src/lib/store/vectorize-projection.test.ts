import { describe, expect, it } from "vitest";

import { assertFilterSize, assertVectorizeQuery } from "./vectorize-projection";

describe("Vectorize projection", () => {
  it("requires generation namespace and acl_group, and a filter under 2048 bytes", () => {
    expect(() => assertVectorizeQuery({})).toThrow(/generation namespace/);
    expect(() => assertVectorizeQuery({ namespace: "ns" })).toThrow(/acl_group/);
    expect(() =>
      assertVectorizeQuery({ namespace: "ns", filter: { acl_group: { $in: ["abc"] } } }),
    ).not.toThrow();
    expect(() => assertFilterSize("x".repeat(2047))).not.toThrow();
    expect(() => assertFilterSize("x".repeat(2048))).toThrow(/2048/);
  });
});
