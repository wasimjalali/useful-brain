// @vitest-environment node
import { beforeAll, describe, expect, it } from "vitest";

import { DriveClient, DriveClientError, parseFolderLink, parseServiceAccountKey, type ServiceAccountKey } from "./drive-client";

const ID = "1BrightwellHandbookRoot";
const EMAIL = "drive-sync@brightwell-synthetic.iam.gserviceaccount.com";
const TOKEN = "ya29.CANARY-access-token";
const NOW = 1_766_000_000_000;

let key: ServiceAccountKey;
let publicKey: CryptoKey;

beforeAll(async () => {
  const pair = (await crypto.subtle.generateKey(
    { name: "RSASSA-PKCS1-v1_5", modulusLength: 2048, publicExponent: new Uint8Array([1, 0, 1]), hash: "SHA-256" },
    true,
    ["sign", "verify"],
  )) as CryptoKeyPair;
  publicKey = pair.publicKey;
  const der = Buffer.from(await crypto.subtle.exportKey("pkcs8", pair.privateKey)).toString("base64");
  key = { clientEmail: EMAIL, privateKey: `-----BEGIN PRIVATE KEY-----\n${der}\n-----END PRIVATE KEY-----\n` };
});

/** A client whose sign-in works and whose Drive requests get `answer`. Every request is kept. */
function client(answer: (request: Request) => Response | Promise<Response>) {
  const requests: Request[] = [];
  const drive = new DriveClient(
    key,
    async (request) => {
      requests.push(request);
      return new URL(request.url).hostname === "oauth2.googleapis.com" ? Response.json({ access_token: TOKEN }) : answer(request);
    },
    () => NOW,
  );
  return { drive, requests };
}

const refused = (status: number, reason: string, headers?: Record<string, string>) =>
  Response.json({ error: { code: status, message: `about ${ID}`, errors: [{ reason }] } }, { status, headers });

const file = (more: Record<string, unknown> = {}) => ({
  id: "1LeavePolicyDocument",
  name: "Leave policy",
  mimeType: "application/pdf",
  modifiedTime: "2026-12-01T09:00:00.000Z",
  size: "12",
  capabilities: { canDownload: true },
  ...more,
});

describe("parseFolderLink", () => {
  it.each([
    [`https://drive.google.com/drive/folders/${ID}`, { folderId: ID }],
    [`  https://drive.google.com/drive/folders/${ID}?usp=sharing  `, { folderId: ID }],
    [`https://drive.google.com/drive/u/1/folders/${ID}/`, { folderId: ID }],
    [`https://drive.google.com/open?id=${ID}`, { folderId: ID }],
    [`https://docs.google.com/document/d/${ID}/edit`, "file"],
    [`https://drive.google.com/file/d/${ID}/view`, "file"],
    ["https://drive.google.com/drive/my-drive", null],
    [`http://drive.google.com/drive/folders/${ID}`, null],
    [`https://drive.google.com.evil.example/drive/folders/${ID}`, null],
    [`https://evil.example/https://drive.google.com/drive/folders/${ID}`, null],
    [`https://drive.google.com/drive/folders/${ID}'%20or%20'a`, null],
    ["https://drive.google.com/drive/folders/..", null],
    [ID, null],
    ["", null],
    [undefined, null],
  ])("%s", (link, expected) => {
    expect(parseFolderLink(link)).toEqual(expected);
  });
});

describe("the key and sign-in", () => {
  it("keeps only the address and the private key", () => {
    const raw = JSON.stringify({ type: "service_account", client_email: EMAIL, private_key: key.privateKey, project_id: "p" });
    expect(parseServiceAccountKey(raw)).toEqual(key);
  });

  it.each([undefined, "", "not json CANARY", "{}", JSON.stringify({ client_email: "a@example.com", private_key: "PRIVATE KEY CANARY" })])(
    "refuses a bad key without quoting it (%#)",
    (raw) => {
      try {
        parseServiceAccountKey(raw);
        expect.unreachable();
      } catch (error) {
        expect(error).toMatchObject({ code: "KEY_UNAVAILABLE" });
        expect(String(error)).not.toContain("CANARY");
      }
    },
  );

  it("signs a read-only assertion for Google's token address, once for many requests", async () => {
    const { drive, requests } = client(() => Response.json({ files: [] }));
    await drive.listChildren(ID, null);
    await drive.listChildren(ID, null);
    expect(requests.map((request) => request.method)).toEqual(["POST", "GET", "GET"]);
    const form = new URLSearchParams(await requests[0]!.text());
    expect(form.get("grant_type")).toBe("urn:ietf:params:oauth:grant-type:jwt-bearer");
    const [header, claims, signature] = form.get("assertion")!.split(".") as [string, string, string];
    const decode = (part: string) => JSON.parse(Buffer.from(part, "base64url").toString()) as Record<string, unknown>;
    expect(decode(header)).toEqual({ alg: "RS256", typ: "JWT" });
    expect(decode(claims)).toEqual({
      iss: EMAIL,
      scope: "https://www.googleapis.com/auth/drive.readonly",
      aud: "https://oauth2.googleapis.com/token",
      iat: NOW / 1000,
      exp: NOW / 1000 + 3600,
    });
    await expect(
      crypto.subtle.verify("RSASSA-PKCS1-v1_5", publicKey, Buffer.from(signature, "base64url"), Buffer.from(`${header}.${claims}`)),
    ).resolves.toBe(true);
  });

  it.each([
    [400, "KEY_UNAVAILABLE"],
    [401, "KEY_UNAVAILABLE"],
    [503, "UNAVAILABLE"],
  ])("a sign-in Google answers with %i is %s", async (status, code) => {
    const drive = new DriveClient(key, async () => new Response("no", { status }));
    await expect(drive.getFolder(ID)).rejects.toMatchObject({ code });
  });
});

describe("requests", () => {
  it("asks for every file in shared drives too, and leaves out trash", async () => {
    const { drive, requests } = client(() => Response.json({ files: [file()], nextPageToken: "p2", incompleteSearch: true }));
    expect(await drive.listChildren(ID, "p1")).toMatchObject({ nextPageToken: "p2", incomplete: true, entries: [{ size: 12, canDownload: true }] });
    const { searchParams } = new URL(requests[1]!.url);
    expect(Object.fromEntries(searchParams)).toMatchObject({
      q: `'${ID}' in parents and trashed = false`,
      supportsAllDrives: "true",
      includeItemsFromAllDrives: "true",
      pageToken: "p1",
    });
    expect(searchParams.get("fields")).toContain("incompleteSearch");
    expect(searchParams.get("fields")).toContain("canListChildren");
  });

  it("lists the folders shared with the account, page by page, without one it can't open", async () => {
    const pages = [
      { files: [{ id: ID, name: "Handbook", sharingUser: { displayName: "Jordan Ellis" }, capabilities: { canListChildren: true } }], nextPageToken: "p2" },
      {
        files: [
          { id: "1PayrollFolder", name: "Payroll", capabilities: { canListChildren: true } },
          { id: "1LimitedFolder", name: "Limited", capabilities: { canListChildren: false } },
        ],
      },
    ];
    const { drive, requests } = client(() => Response.json(pages.shift()));
    expect(await drive.listSharedFolders()).toEqual({
      folders: [
        { id: ID, name: "Handbook", sharedBy: "Jordan Ellis" },
        { id: "1PayrollFolder", name: "Payroll", sharedBy: null },
      ],
      more: false,
    });
    const [first, second] = requests.slice(1).map((request) => new URL(request.url));
    expect(`${first!.origin}${first!.pathname}`).toBe("https://www.googleapis.com/drive/v3/files");
    expect(Object.fromEntries(first!.searchParams)).toMatchObject({
      q: "sharedWithMe = true and mimeType = 'application/vnd.google-apps.folder' and trashed = false",
      corpora: "user",
      supportsAllDrives: "true",
      includeItemsFromAllDrives: "true",
    });
    expect(first!.searchParams.has("pageToken")).toBe(false);
    expect(second!.searchParams.get("pageToken")).toBe("p2");
  });

  it("stops listing shared folders at the page limit, and passes on Drive's own doubt", async () => {
    const endless = client(() => Response.json({ files: [], nextPageToken: "again" }));
    expect(await endless.drive.listSharedFolders()).toEqual({ folders: [], more: true });
    expect(endless.requests).toHaveLength(4);
    const unsure = client(() => Response.json({ files: [], incompleteSearch: true }));
    expect(await unsure.drive.listSharedFolders()).toEqual({ folders: [], more: true });
    const broken = client(() => Response.json({ files: [{ id: "short", name: "x" }] }));
    await expect(broken.drive.listSharedFolders()).rejects.toMatchObject({ code: "RESPONSE_INVALID" });
  });

  it("sends no request for an id that isn't one", async () => {
    const { drive, requests } = client(() => Response.json({}));
    await expect(drive.listChildren("x' in parents or '1", null)).rejects.toMatchObject({ code: "RESPONSE_INVALID" });
    await expect(drive.download("../../oauth2/v1/tokeninfo", 10)).rejects.toMatchObject({ code: "RESPONSE_INVALID" });
    expect(requests).toEqual([]);
  });

  it.each([{ id: undefined }, { id: "short" }, { name: 3 }, { modifiedTime: undefined }, { size: "many" }])(
    "fails the page on an entry it can't read instead of skipping it: %o",
    async (broken) => {
      const { drive } = client(() => Response.json({ files: [file(), file(broken)] }));
      await expect(drive.listChildren(ID, null)).rejects.toMatchObject({ code: "RESPONSE_INVALID" });
    },
  );

  it("stops reading a file past its limit", async () => {
    const { drive } = client(() => new Response("0123456789"));
    expect(await drive.download(ID, 9)).toBeNull();
    expect(await drive.download(ID, 10)).toHaveLength(10);
  });

  it("never follows a redirect", async () => {
    const { drive, requests } = client(() => new Response(null, { status: 302, headers: { location: "https://evil.example/" } }));
    await expect(drive.download(ID, 10)).rejects.toMatchObject({ code: "UNAVAILABLE" });
    expect(requests.every((request) => request.redirect === "manual")).toBe(true);
    expect(requests).toHaveLength(2);
  });
});

describe("Google's refusals", () => {
  it.each([
    ["download", refused(429, "rateLimitExceeded", { "retry-after": "30" }), "RATE_LIMITED", 30],
    ["download", refused(403, "userRateLimitExceeded"), "RATE_LIMITED", null],
    ["export", refused(403, "exportSizeLimitExceeded"), "EXPORT_TOO_LARGE", null],
    ["export", refused(403, "cannotExportFile"), "DOWNLOAD_BLOCKED", null],
    ["download", refused(403, "cannotDownloadFile"), "DOWNLOAD_BLOCKED", null],
    ["list", refused(403, "insufficientFilePermissions"), "NOT_FOUND", null],
    ["list", refused(404, "notFound"), "NOT_FOUND", null],
    ["list", refused(403, "accessNotConfigured"), "KEY_UNAVAILABLE", null],
    ["list", refused(401, "authError"), "KEY_UNAVAILABLE", null],
    ["list", refused(500, "backendError"), "UNAVAILABLE", null],
    ["list", new Response("<html>", { status: 502 }), "UNAVAILABLE", null],
    ["list", new Response("not json"), "RESPONSE_INVALID", null],
  ])("%s, case %#", async (kind, answer, code, retryAfterS) => {
    const { drive } = client(() => answer);
    const request =
      kind === "list" ? drive.listChildren(ID, null) : kind === "export" ? drive.export(ID, "application/pdf", 10) : drive.download(ID, 10);
    const error = await request.then(
      () => expect.unreachable(),
      (reason: unknown) => reason as DriveClientError,
    );
    expect(error).toBeInstanceOf(DriveClientError);
    expect(error).toMatchObject({ code, retryAfterS });
    expect(`${error.message} ${JSON.stringify(error)}`).not.toMatch(new RegExp(`${ID}|CANARY`));
  });
});
