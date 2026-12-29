import { describe, expect, it } from "vitest";

import { askedQuestion } from "../eval/asked-questions";
import { caseOutcomes, type StoredEvalCase } from "./eval-runs";

describe("caseOutcomes", () => {
  const [priorities] = askedQuestion("bw010").expectedDocumentIds;
  const catalog = "bw_engineering_relay_connector_catalog"; // states the same facts as the expected document
  const citing = (...citedDocumentIds: string[]): StoredEvalCase => ({
    id: "bw010",
    category: "single_doc",
    status: "fail",
    answerType: "grounded",
    citedDocumentIds,
    latencyMs: 1000,
  });
  const expected = (cited: string[], readable: [string, string][]) =>
    caseOutcomes([citing(...cited)], [], new Map(readable)).cases[0];

  it("names the document an answer cited as the right one when it states the same as the expected one", () => {
    const all: [string, string][] = [[priorities, "Priorities"], [catalog, "Catalog"], ["bw_other", "Other"]];
    expect(expected([catalog], all)).toMatchObject({ expected: ["Catalog"], cited: ["Catalog"] });
    expect(expected(["bw_other"], all)).toMatchObject({ expected: ["Priorities"], cited: ["Other"] });
    expect(expected([], all)).toMatchObject({ expected: ["Priorities"], cited: [] });
  });

  it("never tells an admin the title of a cited document they can't read", () => {
    expect(expected([catalog], [[priorities, "Priorities"]])).toMatchObject({ expected: [], cited: [], citedHidden: true });
  });
});
