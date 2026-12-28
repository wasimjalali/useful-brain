import { vi } from "vitest";

import { FOLDER_MIME, SHORTCUT_MIME } from "../../../src/lib/connectors/drive-client";

/** A made-up Google Drive for the Brightwell folder, answering the requests the sync sends. Tests edit `items` directly. */
export const ROOT = "1BrightwellHandbookRoot";
export const DOC_MIME = "application/vnd.google-apps.document";
export const TOKEN_CANARY = "ya29.CANARY-access-token";

export type DriveItem = {
  id: string;
  name: string;
  mimeType: string;
  parent: string | null;
  content?: Uint8Array;
  modifiedTime?: string;
  trashed?: boolean;
  canDownload?: boolean;
  canListChildren?: boolean;
  size?: number;
  /** Who shared it, for a folder shared with the account: one with no parent. */
  sharedBy?: string;
};

const hex = async (algorithm: string, bytes: Uint8Array) =>
  [...new Uint8Array(await crypto.subtle.digest(algorithm, bytes as BufferSource))].map((byte) => byte.toString(16).padStart(2, "0")).join("");

export const driveError = (status: number, reason: string, headers?: Record<string, string>) =>
  Response.json({ error: { code: status, errors: [{ reason }] } }, { status, headers });

export class FakeDrive {
  items = new Map<string, DriveItem>();
  /** Answers a request before the recorded ones do. Return null to let it through. */
  before: ((url: URL) => Response | null | Promise<Response | null>) | null = null;
  pageSize = 1000;
  /** Every request as "list <folder>", "get <id>", "export <id>" or "download <id>". */
  readonly calls: string[] = [];

  constructor() {
    this.folder(ROOT, "Brightwell handbook", null);
  }

  folder(id: string, name: string, parent: string | null = ROOT, more: Partial<DriveItem> = {}) {
    return this.put({ id, name, mimeType: FOLDER_MIME, parent, ...more });
  }

  file(id: string, name: string, content: string | Uint8Array, more: Partial<DriveItem> = {}) {
    const bytes = typeof content === "string" ? new TextEncoder().encode(content) : content;
    return this.put({ id, name, mimeType: "text/markdown", parent: ROOT, content: bytes, ...more });
  }

  shortcut(id: string, name: string) {
    return this.put({ id, name, mimeType: SHORTCUT_MIME, parent: ROOT });
  }

  put(item: DriveItem) {
    this.items.set(item.id, item);
    return item;
  }

  count(prefix: string) {
    return this.calls.filter((call) => call.startsWith(prefix)).length;
  }

  private async describe(item: DriveItem) {
    const blob = item.content && !item.mimeType.startsWith("application/vnd.google-apps.");
    return {
      id: item.id,
      name: item.name,
      mimeType: item.mimeType,
      trashed: item.trashed === true,
      ...(item.parent ? { parents: [item.parent] } : {}),
      ...(item.sharedBy ? { sharingUser: { displayName: item.sharedBy } } : {}),
      modifiedTime: item.modifiedTime ?? "2026-12-01T09:00:00.000Z",
      ...(blob ? { md5Checksum: await hex("MD5", item.content!), size: String(item.size ?? item.content!.byteLength) } : {}),
      capabilities: {
        canDownload: item.canDownload ?? item.mimeType !== FOLDER_MIME,
        canListChildren: item.canListChildren ?? item.mimeType === FOLDER_MIME,
      },
    };
  }

  readonly fetch = async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
    const request = input instanceof Request ? input : new Request(input, init);
    const url = new URL(request.url);
    const early = await this.before?.(url);
    if (early) {
      return early;
    }
    if (url.origin === "https://oauth2.googleapis.com" && request.method === "POST") {
      return Response.json({ access_token: TOKEN_CANARY, expires_in: 3599, token_type: "Bearer" });
    }
    if (url.origin !== "https://www.googleapis.com" || request.headers.get("authorization") !== `Bearer ${TOKEN_CANARY}`) {
      return driveError(401, "authError");
    }
    if (url.pathname === "/drive/v3/files") {
      if (url.searchParams.get("q") === `sharedWithMe = true and mimeType = '${FOLDER_MIME}' and trashed = false`) {
        this.calls.push("shared");
        const shared = [...this.items.values()].filter((item) => item.mimeType === FOLDER_MIME && !item.parent && !item.trashed);
        return Response.json({ files: await Promise.all(shared.map((item) => this.describe(item))), incompleteSearch: false });
      }
      const parent = /^'([^']+)' in parents and trashed = false$/.exec(url.searchParams.get("q") ?? "")?.[1];
      this.calls.push(`list ${parent}`);
      const folder = this.items.get(parent ?? "");
      if (!folder) {
        return driveError(404, "notFound");
      }
      // Drive lists a folder the account may not open as empty, with a 200.
      const children =
        folder.canListChildren === false ? [] : [...this.items.values()].filter((item) => item.parent === parent && !item.trashed);
      const from = Number(url.searchParams.get("pageToken") ?? "0");
      const next = from + this.pageSize;
      return Response.json({
        files: await Promise.all(children.slice(from, next).map((item) => this.describe(item))),
        incompleteSearch: false,
        ...(next < children.length ? { nextPageToken: String(next) } : {}),
      });
    }
    const match = /^\/drive\/v3\/files\/([^/]+)(\/export)?$/.exec(url.pathname);
    const item = this.items.get(match?.[1] ?? "");
    const kind = match?.[2] ? "export" : url.searchParams.get("alt") === "media" ? "download" : "get";
    this.calls.push(`${kind} ${match?.[1]}`);
    if (!item) {
      return driveError(404, "notFound");
    }
    return kind === "get" ? Response.json(await this.describe(item)) : new Response(item.content as BodyInit);
  };
}

/** A service account key made for this run, never committed. */
export async function fakeServiceAccountKey(): Promise<string> {
  const pair = (await crypto.subtle.generateKey(
    { name: "RSASSA-PKCS1-v1_5", modulusLength: 2048, publicExponent: new Uint8Array([1, 0, 1]), hash: "SHA-256" },
    true,
    ["sign", "verify"],
  )) as CryptoKeyPair;
  const der = new Uint8Array((await crypto.subtle.exportKey("pkcs8", pair.privateKey)) as ArrayBuffer);
  const base64 = btoa(String.fromCharCode(...der));
  return JSON.stringify({
    client_email: "drive-sync@brightwell-synthetic.iam.gserviceaccount.com",
    private_key: `-----BEGIN PRIVATE KEY-----\n${base64}\n-----END PRIVATE KEY-----\n`,
  });
}

export function serve(drive: FakeDrive) {
  return vi.spyOn(globalThis, "fetch").mockImplementation(drive.fetch);
}
