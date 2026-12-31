// @vitest-environment node
import { createHash } from "node:crypto";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { DICTATION_MODEL_NAMES, DICTATION_MODEL_VERSION } from "../src/lib/dictation/model";
import { copyModel, FILES, modelBucket, r2Bucket, request } from "./dictation-model.mjs";

const file = (text: string) => ({ source: `from/${text}`, bytes: text.length, sha256: createHash("sha256").update(text).digest("hex") });
const files = { a: file("one"), b: file("three") };
const key = (name: string) => `dictation-model/${DICTATION_MODEL_VERSION}/${name}`;
const text = (bytes: Uint8Array) => new TextDecoder().decode(bytes);

/** A bucket that keeps what it's given, as R2 does. */
function bucketOf(objects: Record<string, string>) {
  const stored = new Map(Object.entries(objects));
  return {
    stored,
    sizes: vi.fn(async () => new Map([...stored].map(([name, held]) => [name, held.length]))),
    get: vi.fn(async (name: string) => new TextEncoder().encode(stored.get(name))),
    put: vi.fn(async (name: string, bytes: Uint8Array) => { stored.set(name, text(bytes)); }),
  };
}
const publisher = vi.fn(async (url: URL | string) => new Response(new URL(url).pathname.split("/").at(-1)));
const wait = vi.fn(async () => {});
const quiet = { files, download: publisher as unknown as typeof fetch, log: () => {}, wait };

beforeEach(() => {
  vi.spyOn(console, "log").mockImplementation(() => {});
  publisher.mockClear();
  wait.mockClear();
});

describe("copying the model", () => {
  it("copies what's missing or another length, writes down what it checked, and does nothing on the next run", async () => {
    const bucket = bucketOf({ [key("a")]: "on" });
    expect(await copyModel(bucket, quiet)).toEqual([key("a"), key("b")]);
    expect(JSON.parse(bucket.stored.get(key("manifest.json"))!)).toEqual({
      a: { bytes: 3, sha256: files.a.sha256 },
      b: { bytes: 5, sha256: files.b.sha256 },
    });
    bucket.put.mockClear();
    publisher.mockClear();
    expect(await copyModel(bucket, quiet)).toEqual([]);
    expect(bucket.put).not.toHaveBeenCalled();
    expect(publisher).not.toHaveBeenCalled();
  });

  it("carries on after a copy that broke off, before there was a manifest", async () => {
    const bucket = bucketOf({ [key("a")]: "one" });
    expect(await copyModel(bucket, quiet)).toEqual([key("b")]);
    expect(bucket.stored.has(key("manifest.json"))).toBe(true);
  });

  it("copies a file again when its hash was changed without a new version, though the length is the same", async () => {
    const bucket = bucketOf({});
    await copyModel(bucket, { ...quiet, files: { ...files, a: file("two") } });
    expect(await copyModel(bucket, quiet)).toEqual([key("a")]);
    expect(bucket.stored.get(key("a"))).toBe("one");
  });

  it.each(["{\"a\":", "null", "[]", "7"])("checks every file again when what it wrote down can't be read: %s", async (damaged) => {
    const bucket = bucketOf({ [key("a")]: "one", [key("b")]: "three", [key("manifest.json")]: damaged });
    const log = vi.fn();
    expect(await copyModel(bucket, { ...quiet, log })).toEqual([key("a"), key("b")]);
    expect(log).toHaveBeenCalledWith(expect.stringContaining("can't be read"));
    expect(Object.keys(JSON.parse(bucket.stored.get(key("manifest.json"))!))).toEqual(["a", "b"]);
  });

  it("stores nothing that doesn't match its hash, and doesn't ask for it again", async () => {
    const bucket = bucketOf({});
    const download = vi.fn(async () => new Response("two"));
    await expect(copyModel(bucket, { ...quiet, download })).rejects.toThrow("expected 3");
    expect(download).toHaveBeenCalledTimes(1);
    expect(bucket.put).not.toHaveBeenCalled();
  });

  it("writes no manifest when R2 doesn't hold what was sent", async () => {
    const put = vi.fn(async () => {});
    await expect(copyModel({ ...bucketOf({}), put }, quiet)).rejects.toThrow("a: R2 holds nothing");
    expect(put).not.toHaveBeenCalledWith(key("manifest.json"), expect.anything());
  });

  it("covers every file the browser asks for, the licence and the notice", () => {
    expect(Object.keys(FILES).sort()).toEqual([...DICTATION_MODEL_NAMES, "LICENSE", "NOTICE.md"].sort());
  });
});

describe("a request that fails", () => {
  const answers = (...given: Array<number | Error>) =>
    vi.fn(async () => {
      const next = given.shift()!;
      if (next instanceof Error) throw next;
      return new Response("ok", { status: next });
    });

  it("is tried again, waiting longer each time, when the network drops it or the other side is busy", async () => {
    const call = answers(new TypeError("fetch failed"), 503, 200);
    expect(await request("R2", call, "https://r2.example", {}, wait)).toMatchObject({ ok: true, status: 200 });
    expect(wait.mock.calls).toEqual([[2_000], [10_000]]);
  });

  it("gives up after 3 tries", async () => {
    expect(await request("R2", answers(429, 500, 502), "https://r2.example", {}, wait)).toMatchObject({ ok: false, status: 502 });
    const drop = () => new TypeError("fetch failed");
    await expect(request("R2", answers(drop(), drop(), drop()), "https://r2.example", {}, wait)).rejects.toThrow("R2 didn't answer (fetch failed), 3 times");
  });

  it.each([401, 403, 404])("isn't tried again on a %i", async (status) => {
    const call = answers(status, 200);
    expect((await request("R2", call, "https://r2.example", {}, wait)).status).toBe(status);
    expect(call).toHaveBeenCalledTimes(1);
  });
});

describe("the bucket", () => {
  it("is the target's own documents bucket in the EU, and the demo has none", () => {
    expect(modelBucket("staging")).toMatchObject({ name: "useful-brain-sources-staging", jurisdiction: "eu" });
    expect(() => modelBucket("demo")).toThrow("binds 0 R2 buckets");
    expect(modelBucket("production")).toMatchObject({ name: "useful-brain-sources-production", jurisdiction: "eu" });
  });

  it("is asked for in its jurisdiction, page by page, with the slashes of a key kept", async () => {
    const asked: Array<[string, string, string | null]> = [];
    const call = async (url: string, init: RequestInit) => {
      asked.push([init.method ?? "GET", url, new Headers(init.headers).get("cf-r2-jurisdiction")]);
      if (init.method === "PUT") return Response.json({ success: true, result: {} });
      return url.includes("cursor=next")
        ? Response.json({ success: true, result: [{ key: "p/b", size: 5 }], result_info: { is_truncated: false } })
        : Response.json({ success: true, result: [{ key: "p/a", size: "3" }], result_info: { is_truncated: true, cursor: "next" } });
    };
    const bucket = r2Bucket({ accountId: "acct", token: "t", name: "files", jurisdiction: "eu", call: call as typeof fetch });
    expect([...(await bucket.sizes("p/"))]).toEqual([["p/a", 3], ["p/b", 5]]);
    await bucket.put("p/a b", new Uint8Array([1]));
    expect(asked.at(-1)).toEqual(["PUT", "https://api.cloudflare.com/client/v4/accounts/acct/r2/buckets/files/objects/p/a%20b", "eu"]);
    expect(asked.every(([, , jurisdiction]) => jurisdiction === "eu")).toBe(true);
  });

  it("reads an object as it is, with no envelope", async () => {
    const bucket = r2Bucket({ accountId: "a", token: "t", name: "files", jurisdiction: "eu", call: (async () => new Response("{}")) as typeof fetch });
    expect(text(await bucket.get("p/manifest.json"))).toBe("{}");
  });

  it.each([
    ["a refusal", () => Response.json({ success: false, errors: [{ message: "no access" }] }, { status: 403 }), "R2 answered 403 for files: no access. The token needs Workers R2 Storage Edit"],
    ["a gateway's error page", () => new Response("<html>", { status: 502 }), "R2 answered 502 for files"],
  ])("fails loud on %s", async (_what, answer, message) => {
    const bucket = r2Bucket({ accountId: "a", token: "t", name: "files", jurisdiction: "eu", call: (async () => answer()) as typeof fetch, wait });
    await expect(bucket.sizes("")).rejects.toThrow(message);
  });
});
