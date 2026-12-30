import { describe, expect, it } from "vitest";

import { parseRange } from "./byte-range";

const whole = { kind: "whole" };
const none = { kind: "unsatisfiable" };
const part = (start: number, end: number) => ({ kind: "part", start, end });

describe("parseRange, of a 10-byte file", () => {
  it.each([
    [null, whole],
    ["bytes=0-3", part(0, 3)],
    ["Bytes=4-", part(4, 9)],
    ["bytes=8-99", part(8, 9)],
    ["bytes=-3", part(7, 9)],
    ["bytes=-99", part(0, 9)],
    ["bytes=10-", none],
    ["bytes=99999999999999999999999-", none],
    ["bytes=-0", none],
    // Not one byte range: ignored, so the whole file goes out.
    ["bytes=5-2", whole],
    ["bytes=0-1,4-5", whole],
    ["bytes=-", whole],
    ["bytes=a-b", whole],
    ["items=0-3", whole],
  ])("reads %j", (header, expected) => {
    expect(parseRange(header, 10)).toEqual(expected);
  });
});
