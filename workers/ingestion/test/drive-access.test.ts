import { createExecutionContext } from "cloudflare:test";
import { env } from "cloudflare:workers";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import { DriveAccess } from "../src";
import { DOC_MIME, driveError, FakeDrive, fakeServiceAccountKey, ROOT, serve } from "./fake-drive";

let key: string;
let drive: FakeDrive;

const access = (secret: string | undefined = key) =>
  new DriveAccess(createExecutionContext(), { ...env, GOOGLE_DRIVE_SERVICE_ACCOUNT_KEY: secret } as never);

beforeAll(async () => {
  key = await fakeServiceAccountKey();
});

beforeEach(() => {
  drive = new FakeDrive();
  serve(drive);
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe("what Brain can ask of the Drive key", () => {
  it("gives out the address to share with, and nothing else of the key", async () => {
    expect(await access().shareAddress()).toBe("drive-sync@brightwell-synthetic.iam.gserviceaccount.com");
    expect(await access("").shareAddress()).toBeNull();
    expect(await access("{}").shareAddress()).toBeNull();
  });

  it("names a shared folder", async () => {
    expect(await access().checkFolder(ROOT)).toEqual({ ok: true, name: "Brightwell handbook" });
    expect(drive.calls).toEqual([`get ${ROOT}`]);
  });

  it("lists the folders shared with it, never what's inside them or a file", async () => {
    drive.folder("1PayrollFolder", "Payroll", null, { sharedBy: "Jordan Ellis" });
    drive.folder("1InsidePayroll", "Slips", "1PayrollFolder");
    drive.folder("1TrashedFolder", "Old", null, { trashed: true });
    drive.put({ id: "1LeavePolicyDocument", name: "Leave", mimeType: DOC_MIME, parent: null });
    expect(await access().sharedFolders()).toEqual({
      ok: true,
      folders: [
        { id: ROOT, name: "Brightwell handbook", sharedBy: null },
        { id: "1PayrollFolder", name: "Payroll", sharedBy: "Jordan Ellis" },
      ],
      more: false,
    });
    drive.before = (url) => (url.hostname === "www.googleapis.com" ? driveError(429, "rateLimitExceeded") : null);
    expect(await access().sharedFolders()).toEqual({ ok: false, code: "RATE_LIMITED" });
    expect(await access("").sharedFolders()).toEqual({ ok: false, code: "KEY_UNAVAILABLE" });
  });

  it("finds the outer folder at any depth, and asks about each parent once", async () => {
    drive.folder("1PeopleFolder", "People");
    drive.folder("1PayrollFolder", "Payroll", "1PeopleFolder");
    drive.folder("1BonusFolder", "Bonus", "1PeopleFolder");
    drive.folder("1ApartFolder", "Apart", null);
    const inner = ["1PayrollFolder", "1BonusFolder", "1ApartFolder", "1NobodySharedThis"];
    expect(await access().outerFolders(inner, [ROOT])).toEqual({
      ok: true,
      outer: { "1PayrollFolder": ROOT, "1BonusFolder": ROOT },
    });
    expect(drive.count("get 1PeopleFolder")).toBe(1);
    drive.before = (url) => (url.hostname === "www.googleapis.com" ? driveError(500, "backendError") : null);
    expect(await access().outerFolders(inner, [ROOT])).toEqual({ ok: false, code: "UNAVAILABLE" });
  });

  it("answers a fixed code for anything else", async () => {
    drive.put({ id: "1LeavePolicyDocument", name: "Leave", mimeType: DOC_MIME, parent: ROOT });
    drive.folder("1TrashedFolder", "Old", null, { trashed: true });
    drive.folder("1LimitedFolder", "Payroll", null, { canListChildren: false });
    const code = async (id: string) => {
      const answer = await access().checkFolder(id);
      return answer.ok ? "ok" : answer.code;
    };
    expect(await code("1LeavePolicyDocument")).toBe("NOT_A_FOLDER");
    expect(await code("1TrashedFolder")).toBe("TRASHED");
    expect(await code("1LimitedFolder")).toBe("NOT_SHARED");
    expect(await code("1NobodySharedThis")).toBe("NOT_SHARED");
    drive.before = (url) => (url.hostname === "www.googleapis.com" ? driveError(429, "rateLimitExceeded") : null);
    expect(await code(ROOT)).toBe("RATE_LIMITED");
    drive.before = () => new Response("no", { status: 401 });
    expect(await code(ROOT)).toBe("KEY_UNAVAILABLE");
    expect(await access("").checkFolder(ROOT)).toEqual({ ok: false, code: "KEY_UNAVAILABLE" });
  });
});
