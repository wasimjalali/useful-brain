/**
 * The read-only Google Drive client (docs/decisions/0017-google-drive-sync.md).
 *
 * It signs in as a service account with the `drive.readonly` scope, so it sees
 * only the folders shared with that account's address. It sends one POST (the
 * token exchange) and otherwise only GETs, to fixed Drive paths with a checked
 * file id, and never follows a redirect. Every failure is a `DriveClientError`
 * with a fixed code: never a body, a header or the key.
 */

import { readBounded } from "./github-client";
import { base64UrlEncode } from "./token-envelope";

const TOKEN_URL = "https://oauth2.googleapis.com/token";
const API_ORIGIN = "https://www.googleapis.com";
const FILES_PATH = "/drive/v3/files";
const SCOPE = "https://www.googleapis.com/auth/drive.readonly";
const TOKEN_LIFETIME_S = 3600;
const METADATA_DEADLINE_MS = 20_000;
/** A 25 MB file, or an export Google builds while we wait. */
const CONTENT_DEADLINE_MS = 120_000;
/** 1,000 children with the fields below are well under 1 MB. */
const MAX_JSON_BYTES = 4 * 1024 * 1024;
const ERROR_BODY_BYTES = 16 * 1024;
const PAGE_SIZE = 1000;
const SHARED_PAGE_SIZE = 100;
/** Settings lists at most this many pages of shared folders. One past them is connected by its link instead. */
const MAX_SHARED_PAGES = 3;

export const FOLDER_MIME = "application/vnd.google-apps.folder";
export const SHORTCUT_MIME = "application/vnd.google-apps.shortcut";

const FILE_ID = /^[A-Za-z0-9_-]{10,128}$/;
const ENTRY_FIELDS =
  "id,name,mimeType,modifiedTime,md5Checksum,sha256Checksum,size,capabilities(canDownload,canListChildren)";

export type DriveClientErrorCode =
  /** The key is missing, malformed or refused, or the Drive API is off for its project. */
  | "KEY_UNAVAILABLE"
  /** The item doesn't exist, or isn't shared with the account. Drive answers both alike. */
  | "NOT_FOUND"
  | "RATE_LIMITED"
  /** The owner turned off downloads, or Drive refuses this file's content. */
  | "DOWNLOAD_BLOCKED"
  /** Google stops exports at 10 MB. */
  | "EXPORT_TOO_LARGE"
  | "RESPONSE_INVALID"
  | "UNAVAILABLE";

export class DriveClientError extends Error {
  constructor(
    readonly code: DriveClientErrorCode,
    /** Seconds Drive asked to wait, when it said. */
    readonly retryAfterS: number | null = null,
  ) {
    super(`drive ${code}`);
    this.name = "DriveClientError";
  }
}

export type ServiceAccountKey = { clientEmail: string; privateKey: string };

/** The key as Google issues it (the JSON file's text). Only the two fields the sign-in needs are kept. */
export function parseServiceAccountKey(raw: unknown): ServiceAccountKey {
  try {
    const key = JSON.parse(raw as string) as { client_email?: unknown; private_key?: unknown };
    if (
      typeof key.client_email === "string" &&
      /^[^\s@]+@[^\s@]+\.gserviceaccount\.com$/.test(key.client_email) &&
      typeof key.private_key === "string" &&
      key.private_key.includes("PRIVATE KEY")
    ) {
      return { clientEmail: key.client_email, privateKey: key.private_key };
    }
  } catch {
    // The parse error could quote the key, so it's dropped here.
  }
  throw new DriveClientError("KEY_UNAVAILABLE");
}

function text(value: string): string {
  return base64UrlEncode(new TextEncoder().encode(value));
}

async function signedAssertion(key: ServiceAccountKey, nowMs: number): Promise<string> {
  const issued = Math.floor(nowMs / 1000);
  const claims = { iss: key.clientEmail, scope: SCOPE, aud: TOKEN_URL, iat: issued, exp: issued + TOKEN_LIFETIME_S };
  const unsigned = `${text(JSON.stringify({ alg: "RS256", typ: "JWT" }))}.${text(JSON.stringify(claims))}`;
  try {
    const der = Uint8Array.from(atob(key.privateKey.replace(/-----[^-]+-----|\s/g, "")), (char) => char.charCodeAt(0));
    const signingKey = await crypto.subtle.importKey("pkcs8", der, { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" }, false, ["sign"]);
    const signature = await crypto.subtle.sign("RSASSA-PKCS1-v1_5", signingKey, new TextEncoder().encode(unsigned));
    return `${unsigned}.${base64UrlEncode(new Uint8Array(signature))}`;
  } catch {
    throw new DriveClientError("KEY_UNAVAILABLE");
  }
}

export function isDriveFileId(value: unknown): value is string {
  return typeof value === "string" && FILE_ID.test(value);
}

/**
 * The folder id in a link copied from Drive (`/drive/folders/<id>`, with or
 * without an account segment, or the older `open?id=`). `null` for any other
 * text; a link to a file is `"file"`, so the admin can be told.
 */
export function parseFolderLink(value: unknown): { folderId: string } | "file" | null {
  if (typeof value !== "string" || value.length > 2_000) {
    return null;
  }
  let url: URL;
  try {
    url = new URL(value.trim());
  } catch {
    return null;
  }
  if (url.protocol !== "https:" || (url.hostname !== "drive.google.com" && url.hostname !== "docs.google.com")) {
    return null;
  }
  const inPath = /\/folders\/([^/]+)\/?$/.exec(url.pathname)?.[1];
  const id = inPath ?? (url.pathname === "/open" ? url.searchParams.get("id") : null);
  if (isDriveFileId(id)) {
    return { folderId: id };
  }
  return /\/d\/[^/]+/.test(url.pathname) ? "file" : null;
}

export function driveFolderUrl(folderId: string): string {
  return `https://drive.google.com/drive/folders/${folderId}`;
}

/** Opens any Drive file in its own editor or viewer. */
export function driveFileUrl(fileId: string): string {
  return `https://drive.google.com/open?id=${fileId}`;
}

type DriveRequest =
  | { kind: "shared"; pageToken: string | null }
  | { kind: "parent"; id: string }
  | { kind: "file"; id: string }
  | { kind: "children"; id: string; pageToken: string | null }
  | { kind: "content"; id: string }
  | { kind: "export"; id: string; mimeType: string };

function requestUrl(request: DriveRequest): URL {
  if (request.kind === "shared") {
    const url = new URL(`${API_ORIGIN}${FILES_PATH}`);
    url.searchParams.set("q", `sharedWithMe = true and mimeType = '${FOLDER_MIME}' and trashed = false`);
    url.searchParams.set("corpora", "user");
    url.searchParams.set("supportsAllDrives", "true");
    url.searchParams.set("includeItemsFromAllDrives", "true");
    url.searchParams.set("orderBy", "sharedWithMeTime desc");
    url.searchParams.set("pageSize", String(SHARED_PAGE_SIZE));
    url.searchParams.set("fields", "nextPageToken,incompleteSearch,files(id,name,sharingUser(displayName),capabilities(canListChildren))");
    if (request.pageToken !== null) {
      url.searchParams.set("pageToken", request.pageToken);
    }
    return url;
  }
  // An id from a listing goes into a path and a query, so it's checked every time.
  if (!isDriveFileId(request.id)) {
    throw new DriveClientError("RESPONSE_INVALID");
  }
  const url = new URL(
    request.kind === "children"
      ? `${API_ORIGIN}${FILES_PATH}`
      : `${API_ORIGIN}${FILES_PATH}/${request.id}${request.kind === "export" ? "/export" : ""}`,
  );
  if (request.kind === "export") {
    url.searchParams.set("mimeType", request.mimeType);
    return url;
  }
  url.searchParams.set("supportsAllDrives", "true");
  if (request.kind === "file") {
    url.searchParams.set("fields", "id,name,mimeType,trashed,capabilities(canListChildren)");
  } else if (request.kind === "parent") {
    url.searchParams.set("fields", "id,parents");
  } else if (request.kind === "content") {
    url.searchParams.set("alt", "media");
  } else {
    url.searchParams.set("q", `'${request.id}' in parents and trashed = false`);
    url.searchParams.set("includeItemsFromAllDrives", "true");
    url.searchParams.set("pageSize", String(PAGE_SIZE));
    url.searchParams.set("fields", `nextPageToken,incompleteSearch,files(${ENTRY_FIELDS})`);
    if (request.pageToken !== null) {
      url.searchParams.set("pageToken", request.pageToken);
    }
  }
  return url;
}

const RATE_REASONS = new Set(["rateLimitExceeded", "userRateLimitExceeded", "dailyLimitExceeded", "RATE_LIMIT_EXCEEDED"]);
const PROJECT_REASONS = new Set(["accessNotConfigured", "SERVICE_DISABLED"]);

/** The `reason`s of a Drive error body. They're only matched, never returned. */
function errorReasons(body: Uint8Array | null): string[] {
  try {
    const parsed = JSON.parse(new TextDecoder().decode(body ?? new Uint8Array())) as {
      error?: { errors?: Array<{ reason?: unknown }>; details?: Array<{ reason?: unknown }> };
    };
    return [...(parsed.error?.errors ?? []), ...(parsed.error?.details ?? [])].flatMap((item) =>
      typeof item.reason === "string" ? [item.reason] : [],
    );
  } catch {
    return [];
  }
}

function classify(status: number, reasons: string[], retryAfterS: number | null, kind: DriveRequest["kind"]): DriveClientError {
  if (status === 429 || (status === 403 && reasons.some((reason) => RATE_REASONS.has(reason)))) {
    return new DriveClientError("RATE_LIMITED", retryAfterS);
  }
  if (status === 401 || (status === 403 && reasons.some((reason) => PROJECT_REASONS.has(reason)))) {
    return new DriveClientError("KEY_UNAVAILABLE");
  }
  if (status === 403 && reasons.includes("exportSizeLimitExceeded")) {
    return new DriveClientError("EXPORT_TOO_LARGE");
  }
  if (status === 403 && (kind === "content" || kind === "export")) {
    return new DriveClientError("DOWNLOAD_BLOCKED");
  }
  if (status === 404 || status === 403) {
    return new DriveClientError("NOT_FOUND");
  }
  return new DriveClientError("UNAVAILABLE");
}

/** One child of a folder, as Drive lists it. */
export type DriveEntry = {
  id: string;
  name: string;
  mimeType: string;
  /** The last edit by anyone. The only version a Google Doc or Sheet has. */
  modifiedTime: string;
  /** Checksums and size exist only for files with bytes of their own. */
  sha256: string | null;
  md5: string | null;
  size: number | null;
  canDownload: boolean;
  /** False on a folder whose contents the account may not see. Drive then lists it as empty. */
  canListChildren: boolean;
};

export type DriveFolder = { id: string; name: string; isFolder: boolean; trashed: boolean; canListChildren: boolean };

/** A folder someone shared with the account. `sharedBy` is that person's name, when Drive says. */
export type SharedDriveFolder = { id: string; name: string; sharedBy: string | null };

function toSharedFolder(value: unknown): SharedDriveFolder & { canListChildren: boolean } {
  const item = (value && typeof value === "object" ? value : {}) as Record<string, unknown>;
  const capabilities = (item.capabilities ?? {}) as Record<string, unknown>;
  const sharedBy = ((item.sharingUser ?? {}) as Record<string, unknown>).displayName;
  if (!isDriveFileId(item.id) || typeof item.name !== "string") {
    throw new DriveClientError("RESPONSE_INVALID");
  }
  return {
    id: item.id,
    name: item.name,
    sharedBy: typeof sharedBy === "string" && sharedBy !== "" ? sharedBy : null,
    canListChildren: capabilities.canListChildren === true,
  };
}

function toEntry(value: unknown): DriveEntry {
  const item = (value && typeof value === "object" ? value : {}) as Record<string, unknown>;
  const capabilities = (item.capabilities ?? {}) as Record<string, unknown>;
  const size = item.size === undefined ? null : Number(item.size);
  if (
    !isDriveFileId(item.id) ||
    typeof item.name !== "string" ||
    typeof item.mimeType !== "string" ||
    typeof item.modifiedTime !== "string" ||
    (size !== null && (!Number.isSafeInteger(size) || size < 0))
  ) {
    // Skipping an entry we can't read would make its document look removed.
    throw new DriveClientError("RESPONSE_INVALID");
  }
  return {
    id: item.id,
    name: item.name,
    mimeType: item.mimeType,
    modifiedTime: item.modifiedTime,
    sha256: typeof item.sha256Checksum === "string" ? item.sha256Checksum.toLowerCase() : null,
    md5: typeof item.md5Checksum === "string" ? item.md5Checksum.toLowerCase() : null,
    size,
    canDownload: capabilities.canDownload === true,
    canListChildren: capabilities.canListChildren === true,
  };
}

export type DriveFetch = (request: Request) => Promise<Response>;

export class DriveClient {
  private accessToken: string | null = null;

  constructor(
    private readonly key: ServiceAccountKey,
    private readonly fetchImpl: DriveFetch = (request) => fetch(request),
    private readonly now: () => number = Date.now,
  ) {}

  /** One item's metadata: what the connect check and each listing read of the shared folder itself. */
  async getFolder(id: string): Promise<DriveFolder> {
    const body = await this.getJson({ kind: "file", id });
    const capabilities = (body.capabilities ?? {}) as Record<string, unknown>;
    if (body.id !== id || typeof body.name !== "string" || typeof body.mimeType !== "string") {
      throw new DriveClientError("RESPONSE_INVALID");
    }
    return {
      id,
      name: body.name,
      isFolder: body.mimeType === FOLDER_MIME,
      trashed: body.trashed === true,
      canListChildren: capabilities.canListChildren === true,
    };
  }

  /**
   * The folders shared with the account, last shared first (`sharedWithMe`). A folder it reaches another way, such as
   * through a shared drive it's a member of, isn't in that collection. `more` is true when the page limit cut the list
   * short or Drive says it didn't search everything.
   */
  async listSharedFolders(): Promise<{ folders: SharedDriveFolder[]; more: boolean }> {
    const folders: SharedDriveFolder[] = [];
    let pageToken: string | null = null;
    let incomplete = false;
    for (let page = 0; page < MAX_SHARED_PAGES; page += 1) {
      const body = await this.getJson({ kind: "shared", pageToken });
      if (!Array.isArray(body.files) || (body.nextPageToken !== undefined && typeof body.nextPageToken !== "string")) {
        throw new DriveClientError("RESPONSE_INVALID");
      }
      for (const { canListChildren, ...folder } of body.files.map(toSharedFolder)) {
        if (canListChildren) folders.push(folder);
      }
      incomplete ||= body.incompleteSearch === true;
      pageToken = (body.nextPageToken as string | undefined) ?? null;
      if (pageToken === null) {
        return { folders, more: incomplete };
      }
    }
    return { folders, more: true };
  }

  /** The folder an item sits in, or null at the top of what the account can see. */
  async getParent(id: string): Promise<string | null> {
    let body: Record<string, unknown>;
    try {
      body = await this.getJson({ kind: "parent", id });
    } catch (error) {
      if (error instanceof DriveClientError && error.code === "NOT_FOUND") {
        return null;
      }
      throw error;
    }
    const parent = Array.isArray(body.parents) ? (body.parents[0] as unknown) : undefined;
    if (body.id !== id || (parent !== undefined && !isDriveFileId(parent))) {
      throw new DriveClientError("RESPONSE_INVALID");
    }
    return parent ?? null;
  }

  /** One page of a folder's direct children. `incomplete` is Drive saying it didn't search everything. */
  async listChildren(
    id: string,
    pageToken: string | null,
  ): Promise<{ entries: DriveEntry[]; nextPageToken: string | null; incomplete: boolean }> {
    const body = await this.getJson({ kind: "children", id, pageToken });
    if (!Array.isArray(body.files) || (body.nextPageToken !== undefined && typeof body.nextPageToken !== "string")) {
      throw new DriveClientError("RESPONSE_INVALID");
    }
    return {
      entries: body.files.map(toEntry),
      nextPageToken: (body.nextPageToken as string | undefined) ?? null,
      incomplete: body.incompleteSearch === true,
    };
  }

  /** A file's own bytes, or `null` past `maxBytes`. */
  async download(id: string, maxBytes: number): Promise<Uint8Array | null> {
    return this.content({ kind: "content", id }, maxBytes);
  }

  /** A Google Doc or Sheet in another format, or `null` past `maxBytes`. */
  async export(id: string, mimeType: string, maxBytes: number): Promise<Uint8Array | null> {
    return this.content({ kind: "export", id, mimeType }, maxBytes);
  }

  private async content(request: DriveRequest, maxBytes: number): Promise<Uint8Array | null> {
    const response = await this.get(request, CONTENT_DEADLINE_MS);
    try {
      return await readBounded(response, maxBytes);
    } catch {
      throw new DriveClientError("UNAVAILABLE");
    }
  }

  private async getJson(request: DriveRequest): Promise<Record<string, unknown>> {
    return readJson(await this.get(request, METADATA_DEADLINE_MS));
  }

  private async get(request: DriveRequest, deadlineMs: number): Promise<Response> {
    const url = requestUrl(request);
    this.accessToken ??= await this.signIn();
    const response = await this.send(
      new Request(url, {
        redirect: "manual",
        headers: { authorization: `Bearer ${this.accessToken}` },
        signal: AbortSignal.timeout(deadlineMs),
      }),
    );
    if (response.ok) {
      return response;
    }
    const retryAfter = response.headers.get("retry-after");
    const body = await readBounded(response, ERROR_BODY_BYTES).catch(() => null);
    throw classify(
      response.status,
      errorReasons(body),
      retryAfter !== null && /^\d{1,6}$/.test(retryAfter) ? Number(retryAfter) : null,
      request.kind,
    );
  }

  private async signIn(): Promise<string> {
    const response = await this.send(
      new Request(TOKEN_URL, {
        method: "POST",
        redirect: "manual",
        headers: { "content-type": "application/x-www-form-urlencoded" },
        body: new URLSearchParams({
          grant_type: "urn:ietf:params:oauth:grant-type:jwt-bearer",
          assertion: await signedAssertion(this.key, this.now()),
        }).toString(),
        signal: AbortSignal.timeout(METADATA_DEADLINE_MS),
      }),
    );
    if (!response.ok) {
      await response.body?.cancel();
      // 400 and 401 are Google refusing the key; anything else can pass.
      throw new DriveClientError(response.status === 400 || response.status === 401 ? "KEY_UNAVAILABLE" : "UNAVAILABLE");
    }
    const { access_token: token } = await readJson(response);
    if (typeof token !== "string" || token === "") {
      throw new DriveClientError("RESPONSE_INVALID");
    }
    return token;
  }

  private async send(request: Request): Promise<Response> {
    try {
      return await this.fetchImpl(request);
    } catch {
      throw new DriveClientError("UNAVAILABLE");
    }
  }
}

async function readJson(response: Response): Promise<Record<string, unknown>> {
  const bytes = await readBounded(response, MAX_JSON_BYTES).catch(() => {
    throw new DriveClientError("UNAVAILABLE");
  });
  try {
    const body: unknown = JSON.parse(new TextDecoder().decode(bytes ?? new Uint8Array()));
    if (body && typeof body === "object" && !Array.isArray(body)) {
      return body as Record<string, unknown>;
    }
  } catch {
    // Falls through: the answer isn't quoted.
  }
  throw new DriveClientError("RESPONSE_INVALID");
}
