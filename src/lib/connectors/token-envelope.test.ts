/** @vitest-environment node */

import { beforeAll, describe, expect, it } from "vitest";

import {
  MIN_MODULUS_BITS,
  TokenEnvelopeError,
  base64UrlDecode,
  base64UrlEncode,
  importConnectorPrivateKey,
  jwkThumbprint,
  openToken,
  sealToken,
  validatePrivateJwk,
  validatePublicJwk,
  type SealedToken,
} from "./token-envelope";

// Small deterministic generator, so every run walks the same cases.
function prng(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const TOKEN_ALPHABET = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789_";

function syntheticToken(random: () => number): string {
  const length = 20 + Math.floor(random() * 80);
  let body = "";
  for (let i = 0; i < length; i += 1) {
    body += TOKEN_ALPHABET[Math.floor(random() * TOKEN_ALPHABET.length)];
  }
  return `github_pat_${body}`;
}

type Pair = { publicJwk: JsonWebKey; privateJwk: JsonWebKey };

async function generatePair(modulusLength: number): Promise<Pair> {
  const pair = (await crypto.subtle.generateKey(
    { name: "RSA-OAEP", modulusLength, publicExponent: new Uint8Array([1, 0, 1]), hash: "SHA-256" },
    true,
    ["wrapKey", "unwrapKey"],
  )) as CryptoKeyPair;
  return {
    publicJwk: await crypto.subtle.exportKey("jwk", pair.publicKey),
    privateJwk: await crypto.subtle.exportKey("jwk", pair.privateKey),
  };
}

function publicOnly(jwk: JsonWebKey): { kty: string; n: string; e: string } {
  return { kty: jwk.kty as string, n: jwk.n as string, e: jwk.e as string };
}

async function expectCode(promise: Promise<unknown>, code: TokenEnvelopeError["code"]): Promise<TokenEnvelopeError> {
  const error = await promise.then(
    () => {
      throw new Error("expected the envelope to fail closed");
    },
    (caught: unknown) => caught,
  );
  expect(error).toBeInstanceOf(TokenEnvelopeError);
  expect((error as TokenEnvelopeError).code).toBe(code);
  return error as TokenEnvelopeError;
}

function flipOneBit(value: string, random: () => number): string {
  const bytes = base64UrlDecode(value);
  const index = Math.floor(random() * bytes.length);
  bytes[index] ^= 1 << Math.floor(random() * 8);
  return base64UrlEncode(bytes);
}

let keyA: Pair;
let keyB: Pair;

beforeAll(async () => {
  [keyA, keyB] = await Promise.all([generatePair(3072), generatePair(3072)]);
}, 60_000);

describe("token envelope", () => {
  it("round-trips any token for its own row, given as JSON text or an object", async () => {
    const random = prng(7);
    const publicText = JSON.stringify(publicOnly(keyA.publicJwk));
    const privateText = JSON.stringify(keyA.privateJwk);
    for (let i = 0; i < 25; i += 1) {
      const token = syntheticToken(random);
      const connectorId = `conn-${Math.floor(random() * 1e9)}`;
      const sealed = await sealToken(token, connectorId, i % 2 ? publicText : publicOnly(keyA.publicJwk));
      expect(await openToken(sealed, connectorId, i % 2 ? privateText : keyA.privateJwk)).toBe(token);
      // Nothing sealed carries the token in any readable form.
      expect(JSON.stringify(sealed)).not.toContain(token);
      expect(JSON.stringify(sealed)).not.toContain(base64UrlEncode(new TextEncoder().encode(token)));
    }
  });

  it("seals the same token differently each time", async () => {
    const a = await sealToken("github_pat_same", "conn-1", publicOnly(keyA.publicJwk));
    const b = await sealToken("github_pat_same", "conn-1", publicOnly(keyA.publicJwk));
    expect(a.keyId).toBe(b.keyId);
    expect(a.iv).not.toBe(b.iv);
    expect(a.ciphertext).not.toBe(b.ciphertext);
    expect(a.wrappedKey).not.toBe(b.wrappedKey);
  });

  it("fails closed on a flipped bit in any field, another row, another key or another key id", async () => {
    const random = prng(11);
    for (let i = 0; i < 12; i += 1) {
      const token = syntheticToken(random);
      const sealed = await sealToken(token, "conn-a", publicOnly(keyA.publicJwk));
      for (const field of ["ciphertext", "iv", "wrappedKey"] as const) {
        const tampered: SealedToken = { ...sealed, [field]: flipOneBit(sealed[field], random) };
        const error = await expectCode(openToken(tampered, "conn-a", keyA.privateJwk), "TOKEN_UNREADABLE");
        expect(error.message).not.toContain(token);
      }
      // Copied onto another row: the additional data no longer matches.
      await expectCode(openToken(sealed, "conn-b", keyA.privateJwk), "TOKEN_UNREADABLE");
      // Another private key: its thumbprint isn't the sealed key id.
      await expectCode(openToken(sealed, "conn-a", keyB.privateJwk), "KEY_UNAVAILABLE");
      // A key id rewritten to match another key still fails to open under that key.
      const relabelled = { ...sealed, keyId: await jwkThumbprint(publicOnly(keyB.publicJwk)) };
      await expectCode(openToken(relabelled, "conn-a", keyB.privateJwk), "TOKEN_UNREADABLE");
      await expectCode(openToken({ ...sealed, keyId: "unknown" }, "conn-a", keyA.privateJwk), "KEY_UNAVAILABLE");
    }
  });

  it("refuses envelope fields that aren't strict base64url", async () => {
    const sealed = await sealToken("github_pat_x", "conn-a", publicOnly(keyA.publicJwk));
    for (const bad of ["", "a b", "abc=", "a+/b", "a"]) {
      await expectCode(openToken({ ...sealed, ciphertext: bad }, "conn-a", keyA.privateJwk), "TOKEN_UNREADABLE");
      await expectCode(openToken({ ...sealed, iv: bad }, "conn-a", keyA.privateJwk), "TOKEN_UNREADABLE");
    }
  });
});

describe("connector key validation", () => {
  const smallModulus = base64UrlEncode(new Uint8Array(256).fill(0xff)); // 2048 bits

  it("refuses a public key carrying any private member, a non-RSA key, a short modulus or junk", async () => {
    const good = publicOnly(keyA.publicJwk);
    expect(validatePublicJwk(good)).toEqual(good);
    expect(validatePublicJwk(JSON.stringify(good))).toEqual(good);
    const bad: unknown[] = [
      keyA.privateJwk,
      ...(["d", "p", "q", "dp", "dq", "qi"] as const).map((member) => ({ ...good, [member]: keyA.privateJwk[member] })),
      { ...good, kty: "EC" },
      { ...good, kty: "oct" },
      { ...good, n: smallModulus },
      { ...good, n: `AA${smallModulus}` },
      { ...good, n: "not base64url!" },
      { ...good, n: undefined },
      { ...good, e: undefined },
      { ...good, e: 65537 },
      "",
      "{not json",
      "null",
      "[]",
      null,
      42,
    ];
    for (const candidate of bad) {
      expect(() => validatePublicJwk(candidate)).toThrow(TokenEnvelopeError);
      await expectCode(sealToken("github_pat_x", "conn-a", candidate), "KEY_UNAVAILABLE");
    }
  });

  it("counts modulus bits without leading zero bytes", () => {
    const exact = new Uint8Array(MIN_MODULUS_BITS / 8);
    exact[0] = 0x80;
    expect(() => validatePublicJwk({ kty: "RSA", e: "AQAB", n: base64UrlEncode(exact) })).not.toThrow();
    const short = new Uint8Array(MIN_MODULUS_BITS / 8 + 1);
    short[1] = 0x7f; // leading zero byte, then 3071 significant bits
    expect(() => validatePublicJwk({ kty: "RSA", e: "AQAB", n: base64UrlEncode(short) })).toThrow(TokenEnvelopeError);
  });

  it("refuses a private key missing a member, under 3072 bits or not RSA", async () => {
    expect(validatePrivateJwk(keyA.privateJwk).n).toBe(keyA.privateJwk.n);
    const small = await generatePair(2048);
    const sealed = await sealToken("github_pat_x", "conn-a", publicOnly(keyA.publicJwk));
    const bad: unknown[] = [
      keyA.publicJwk,
      ...(["d", "p", "q", "dp", "dq", "qi"] as const).map((member) => ({ ...keyA.privateJwk, [member]: undefined })),
      { ...keyA.privateJwk, kty: "EC" },
      small.privateJwk,
      "",
      undefined,
    ];
    for (const candidate of bad) {
      expect(() => validatePrivateJwk(candidate)).toThrow(TokenEnvelopeError);
      await expectCode(openToken(sealed, "conn-a", candidate), "KEY_UNAVAILABLE");
    }
  }, 30_000);

  it("imports the private key so it can't be exported or used to decrypt directly", async () => {
    const key = await importConnectorPrivateKey(validatePrivateJwk(keyA.privateJwk));
    expect(key.extractable).toBe(false);
    expect(key.usages).toEqual(["unwrapKey"]);
    await expect(crypto.subtle.exportKey("jwk", key)).rejects.toThrow();
    await expect(crypto.subtle.exportKey("pkcs8", key)).rejects.toThrow();
  });
});

describe("connector key id", () => {
  it("matches the RFC 7638 §3.1 example thumbprint", async () => {
    const rfcExample = {
      kty: "RSA",
      n:
        "0vx7agoebGcQSuuPiLJXZptN9nndrQmbXEps2aiAFbWhM78LhWx4cbbfAAt" +
        "VT86zwu1RK7aPFFxuhDR1L6tSoc_BJECPebWKRXjBZCiFV4n3oknjhMstn6" +
        "4tZ_2W-5JsGY4Hc5n9yBXArwl93lqt7_RN5w6Cf0h4QyQ5v-65YGjQR0_FD" +
        "W2QvzqY368QQMicAtaSqzs8KJZgnYb9c7d0zgdAZHzu6qMQvRL5hajrn1n9" +
        "1CbOpbISD08qNLyrdkt-bFTWhAI4vMQFh6WeZu0fM4lFd2NcRwr3XPksINH" +
        "aQ-G_xBniIqbw0Ls1jF44-csFCur-kEgU8awapJzKnqDKgw",
      e: "AQAB",
    };
    expect(await jwkThumbprint(rfcExample)).toBe("NzbLsXh8uDCcd-6MNwXF4W_7noWXFZAfHkxZsRGC9Xs");
  });

  it("is the same from Brain's public key and Ingestion's private key", async () => {
    for (const pair of [keyA, keyB]) {
      const fromPublic = await jwkThumbprint(validatePublicJwk(pair.publicJwk));
      const fromPrivate = await jwkThumbprint(validatePrivateJwk(pair.privateJwk));
      expect(fromPublic).toBe(fromPrivate);
      const sealed = await sealToken("github_pat_x", "conn-a", pair.publicJwk);
      expect(sealed.keyId).toBe(fromPrivate);
    }
    expect(await jwkThumbprint(publicOnly(keyA.publicJwk))).not.toBe(await jwkThumbprint(publicOnly(keyB.publicJwk)));
  });
});
