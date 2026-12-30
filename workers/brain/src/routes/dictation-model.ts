import { parseRange } from "../../../../src/lib/dictation/byte-range";
import { DICTATION_MODEL_VERSION } from "../../../../src/lib/dictation/model";
import { dictationModelKey } from "../../../../src/lib/dictation/r2-key";
import { servedFile } from "../../../../src/lib/dictation/served-files";
import { isDemoMode } from "../../../../src/lib/demo/demo-mode";
import { writeOperationalLog } from "../../../../src/lib/cf/operational-log";
import { withRequestId } from "../../../../src/lib/cf/request-id";
import { WorkerNotFoundError } from "../../../../src/lib/cf/worker-errors";
import type { DirectoryRecord } from "../../../../src/lib/auth/principal";

type DictationModelEnv = {
  DEMO_MODE?: string;
  SOURCES?: {
    get(
      key: string,
      options?: { range: { offset: number; length: number } },
    ): Promise<{ body: ReadableStream; size: number } | null>;
  };
};

const PREFIX = "/dictation/model/";

/**
 * GET /dictation/model/:file: one file of the speech model dictation runs in the browser, or its licence or notice,
 * whole or one byte range of it, so a download that broke off carries on where it stopped. Our own server and not the publisher's, so nobody else
 * learns who sets up dictation. The caller is already signed in (index.ts). Returns null for paths it does not own.
 */
export async function handleDictationModelRoute(input: {
  request: Request;
  path: string;
  env: DictationModelEnv;
  principal: DirectoryRecord;
  requestId: string;
  started: number;
}): Promise<Response | null> {
  const { request, path, env, principal, requestId, started } = input;
  if (request.method !== "GET" || !path.startsWith(PREFIX)) {
    return null;
  }
  const name = path.slice(PREFIX.length);
  const file = servedFile(name);
  // The demo has no mic, and no files.
  if (!file || isDemoMode(env) || !env.SOURCES) {
    throw new WorkerNotFoundError();
  }
  const { bytes, sha256 } = file;
  const log = (errorCode?: string) =>
    writeOperationalLog({
      requestId,
      principalKind: principal.kind,
      operation: "dictation-model",
      status: errorCode ? "error" : "ok",
      durationMs: Date.now() - started,
      errorCode,
    });

  const headers = withRequestId(new Headers(), requestId);
  headers.set("accept-ranges", "bytes");
  headers.set("cache-control", "no-store");
  headers.set("etag", `"${sha256}"`);
  headers.set("x-content-type-options", "nosniff");

  // If-Range (RFC 9110 §13.1.5): a part of anything but this very file is no use, so all of it goes out.
  const ifRange = request.headers.get("if-range");
  const ask = parseRange(ifRange === null || ifRange === `"${sha256}"` ? request.headers.get("range") : null, bytes);
  if (ask.kind === "unsatisfiable") {
    headers.set("content-range", `bytes */${bytes}`);
    log();
    return new Response(null, { status: 416, headers });
  }

  const key = dictationModelKey(DICTATION_MODEL_VERSION, name);
  const length = ask.kind === "part" ? ask.end - ask.start + 1 : bytes;
  const object = await env.SOURCES.get(key, ask.kind === "part" ? { range: { offset: ask.start, length } } : undefined);
  if (object?.size !== bytes) {
    // The deploy's copy step (scripts/dictation-model.mjs) didn't put it there.
    await object?.body.cancel();
    log("DICTATION_MODEL_MISSING");
    return Response.json(
      { code: "UNAVAILABLE", message: "Dictation isn't ready here yet. Try again later." },
      { status: 503, headers: withRequestId(new Headers({ "cache-control": "no-store" }), requestId) },
    );
  }
  headers.set("content-type", file.contentType);
  headers.set("content-disposition", `${file.disposition}; filename="${name}"`);
  headers.set("content-length", String(length));
  if (ask.kind === "part") {
    headers.set("content-range", `bytes ${ask.start}-${ask.end}/${bytes}`);
  }
  log();
  // R2's own stream, never read here.
  return new Response(object.body, { status: ask.kind === "part" ? 206 : 200, headers });
}
