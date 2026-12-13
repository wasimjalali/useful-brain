import path from "node:path";
import { describe, expect, it } from "vitest";

import { loadBrightwellCorpus } from "./brightwell-corpus";
import { MANUAL_EVAL_SET } from "./manual-eval-set";

describe("the manual eval battery", () => {
  const corpus = loadBrightwellCorpus();
  const files = new Set(corpus.map((document) => path.basename(document.file)));

  it("only asks for citations from documents in the seeded corpus", () => {
    const sources = MANUAL_EVAL_SET.flatMap((item) => ("mustCiteSource" in item.assertion ? [item.assertion.mustCiteSource] : []));
    expect(sources.length).toBeGreaterThan(0);
    expect(sources.filter((source) => !files.has(source))).toEqual([]);
  });

  it("names no other company", () => {
    const text = MANUAL_EVAL_SET.map((item) => `${item.question} ${item.expectation}`).join("\n");
    expect(text).not.toMatch(/northwind|austin/i);
  });
});
