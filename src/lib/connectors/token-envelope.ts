/**
 * Envelope encryption for a connector token (decision 0006).
 *
 * Brain seals: a fresh AES-256-GCM data key encrypts the token, and RSA-OAEP
 * with SHA-256 wraps the data key under the connector public key. Ingestion
 * opens: it alone holds the private key, imported non-extractable with
 * `unwrapKey` only. The GCM additional data binds the ciphertext to its
 * connector id and key id, so a sealed token copied onto another row, or
 * opened under another key, fails closed.
 *
 * Errors carry a fixed code and message only, never the token, a key or any
 * input value.
 */

export type SealedToken = {
  ciphertext: string;
  iv: string;
  wrappedKey: string;
  keyId: string;
};

/**
 * KEY_UNAVAILABLE: the key is missing, malformed, too small, carries private
 * members where only public ones belong, or isn't the key the token was sealed
 * under. TOKEN_UNREADABLE: the right key, but the envelope doesn't open.
 */
export type TokenEnvelopeErrorCode = "KEY_UNAVAILABLE" | "TOKEN_UNREADABLE";

export class TokenEnvelopeError extends Error {
  // Not a parameter property: scripts/production-config.mjs imports this file, and Node only strips types.
  readonly code: TokenEnvelopeErrorCode;

  constructor(code: TokenEnvelopeErrorCode) {
    super(code === "KEY_UNAVAILABLE" ? "The connector key is unavailable." : "The stored token can't be read.");
    this.name = "TokenEnvelopeError";
    this.code = code;
  }
}

export const MIN_MODULUS_BITS = 3072;

const RSA_OAEP = { name: "RSA-OAEP", hash: "SHA-256" };
const PRIVATE_MEMBERS = ["d", "p", "q", "dp", "dq", "qi"] as const;
const BASE64URL = /^[A-Za-z0-9_-]+$/;
const IV_BYTES = 12;

type RsaPublicMembers = { kty: "RSA"; n: string; e: string };
type RsaPrivateMembers = RsaPublicMembers & Record<(typeof PRIVATE_MEMBERS)[number], string>;

function keyUnavailable(): never {
  throw new TokenEnvelopeError("KEY_UNAVAILABLE");
}

export function base64UrlEncode(bytes: Uint8Array): string {
  let binary = "";
  for (const byte of bytes) {
    binary += String.fromCharCode(byte);
  }
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

/** Strict: only the base64url alphabet, no padding, no whitespace. */
export function base64UrlDecode(value: string): Uint8Array<ArrayBuffer> {
  if (!BASE64URL.test(value) || value.length % 4 === 1) {
    throw new Error("not base64url");
  }
  const binary = atob(value.replace(/-/g, "+").replace(/_/g, "/"));
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

function modulusBits(n: string): number {
  const bytes = base64UrlDecode(n);
  let start = 0;
  while (start < bytes.length && bytes[start] === 0) {
    start += 1;
  }
  if (start === bytes.length) {
    return 0;
  }
  return (bytes.length - start - 1) * 8 + (32 - Math.clz32(bytes[start]));
}

/** A key arrives as the JSON text of a Worker var or secret, or as an object. */
function parseJwk(raw: unknown): Record<string, unknown> {
  let value = raw;
  if (typeof raw === "string") {
    try {
      value = JSON.parse(raw);
    } catch {
      return keyUnavailable();
    }
  }
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    return keyUnavailable();
  }
  return value as Record<string, unknown>;
}

function rsaPublicMembers(jwk: Record<string, unknown>): RsaPublicMembers {
  const { kty, n, e } = jwk;
  if (kty !== "RSA" || typeof n !== "string" || typeof e !== "string" || !BASE64URL.test(e)) {
    return keyUnavailable();
  }
  try {
    if (modulusBits(n) < MIN_MODULUS_BITS) {
      return keyUnavailable();
    }
  } catch {
    return keyUnavailable();
  }
  return { kty, n, e };
}

/**
 * Brain's side. The public key sits in a committed config of a public
 * repository, so a JWK carrying any private member is refused outright.
 */
export function validatePublicJwk(raw: unknown): RsaPublicMembers {
  const jwk = parseJwk(raw);
  if (PRIVATE_MEMBERS.some((member) => jwk[member] !== undefined)) {
    return keyUnavailable();
  }
  return rsaPublicMembers(jwk);
}

/** Ingestion's side: the same shape rules, plus every private member present. */
export function validatePrivateJwk(raw: unknown): RsaPrivateMembers {
  const jwk = parseJwk(raw);
  const members = rsaPublicMembers(jwk);
  const priv = {} as Record<(typeof PRIVATE_MEMBERS)[number], string>;
  for (const member of PRIVATE_MEMBERS) {
    const value = jwk[member];
    if (typeof value !== "string" || !BASE64URL.test(value)) {
      return keyUnavailable();
    }
    priv[member] = value;
  }
  return { ...members, ...priv };
}

/**
 * RFC 7638 JWK thumbprint of an RSA key: SHA-256 over the required members
 * `e`, `kty` and `n`, in that order with no whitespace, base64url-encoded.
 * Brain computes it from its public key and Ingestion from the same members of
 * its private key, so the two can't disagree.
 */
export async function jwkThumbprint(jwk: { kty: string; n: string; e: string }): Promise<string> {
  const canonical = JSON.stringify({ e: jwk.e, kty: jwk.kty, n: jwk.n });
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(canonical));
  return base64UrlEncode(new Uint8Array(digest));
}

function additionalData(connectorId: string, keyId: string): Uint8Array<ArrayBuffer> {
  return new Uint8Array(new TextEncoder().encode(JSON.stringify(["connector-token-v1", connectorId, keyId])));
}

/** Imports only `kty`, `n` and `e`, for `wrapKey` alone. */
async function importPublicKey(members: RsaPublicMembers): Promise<CryptoKey> {
  try {
    return await crypto.subtle.importKey("jwk", { ...members }, RSA_OAEP, true, ["wrapKey"]);
  } catch {
    return keyUnavailable();
  }
}

/** Non-extractable, `unwrapKey` only: the private key can't leave the isolate. */
export async function importConnectorPrivateKey(members: RsaPrivateMembers): Promise<CryptoKey> {
  try {
    return await crypto.subtle.importKey("jwk", { ...members }, RSA_OAEP, false, ["unwrapKey"]);
  } catch {
    return keyUnavailable();
  }
}

/** Brain: seal a token for one connector row under the configured public key. */
export async function sealToken(token: string, connectorId: string, publicKey: unknown): Promise<SealedToken> {
  if (token.length === 0 || connectorId.length === 0) {
    throw new Error("sealToken needs a token and a connector id");
  }
  const members = validatePublicJwk(publicKey);
  const keyId = await jwkThumbprint(members);
  const wrappingKey = await importPublicKey(members);
  // Extractable only so wrapKey can export it, and only inside this call.
  const dataKey = (await crypto.subtle.generateKey({ name: "AES-GCM", length: 256 }, true, ["encrypt"])) as CryptoKey;
  const iv = crypto.getRandomValues(new Uint8Array(IV_BYTES));
  const ciphertext = await crypto.subtle.encrypt(
    { name: "AES-GCM", iv, additionalData: additionalData(connectorId, keyId) },
    dataKey,
    new TextEncoder().encode(token),
  );
  const wrappedKey = await crypto.subtle.wrapKey("raw", dataKey, wrappingKey, { name: "RSA-OAEP" });
  return {
    ciphertext: base64UrlEncode(new Uint8Array(ciphertext)),
    iv: base64UrlEncode(iv),
    wrappedKey: base64UrlEncode(new Uint8Array(wrappedKey)),
    keyId,
  };
}

/**
 * Ingestion: open a sealed token for the row it was sealed for. A key id that
 * isn't this key's thumbprint is KEY_UNAVAILABLE before any crypto runs; any
 * envelope that then fails to open is TOKEN_UNREADABLE.
 */
export async function openToken(sealed: SealedToken, connectorId: string, privateKey: unknown): Promise<string> {
  const members = validatePrivateJwk(privateKey);
  const keyId = await jwkThumbprint(members);
  if (sealed.keyId !== keyId) {
    return keyUnavailable();
  }
  const unwrappingKey = await importConnectorPrivateKey(members);
  try {
    const iv = base64UrlDecode(sealed.iv);
    if (iv.length !== IV_BYTES) {
      throw new Error("bad iv");
    }
    const dataKey = await crypto.subtle.unwrapKey(
      "raw",
      base64UrlDecode(sealed.wrappedKey),
      unwrappingKey,
      { name: "RSA-OAEP" },
      { name: "AES-GCM" },
      false,
      ["decrypt"],
    );
    const plaintext = await crypto.subtle.decrypt(
      { name: "AES-GCM", iv, additionalData: additionalData(connectorId, keyId) },
      dataKey,
      base64UrlDecode(sealed.ciphertext),
    );
    return new TextDecoder("utf-8", { fatal: true, ignoreBOM: false }).decode(plaintext);
  } catch {
    throw new TokenEnvelopeError("TOKEN_UNREADABLE");
  }
}
