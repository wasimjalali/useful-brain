// @vitest-environment node
import { describe, expect, it, vi } from "vitest";

import { modelFileResponse } from "./serve-model";

const URL_OF = (name: string) => `https://brain.brightwell.example/api/dictation/model/${name}`;
const SESSION = "usefulbrain.session=abc";

function brainAnswering(response: Response) {
  const fetch = vi.fn<(request: Request | string) => Promise<Response>>(async () => response);
  return { BRAIN: { fetch }, sent: () => fetch.mock.calls[0][0] as Request, fetch };
}

describe("the speech model's files, through the web Worker", () => {
  it("leaves every other path alone", async () => {
    const env = brainAnswering(new Response());
    expect(await modelFileResponse(new Request("https://brain.brightwell.example/api/search"), env)).toBeNull();
    expect(env.fetch).not.toHaveBeenCalled();
  });

  it("hands Brain the session and the range, and nothing else", async () => {
    const env = brainAnswering(new Response("x"));
    await modelFileResponse(
      new Request(URL_OF("encoder.bin"), {
        headers: { cookie: `${SESSION}; other=1`, range: "bytes=5-", "if-range": '"tag"', "x-principal": "admin", "accept-language": "en" },
      }),
      env,
    );
    expect(env.sent().url).toBe("https://brain.internal/dictation/model/encoder.bin");
    expect(Object.fromEntries(env.sent().headers)).toEqual({ cookie: SESSION, range: "bytes=5-", "if-range": '"tag"' });
  });

  it("passes Brain's part on, without its other headers", async () => {
    const env = brainAnswering(
      new Response("part", {
        status: 206,
        headers: {
          "accept-ranges": "bytes",
          "content-disposition": 'attachment; filename="encoder.bin"',
          "content-length": "4",
          "content-range": "bytes 5-8/9",
          "content-type": "application/octet-stream",
          etag: '"tag"',
          "set-cookie": "a=b",
        },
      }),
    );
    const response = (await modelFileResponse(new Request(URL_OF("encoder.bin")), env))!;
    expect(response.status).toBe(206);
    expect(Object.fromEntries(response.headers)).toEqual({
      "accept-ranges": "bytes",
      "cache-control": "no-store",
      "content-disposition": 'attachment; filename="encoder.bin"',
      "content-length": "4",
      "content-range": "bytes 5-8/9",
      "content-type": "application/octet-stream",
      etag: '"tag"',
      "x-content-type-options": "nosniff",
    });
    expect(await response.text()).toBe("part");
  });

  // 206 MB through a Worker with 128 MB: a slow browser must hold Brain back, never fill this Worker.
  it("reads from Brain only as fast as the browser does", async () => {
    let read = 0;
    const endless = new ReadableStream<Uint8Array>({ pull: (out) => { read += 1; out.enqueue(new Uint8Array(1024)); } });
    const response = (await modelFileResponse(new Request(URL_OF("encoder.bin")), brainAnswering(new Response(endless))))!;
    const reader = response.body!.getReader();
    await reader.read();
    await new Promise((resolve) => setImmediate(resolve));
    expect(read).toBeLessThan(5);
    await reader.cancel();
  });

  it.each(["LICENSE", "encoder.bin/x", "../../documents/d/original", "%65ncoder.bin", ""])("asks Brain for no file %j", async (name) => {
    const env = brainAnswering(new Response("x"));
    const response = await modelFileResponse(new Request(URL_OF(name)), env);
    // A path that climbs out of the folder isn't this route's at all.
    expect(response?.status ?? 404).toBe(404);
    expect(env.fetch).not.toHaveBeenCalled();
  });

  it("answers reads only, and says so when this Worker has no Brain", async () => {
    const env = brainAnswering(new Response("x"));
    const post = (await modelFileResponse(new Request(URL_OF("encoder.bin"), { method: "POST" }), env))!;
    expect([post.status, post.headers.get("allow")]).toEqual([405, "GET"]);
    expect(env.fetch).not.toHaveBeenCalled();
    expect((await modelFileResponse(new Request(URL_OF("encoder.bin")), {}))!.status).toBe(503);
  });
});
