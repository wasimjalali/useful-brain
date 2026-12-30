// @vitest-environment node
import { createHash } from "node:crypto";
import { describe, expect, it, vi } from "vitest";

import { DICTATION_MODEL_NAMES, DICTATION_MODEL_VERSION } from "../src/lib/dictation/model";
import { copyModel, FILES, modelBucket, r2Bucket } from "./dictation-model.mjs";

const hash = (algorithm: string, text: string) => createHash(algorithm).update(text).digest("hex");
const file = (text: string) => ({ source: `from/${text}`, bytes: text.length, sha256: hash("sha256", text), md5: hash("md5", text) });
const files = { a: file("one"), b: file("three") };
const key = (name: string) => `dictation-model/${DICTATION_MODEL_VERSION}/${name}`;
const held = (text: string) => ({ size: text.length, etag: hash("md5", text) });

/** A bucket that keeps what it's given, as R2 does. */
function bucketOf(objects: Record<string, { size: number; etag: string }>) {
  const stored = new Map(Object.entries(objects));
  return {
    list: vi.fn(async () => new Map(stored)),
    put: vi.fn(async (name: string, bytes: Uint8Array) => { stored.set(name, held(new TextDecoder().decode(bytes))); }),
  };
}
const publisher = async (url: URL | string) => new Response(new URL(url).pathname.split("/").at(-1));
const quiet = { files, download: publisher as typeof fetch, log: () => {} };

describe("copying the model", () => {
  it("copies what's missing or not the pinned file, and nothing on the next run", async () => {
    // The right length and the wrong bytes.
    const bucket = bucketOf({ [key("a")]: held("two") });
    expect(await copyModel(bucket, quiet)).toEqual([key("a"), key("b")]);
    expect(await copyModel(bucket, quiet)).toEqual([]);
    expect(bucket.put).toHaveBeenCalledTimes(2);
  });

  it("stores nothing that doesn't match its hash, and stops when the publisher refuses", async () => {
    const bucket = bucketOf({});
    await expect(copyModel(bucket, { ...quiet, download: async () => new Response("two") })).rejects.toThrow("expected 3");
    await expect(copyModel(bucket, { ...quiet, download: async () => new Response(null, { status: 404 }) })).rejects.toThrow("answered 404");
    expect(bucket.put).not.toHaveBeenCalled();
  });

  it("fails when R2 doesn't hold what was sent", async () => {
    await expect(copyModel({ ...bucketOf({}), put: async () => {} }, quiet)).rejects.toThrow("a: R2 holds nothing");
  });

  it("covers every file the browser asks for, the licence and the notice, each with both hashes", () => {
    expect(Object.keys(FILES).sort()).toEqual([...DICTATION_MODEL_NAMES, "LICENSE", "NOTICE.md"].sort());
    for (const { sha256, md5 } of Object.values(FILES)) expect([sha256, md5]).toEqual([expect.stringMatching(/^[0-9a-f]{64}$/), expect.stringMatching(/^[0-9a-f]{32}$/)]);
  });
});

describe("the bucket", () => {
  it("is the target's own documents bucket in the EU, and the demo has none", () => {
    expect(modelBucket("staging")).toMatchObject({ name: "useful-brain-sources-staging", jurisdiction: "eu" });
    expect(() => modelBucket("demo")).toThrow("binds 0 R2 buckets");
    expect(() => modelBucket("production")).toThrow("unknown target");
  });

  it("is asked for in its jurisdiction, page by page, with the slashes of a key kept", async () => {
    const asked: Array<[string, string, string | null]> = [];
    const call = async (url: string, init: RequestInit) => {
      asked.push([init.method ?? "GET", url, new Headers(init.headers).get("cf-r2-jurisdiction")]);
      if (init.method === "PUT") return Response.json({ success: true, result: {} });
      return url.includes("cursor=next")
        ? Response.json({ success: true, result: [{ key: "p/b", size: 5, etag: "e2" }], result_info: { is_truncated: false } })
        : Response.json({ success: true, result: [{ key: "p/a", size: 3, etag: "e1" }], result_info: { is_truncated: true, cursor: "next" } });
    };
    const bucket = r2Bucket({ accountId: "acct", token: "t", name: "files", jurisdiction: "eu", call: call as typeof fetch });
    expect([...(await bucket.list("p/"))]).toEqual([["p/a", { size: 3, etag: "e1" }], ["p/b", { size: 5, etag: "e2" }]]);
    await bucket.put("p/a b", new Uint8Array([1]));
    expect(asked.at(-1)).toEqual(["PUT", "https://api.cloudflare.com/client/v4/accounts/acct/r2/buckets/files/objects/p/a%20b", "eu"]);
    expect(asked.every(([, , jurisdiction]) => jurisdiction === "eu")).toBe(true);
  });

  it.each([
    ["a refusal", () => Response.json({ success: false, errors: [{ message: "no access" }] }, { status: 403 }), "R2 answered 403 for files: no access"],
    ["a gateway's error page", () => new Response("<html>", { status: 502 }), "R2 answered 502 for files"],
  ])("fails loud on %s", async (_what, answer, message) => {
    const bucket = r2Bucket({ accountId: "a", token: "t", name: "files", jurisdiction: "eu", call: (async () => answer()) as typeof fetch });
    await expect(bucket.list("")).rejects.toThrow(message);
  });
});
