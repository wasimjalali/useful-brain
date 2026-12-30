// Copies dictation's speech model (decision 0025) from its publisher into a target's documents bucket, where Brain
// serves it from. The deploy workflow runs it before any migration or Worker, so a file that can't be copied stops the
// deploy while the live version is untouched. Never for the demo, which has no bucket and no dictation.
//   CLOUDFLARE_ACCOUNT_ID=<account> CLOUDFLARE_API_TOKEN=<token with R2 edit> node scripts/dictation-model.mjs <target>
//
// Every file is checked against the SHA-256 in src/lib/dictation/model.ts before it's stored. The model's licence and
// notice go beside it (Apache 2.0, section 4). A repeat run costs one listing: a file is skipped when R2 holds it with
// the right length and the right ETag, which is the MD5 of anything uploaded in one request.
//
// The REST API takes up to 300 MB in one request, and the largest file is 206 MB:
// https://developers.cloudflare.com/api/resources/r2/subresources/buckets/subresources/objects/ (read 2026-12-30)
import { createHash } from "node:crypto";
import { fileURLToPath } from "node:url";

import { DICTATION_MODEL_FILES, DICTATION_MODEL_SOURCE, DICTATION_MODEL_VERSION } from "../src/lib/dictation/model.ts";
import { dictationModelKey } from "../src/lib/dictation/r2-key.ts";
import { targetResources } from "./deploy-preflight.mjs";

const PAPERS = {
  LICENSE: { source: "LICENSE", bytes: 11_358, sha256: "cfc7749b96f63bd31c3c42b5c471bf756814053e847c10f3eb003417bc523d30" },
  "NOTICE.md": { source: "NOTICE.md", bytes: 1_047, sha256: "04a97d8d67c65624225f57f43a505157ec20eb997070364bc628c118c76ce374" },
};
/** R2 lists no SHA-256, so what's already stored is known by its MD5. */
const MD5 = {
  "encoder.onnx": "376865f5b2c2666526f5dcb47c3aa985",
  "encoder.bin": "24b4224f588ff2922070ec991efa602a",
  "bridge.onnx": "4d681369054fa9cd30c274f56a9fa521",
  "bridge.bin": "0df2f6103be22629e1c282b302ea86a6",
  "decoder.onnx": "567bdcf8919b56eda403dfca40297946",
  "decoder.bin": "55a7861840f1da164bb547d144e719ec",
  "frontend.f32": "c5478b43f467092a16264db5d7bfedfb",
  "tokenizer.json": "230f4c0bc982fb33a6dcf294287e9bca",
  LICENSE: "3b83ef96387f14655fc854ddc3c6bd57",
  "NOTICE.md": "544ba98f2d3ac78fbbe588e70c04ca63",
};
/** Everything a bucket has to hold. */
export const FILES = Object.fromEntries(
  Object.entries({ ...DICTATION_MODEL_FILES, ...PAPERS }).map(([name, file]) => [name, { ...file, md5: MD5[name] }]),
);

/** For one file, either way. */
const TIMEOUT_MS = 10 * 60_000;
const digest = (algorithm, bytes) => createHash(algorithm).update(bytes).digest("hex");

/** The documents bucket a target binds. The demo binds none, so it's refused here too. */
export function modelBucket(target) {
  const buckets = targetResources(target).filter((resource) => resource.kind === "r2");
  if (buckets.length !== 1) throw new Error(`"${target}" binds ${buckets.length} R2 buckets, and dictation's model needs exactly one.`);
  return buckets[0];
}

/** Copies what `bucket` lacks and answers the keys it copied. `bucket.list` gives each key's size and etag. */
export async function copyModel(bucket, { files = FILES, download = fetch, log = console.log } = {}) {
  const have = await bucket.list(dictationModelKey(DICTATION_MODEL_VERSION, ""));
  const copied = [];
  for (const [name, file] of Object.entries(files)) {
    const key = dictationModelKey(DICTATION_MODEL_VERSION, name);
    const held = have.get(key);
    if (held?.size === file.bytes && held.etag === file.md5) {
      log(`${key}: already there`);
      continue;
    }
    const response = await download(new URL(file.source, DICTATION_MODEL_SOURCE), { signal: AbortSignal.timeout(TIMEOUT_MS) });
    if (!response.ok) throw new Error(`${file.source}: the publisher answered ${response.status}`);
    const bytes = new Uint8Array(await response.arrayBuffer());
    const sha256 = digest("sha256", bytes);
    if (bytes.length !== file.bytes || sha256 !== file.sha256) {
      throw new Error(`${file.source}: got ${bytes.length} bytes with hash ${sha256}, expected ${file.bytes} with ${file.sha256}`);
    }
    await bucket.put(key, bytes);
    log(`${key}: copied ${bytes.length} bytes`);
    copied.push(key);
  }
  // Read back, so the deploy goes on only when R2 itself says it holds every file.
  if (copied.length > 0) {
    const now = await bucket.list(dictationModelKey(DICTATION_MODEL_VERSION, ""));
    for (const [name, file] of Object.entries(files)) {
      const held = now.get(dictationModelKey(DICTATION_MODEL_VERSION, name));
      if (held?.size !== file.bytes || held.etag !== file.md5) {
        throw new Error(`${name}: R2 holds ${held ? `${held.size} bytes with ETag ${held.etag}` : "nothing"}, expected ${file.bytes} with ${file.md5}`);
      }
    }
  }
  return copied;
}

/** A bucket over Cloudflare's REST API. `jurisdiction` is part of its address: without it an EU bucket isn't found. */
export function r2Bucket({ accountId, token, name, jurisdiction, call = fetch }) {
  const root = `https://api.cloudflare.com/client/v4/accounts/${encodeURIComponent(accountId)}/r2/buckets/${encodeURIComponent(name)}/objects`;
  const headers = { authorization: `Bearer ${token}`, ...(jurisdiction ? { "cf-r2-jurisdiction": jurisdiction } : {}) };
  const request = async (url, init) => {
    const response = await call(url, { ...init, headers: { ...headers, ...init?.headers }, signal: AbortSignal.timeout(TIMEOUT_MS) });
    const text = await response.text();
    let json = null;
    try {
      json = JSON.parse(text);
    } catch {
      // Not JSON (a gateway's error page): the status below says what there is to say.
    }
    if (!response.ok || json?.success !== true) {
      const why = (json?.errors ?? []).map((error) => error.message).join("; ");
      throw new Error(`R2 answered ${response.status} for ${name}${why ? `: ${why}` : ""}. The token needs Workers R2 Storage Edit.`);
    }
    return json;
  };
  return {
    async list(prefix) {
      const objects = new Map();
      let cursor = "";
      do {
        const query = new URLSearchParams({ prefix, per_page: "100", ...(cursor ? { cursor } : {}) });
        const { result, result_info: page } = await request(`${root}?${query}`);
        for (const object of result) objects.set(object.key, { size: Number(object.size), etag: object.etag });
        cursor = page?.is_truncated ? page.cursor : "";
      } while (cursor);
      return objects;
    },
    async put(key, bytes) {
      const path = key.split("/").map(encodeURIComponent).join("/");
      await request(`${root}/${path}`, { method: "PUT", headers: { "content-type": "application/octet-stream" }, body: bytes });
    },
  };
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const { CLOUDFLARE_ACCOUNT_ID: accountId, CLOUDFLARE_API_TOKEN: token } = process.env;
  const target = process.argv[2];
  if (!target || !accountId || !token) {
    console.error("usage: CLOUDFLARE_ACCOUNT_ID=<account> CLOUDFLARE_API_TOKEN=<token> node scripts/dictation-model.mjs <preview|staging>");
    process.exit(2);
  }
  try {
    const { name, jurisdiction } = modelBucket(target);
    const copied = await copyModel(r2Bucket({ accountId, token, name, jurisdiction }));
    console.log(copied.length === 0 ? "Dictation's model is all there." : `Copied ${copied.length} files of dictation's model.`);
  } catch (error) {
    console.log(`::error::Dictation's model isn't in ${target}'s bucket, so nothing was deployed. ${error.message}`);
    process.exit(1);
  }
}
