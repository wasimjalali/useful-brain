import { env } from "cloudflare:workers";
import { beforeAll, describe, expect, it } from "vitest";

import { DICTATION_MODEL_FILES, DICTATION_MODEL_VERSION } from "../../../src/lib/dictation/model";
import { DICTATION_MODEL_PAPERS } from "../../../src/lib/dictation/papers";
import { dictationModelKey } from "../../../src/lib/dictation/r2-key";
import worker from "../src";
import { seedPersonas, seedPrincipals } from "./seed";

const IncomingRequest = Request<unknown, IncomingRequestCfProperties>;
const sessionEnv = { ...env, IDENTITY_MODE: "session", LOOPBACK_RUNTIME: "false", LOOPBACK_SUBJECT: "" } as typeof env;

const FILE = "bridge.onnx";
const { bytes: SIZE, sha256 } = DICTATION_MODEL_FILES[FILE];
const ETAG = `"${sha256}"`;
/** As long as the real file, each byte telling where it stood. */
const stored = Uint8Array.from({ length: SIZE }, (_, i) => i % 251);

let cookie: string;

function get(file: string, headers: Record<string, string> = {}, workerEnv: Partial<typeof env> = {}): Promise<Response> {
  return worker.fetch(
    new IncomingRequest(`https://brain.internal/dictation/model/${file}`, { headers: { cookie, ...headers } }),
    { ...sessionEnv, ...workerEnv } as typeof env,
  );
}

const body = async (response: Response) => new Uint8Array(await response.arrayBuffer());

beforeAll(async () => {
  await seedPrincipals();
  cookie = (await seedPersonas())["member-maya"];
  await env.SOURCES.put(dictationModelKey(DICTATION_MODEL_VERSION, FILE), stored);
  await env.SOURCES.put(dictationModelKey(DICTATION_MODEL_VERSION, "frontend.f32"), "cut short");
});

describe("GET /dictation/model/:file", () => {
  it("gives a signed-in person the whole file as a download, and says it can be read in parts", async () => {
    const response = await get(FILE);
    expect(response.status).toBe(200);
    expect(Object.fromEntries(response.headers)).toMatchObject({
      "accept-ranges": "bytes",
      "cache-control": "no-store",
      "content-disposition": `attachment; filename="${FILE}"`,
      "content-length": String(SIZE),
      "content-type": "application/octet-stream",
      etag: ETAG,
      "x-content-type-options": "nosniff",
    });
    expect(await body(response)).toEqual(stored);
  });

  it.each([
    ["bytes=100-199", 100, 199],
    ["bytes=11000-", 11000, SIZE - 1],
    ["bytes=-5", SIZE - 5, SIZE - 1],
  ])("gives only the bytes asked for with %s", async (range, start, end) => {
    const response = await get(FILE, { range, "if-range": ETAG });
    expect(response.status).toBe(206);
    expect(response.headers.get("content-range")).toBe(`bytes ${start}-${end}/${SIZE}`);
    expect(response.headers.get("content-length")).toBe(String(end - start + 1));
    expect(await body(response)).toEqual(stored.slice(start, end + 1));
  });

  it("starts over when the part already downloaded is another version's", async () => {
    const response = await get(FILE, { range: "bytes=100-", "if-range": '"another"' });
    expect(response.status).toBe(200);
    expect(await body(response)).toHaveLength(SIZE);
  });

  it("refuses a range past the end and says how long the file is", async () => {
    const response = await get(FILE, { range: `bytes=${SIZE}-` });
    expect(response.status).toBe(416);
    expect(response.headers.get("content-range")).toBe(`bytes */${SIZE}`);
    expect(await body(response)).toHaveLength(0);
  });

  it("shows the model's licence as plain text", async () => {
    await env.SOURCES.put(dictationModelKey(DICTATION_MODEL_VERSION, "LICENSE"), "A".repeat(DICTATION_MODEL_PAPERS.LICENSE.bytes));
    const response = await get("LICENSE");
    expect(response.status).toBe(200);
    expect(response.headers.get("content-type")).toBe("text/plain; charset=utf-8");
    expect(response.headers.get("content-disposition")).toBe('inline; filename="LICENSE"');
    expect(response.headers.get("x-content-type-options")).toBe("nosniff");
    expect(await body(response)).toHaveLength(DICTATION_MODEL_PAPERS.LICENSE.bytes);
  });

  it("needs a session", async () => {
    expect((await get(FILE, { cookie: "" })).status).toBe(401);
    expect((await get("LICENSE", { cookie: "" })).status).toBe(401);
  });

  it.each(["manifest.json", "toString", "%62ridge.onnx", "..%2F..%2Fuploads%2Fx", ""])("knows no file %j", async (file) => {
    expect((await get(file)).status).toBe(404);
  });

  it("isn't there on the demo or without the bucket", async () => {
    expect((await get(FILE, {}, { SOURCES: undefined })).status).toBe(404);
    expect((await get(FILE, {}, { DEMO_MODE: "true" } as Partial<typeof env>)).status).toBe(404);
  });

  it.each([
    ["was never copied", "tokenizer.json"],
    ["is stored at another length", "frontend.f32"],
  ])("says to try later when a file %s", async (_why, file) => {
    const response = await get(file);
    expect(response.status).toBe(503);
    expect(await response.json()).toMatchObject({ code: "UNAVAILABLE" });
  });
});
