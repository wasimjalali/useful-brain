// Copies dictation's speech model (decision 0025) from its publisher into a target's documents bucket, where Brain
// serves it from. The deploy workflow runs it before any migration or Worker, so a file that can't be copied stops the
// deploy while the live version is untouched. Never for the demo, which has no bucket and no dictation.
//   CLOUDFLARE_ACCOUNT_ID=<account> CLOUDFLARE_API_TOKEN=<token with R2 edit> node scripts/dictation-model.mjs <target>
//
// Every file is checked against the SHA-256 in src/lib/dictation/ before it's stored, the model's licence and notice
// included (Apache 2.0, section 4). When all are there, a manifest of what was checked goes beside them. A later run
// skips a file R2 lists with the right length, unless the manifest says it was another file. So a repeat run costs a
// listing and one small read, and a copy that broke off carries on where it stopped.
//
// The REST API takes up to 300 MB in one request, and the largest file is 206 MB:
// https://developers.cloudflare.com/api/resources/r2/subresources/buckets/subresources/objects/ (read 2026-12-30)
import { createHash } from "node:crypto";
import { fileURLToPath } from "node:url";

import { DICTATION_MODEL_FILES, DICTATION_MODEL_SOURCE, DICTATION_MODEL_VERSION } from "../src/lib/dictation/model.ts";
import { DICTATION_MODEL_PAPERS } from "../src/lib/dictation/papers.ts";
import { dictationModelKey } from "../src/lib/dictation/r2-key.ts";
import { targetResources } from "./deploy-preflight.mjs";

/**
 * Everything a bucket has to hold.
 * @type {Record<string, { source: string, bytes: number, sha256: string }>}
 */
export const FILES = { ...DICTATION_MODEL_FILES, ...DICTATION_MODEL_PAPERS };
const MANIFEST = "manifest.json";

/** For one try. */
const TIMEOUT_MS = 5 * 60_000;
const WAITS_MS = [2_000, 10_000];
const pause = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/**
 * One request with its whole answer read, tried up to 3 times when the network drops it or the other side says 429 or
 * 5xx. Any other answer goes back as it is, and what's in the bytes is the caller's to judge, so a refusal or a file
 * that doesn't match its hash is never tried again.
 */
export async function request(what, call, url, init = {}, wait = pause) {
  for (let tried = 0; ; tried += 1) {
    let trouble;
    try {
      const response = await call(url, { ...init, signal: AbortSignal.timeout(TIMEOUT_MS) });
      const bytes = new Uint8Array(await response.arrayBuffer());
      const passing = response.status === 429 || response.status >= 500;
      if (!passing || tried === WAITS_MS.length) return { ok: response.ok, status: response.status, bytes };
      trouble = `answered ${response.status}`;
    } catch (error) {
      trouble = `didn't answer (${error.cause?.code ?? error.message})`;
      if (tried === WAITS_MS.length) throw new Error(`${what} ${trouble}, ${tried + 1} times`, { cause: error });
    }
    console.log(`${what} ${trouble}: trying again in ${WAITS_MS[tried] / 1000} s`);
    await wait(WAITS_MS[tried]);
  }
}

/** The documents bucket a target binds. The demo binds none, so it's refused here too. */
export function modelBucket(target) {
  const buckets = targetResources(target).filter((resource) => resource.kind === "r2");
  if (buckets.length !== 1) throw new Error(`"${target}" binds ${buckets.length} R2 buckets, and dictation's model needs exactly one.`);
  return buckets[0];
}

/** What an earlier run wrote down, or null when that can't be read. */
function readManifest(bytes) {
  try {
    const manifest = JSON.parse(new TextDecoder().decode(bytes));
    return typeof manifest === "object" && !Array.isArray(manifest) ? manifest : null;
  } catch {
    return null;
  }
}

/** Copies what `bucket` lacks and answers the keys it copied. `bucket.sizes` gives each key's length. */
export async function copyModel(bucket, { files = FILES, download = fetch, log = console.log, wait = pause } = {}) {
  const keyOf = (name) => dictationModelKey(DICTATION_MODEL_VERSION, name);
  const have = await bucket.sizes(keyOf(""));
  const wanted = Object.fromEntries(Object.entries(files).map(([name, { bytes, sha256 }]) => [name, { bytes, sha256 }]));
  const manifest = have.has(keyOf(MANIFEST)) ? readManifest(await bucket.get(keyOf(MANIFEST))) : {};
  if (!manifest) log(`${keyOf(MANIFEST)} can't be read: every file is copied and checked again`);
  const copied = [];
  for (const [name, file] of Object.entries(files)) {
    const key = keyOf(name);
    // The version is in the key and only checked bytes are ever stored, so the right length is the right file, unless
    // the manifest shows a hash was changed without a new version. One that can't be read shows nothing.
    if (manifest && have.get(key) === file.bytes && (manifest[name]?.sha256 ?? file.sha256) === file.sha256) {
      log(`${key}: already there`);
      continue;
    }
    const { ok, status, bytes } = await request(`The publisher's ${file.source}`, download, new URL(file.source, DICTATION_MODEL_SOURCE), {}, wait);
    if (!ok) throw new Error(`${file.source}: the publisher answered ${status}`);
    const sha256 = createHash("sha256").update(bytes).digest("hex");
    if (bytes.length !== file.bytes || sha256 !== file.sha256) {
      throw new Error(`${file.source}: got ${bytes.length} bytes with hash ${sha256}, expected ${file.bytes} with ${file.sha256}`);
    }
    await bucket.put(key, bytes);
    log(`${key}: copied ${bytes.length} bytes`);
    copied.push(key);
  }
  if (JSON.stringify(manifest) !== JSON.stringify(wanted)) {
    // Read back first, so the manifest never names a file R2 doesn't hold whole.
    const now = await bucket.sizes(keyOf(""));
    for (const [name, { bytes }] of Object.entries(wanted)) {
      const size = now.get(keyOf(name));
      if (size !== bytes) throw new Error(`${name}: R2 holds ${size === undefined ? "nothing" : `${size} bytes`}, expected ${bytes}`);
    }
    await bucket.put(keyOf(MANIFEST), new TextEncoder().encode(JSON.stringify(wanted)));
  }
  return copied;
}

/** A bucket over Cloudflare's REST API. `jurisdiction` is part of its address: without it an EU bucket isn't found. */
export function r2Bucket({ accountId, token, name, jurisdiction, call = fetch, wait = pause }) {
  const root = `https://api.cloudflare.com/client/v4/accounts/${encodeURIComponent(accountId)}/r2/buckets/${encodeURIComponent(name)}/objects`;
  const address = (key) => `${root}/${key.split("/").map(encodeURIComponent).join("/")}`;
  const headers = { authorization: `Bearer ${token}`, ...(jurisdiction ? { "cf-r2-jurisdiction": jurisdiction } : {}) };
  const send = (url, init) => request("R2", call, url, { ...init, headers: { ...headers, ...init?.headers } }, wait);
  /** The API's envelope, or null for a body that isn't one (a gateway's error page). */
  const envelope = (bytes) => {
    try {
      return JSON.parse(new TextDecoder().decode(bytes));
    } catch {
      return null;
    }
  };
  const refused = ({ status, bytes }) => {
    const why = (envelope(bytes)?.errors ?? []).map((error) => error.message).join("; ");
    const hint = status === 401 || status === 403 ? ". The token needs Workers R2 Storage Edit" : "";
    return new Error(`R2 answered ${status} for ${name}${why ? `: ${why}` : ""}${hint}`);
  };
  const ask = async (url, init) => {
    const answer = await send(url, init);
    const json = envelope(answer.bytes);
    if (!answer.ok || json?.success !== true) throw refused(answer);
    return json;
  };
  return {
    async sizes(prefix) {
      const sizes = new Map();
      let cursor = "";
      do {
        const query = new URLSearchParams({ prefix, per_page: "100", ...(cursor ? { cursor } : {}) });
        const { result, result_info: page } = await ask(`${root}?${query}`);
        for (const object of result) sizes.set(object.key, Number(object.size));
        cursor = page?.is_truncated ? page.cursor : "";
      } while (cursor);
      return sizes;
    },
    /** The object's own bytes, not an envelope. */
    async get(key) {
      const answer = await send(address(key));
      if (!answer.ok) throw refused(answer);
      return answer.bytes;
    },
    async put(key, bytes) {
      await ask(address(key), { method: "PUT", headers: { "content-type": "application/octet-stream" }, body: bytes });
    },
  };
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const { CLOUDFLARE_ACCOUNT_ID: accountId, CLOUDFLARE_API_TOKEN: token } = process.env;
  const target = process.argv[2];
  if (!target || !accountId || !token) {
    console.error("usage: CLOUDFLARE_ACCOUNT_ID=<account> CLOUDFLARE_API_TOKEN=<token> node scripts/dictation-model.mjs <preview|staging|production>");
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
