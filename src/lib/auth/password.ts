const PBKDF2_ITERATIONS = 100_000;
const SALT_BYTES = 16;
const KEY_BITS = 256;

function bytesToHex(bytes: Uint8Array): string {
  return [...bytes].map((byte) => byte.toString(16).padStart(2, "0")).join("");
}

function hexToBytes(hex: string): Uint8Array | null {
  if (hex.length % 2 !== 0 || !/^[0-9a-f]+$/i.test(hex)) {
    return null;
  }
  const bytes = new Uint8Array(hex.length / 2);
  for (let index = 0; index < bytes.length; index += 1) {
    bytes[index] = Number.parseInt(hex.slice(index * 2, index * 2 + 2), 16);
  }
  return bytes;
}

async function deriveKey(password: string, salt: Uint8Array, iterations: number): Promise<Uint8Array> {
  const material = await crypto.subtle.importKey(
    "raw",
    new TextEncoder().encode(password),
    "PBKDF2",
    false,
    ["deriveBits"],
  );
  const bits = await crypto.subtle.deriveBits(
    {
      name: "PBKDF2",
      hash: "SHA-256",
      salt: salt as BufferSource,
      iterations,
    },
    material,
    KEY_BITS,
  );
  return new Uint8Array(bits);
}

export async function hashPassword(password: string): Promise<string> {
  const salt = crypto.getRandomValues(new Uint8Array(SALT_BYTES));
  const key = await deriveKey(password, salt, PBKDF2_ITERATIONS);
  return `pbkdf2$sha256$${PBKDF2_ITERATIONS}$${bytesToHex(salt)}$${bytesToHex(key)}`;
}

type StoredHash = { iterations: number; salt: Uint8Array; key: Uint8Array };

function parseHash(stored: string): StoredHash | null {
  const parts = stored.split("$");
  if (parts.length !== 5 || parts[0] !== "pbkdf2" || parts[1] !== "sha256") {
    return null;
  }
  const iterations = Number.parseInt(parts[2], 10);
  const salt = hexToBytes(parts[3]);
  const key = hexToBytes(parts[4]);
  return Number.isFinite(iterations) && iterations >= 1 && salt && key ? { iterations, salt, key } : null;
}

/** What a password is checked against when there's no usable hash. The answer is always no. */
const NO_HASH: StoredHash = {
  iterations: PBKDF2_ITERATIONS,
  salt: new Uint8Array(SALT_BYTES),
  key: new Uint8Array(KEY_BITS / 8),
};

/** Whether the password matches. Derives one key every time, also with no hash (null) or one that can't be read. */
export async function verifyPassword(password: string, stored: string | null): Promise<boolean> {
  const usable = stored === null ? null : parseHash(stored);
  const { iterations, salt, key } = usable ?? NO_HASH;
  const actual = await deriveKey(password, salt, iterations);
  if (!usable || actual.byteLength !== key.byteLength) {
    return false;
  }
  let mismatch = 0;
  for (let index = 0; index < actual.byteLength; index += 1) {
    mismatch |= actual[index] ^ key[index];
  }
  return mismatch === 0;
}
