// @vitest-environment node
import { describe, expect, it } from "vitest";

import { sha256Hex } from "../ingest/digests";
import { readersToAcl } from "../ingest/upload-validation";
import { DriveClientError, FOLDER_MIME, SHORTCUT_MIME, type DriveEntry } from "./drive-client";
import { PDF_READER } from "../ingest/pdf-reader";
import { listDriveFolder, MAX_REREAD_TRIES, MAX_REREADS, planDriveSync, type DriveDocument, type DriveListing, type PdfTry } from "./drive-listing";

const ROOT = "root-folder";
const DOC = "application/vnd.google-apps.document";
const SHEET = "application/vnd.google-apps.spreadsheet";
const ENGINEERING = readersToAcl({ kind: "departments", names: ["engineering"] });
const HR = readersToAcl({ kind: "departments", names: ["hr"] });

function entry(id: string, more: Partial<DriveEntry> = {}): DriveEntry {
  return {
    id,
    name: `${id}.md`,
    mimeType: "text/markdown",
    modifiedTime: "2026-12-01T09:00:00.000Z",
    sha256: null,
    md5: `md5-${id}`,
    size: 10,
    canDownload: true,
    canListChildren: false,
    ...more,
  };
}
const folder = (id: string, more: Partial<DriveEntry> = {}) =>
  entry(id, { name: id, mimeType: FOLDER_MIME, md5: null, size: null, canListChildren: true, ...more });

type Tree = Record<string, DriveEntry[]>;
const root = { id: ROOT, name: "Handbook", isFolder: true, trashed: false, canListChildren: true };

/** A client over `tree`, one entry per page, so every listing is paged. */
function client(tree: Tree, options: { root?: Partial<typeof root>; incompleteOn?: string } = {}) {
  return {
    getFolder: async () => ({ ...root, ...options.root }),
    listChildren: async (id: string, pageToken: string | null) => {
      if (!tree[id]) throw new DriveClientError("NOT_FOUND");
      const at = Number(pageToken ?? 0);
      return {
        entries: tree[id].slice(at, at + 1),
        nextPageToken: at + 1 < tree[id].length ? String(at + 1) : null,
        incomplete: options.incompleteOn === id,
      };
    },
  };
}

async function listed(tree: Tree, skip: string[] = []): Promise<DriveListing> {
  const listing = await listDriveFolder(client(tree), ROOT, new Set(skip));
  if (!listing.ok) throw new Error(listing.code);
  return listing;
}
const one = async (more: Partial<DriveEntry>) => {
  const { files, issues } = await listed({ [ROOT]: [entry("a", more)] });
  return files[0] ?? issues[0]!;
};

describe("listDriveFolder", () => {
  it("walks every page and subfolder, and names files by their path", async () => {
    const listing = await listed({
      [ROOT]: [entry("a"), folder("Policies"), entry("b")],
      Policies: [entry("c"), folder("Old")],
      Old: [entry("d", { name: "2024/25.md" })],
    });
    expect(listing.files.map((file) => file.name)).toEqual(["a.md", "b.md", "Policies/c.md", "Policies/Old/2024-25.md"]);
  });

  it.each([
    [{ name: "Leave", mimeType: DOC, md5: null }, "Leave.docx"],
    [{ name: "Leave v2.1", mimeType: DOC, md5: null }, "Leave v2.1.docx"],
    [{ name: "Budget", mimeType: SHEET, md5: null }, "Budget.xlsx"],
    [{ name: "scan", mimeType: "image/png" }, "scan.png"],
    [{ name: "Report.PDF", mimeType: "application/pdf" }, "Report.PDF"],
  ])("%o comes in as %s", async (more, name) => {
    expect(await one(more)).toMatchObject({ name, exportAs: name.endsWith("x") ? expect.any(String) : null });
  });

  it.each([
    [{ mimeType: SHORTCUT_MIME, name: "Payroll" }, "SHORTCUT"],
    [{ mimeType: SHORTCUT_MIME, name: "Payroll.md" }, "SHORTCUT"],
    [{ mimeType: "application/vnd.google-apps.presentation", name: "Deck.pdf" }, "TYPE_NOT_SYNCED"],
    [{ mimeType: "video/mp4", name: "Tour.mp4" }, "TYPE_NOT_SYNCED"],
    [{ canDownload: false }, "DOWNLOAD_BLOCKED"],
    [{ size: 26 * 1024 * 1024 }, "FILE_TOO_LARGE"],
  ])("leaves out %o as %s", async (more, code) => {
    expect(await one(more)).toMatchObject({ code });
  });

  it.each([
    [{ root: { trashed: true } }, "FOLDER_TRASHED", null],
    [{ root: { canListChildren: false } }, "FOLDER_NOT_SHARED", null],
    [{ root: { isFolder: false } }, "FOLDER_NOT_SHARED", null],
    [{ incompleteOn: ROOT }, "LISTING_INCOMPLETE", null],
    [{ incompleteOn: "Policies" }, "LISTING_INCOMPLETE", null],
  ])("fails instead of returning part of the folder: %o", async (options, code, item) => {
    const drive = client({ [ROOT]: [entry("a"), folder("Policies")], Policies: [entry("b")] }, options);
    expect(await listDriveFolder(drive, ROOT, new Set())).toEqual({ ok: false, code, item });
  });

  it("fails on a subfolder it can see but not open, which Drive lists as empty", async () => {
    const drive = client({ [ROOT]: [entry("a"), folder("Payroll", { canListChildren: false })], Payroll: [] });
    expect(await listDriveFolder(drive, ROOT, new Set())).toEqual({ ok: false, code: "SUBFOLDER_CLOSED", item: "Payroll" });
  });

  it("fails when a subfolder goes away during the listing", async () => {
    expect(await listDriveFolder(client({ [ROOT]: [folder("Gone")] }), ROOT, new Set())).toMatchObject({ code: "LISTING_INCOMPLETE" });
  });

  it("stops at its limits, and never loops on a folder it has seen", async () => {
    const files = { [ROOT]: [entry("a"), entry("b"), entry("c")] };
    const limits = { maxFiles: 2, maxFolders: 2 };
    expect(await listDriveFolder(client(files), ROOT, new Set(), limits)).toMatchObject({ code: "TOO_MANY_FILES" });
    const folders = { [ROOT]: [folder("f1"), folder("f2")], f1: [], f2: [] };
    expect(await listDriveFolder(client(folders), ROOT, new Set(), limits)).toMatchObject({ code: "TOO_MANY_FILES" });
    expect((await listed({ [ROOT]: [folder("f1")], f1: [folder(ROOT), folder("f1"), entry("a")] })).files).toHaveLength(1);
  });

  it("leaves a folder with its own connection to that one", async () => {
    const tree = { [ROOT]: [entry("a"), folder("Payroll", { canListChildren: false })], Payroll: [entry("b")] };
    expect((await listed(tree, ["Payroll"])).files.map((file) => file.fileId)).toEqual(["a"]);
  });

  it("changes the digest for an edit, a rename, a move, an added file or a new problem, and for nothing else", async () => {
    const digest = async (tree: Tree) => (await listed(tree)).digest;
    const before = await digest({ [ROOT]: [entry("a"), entry("b")] });
    expect(await digest({ [ROOT]: [entry("b"), entry("a", { modifiedTime: "2026-12-05T09:00:00.000Z" })] })).toBe(before);
    const changed = await Promise.all([
      digest({ [ROOT]: [entry("a", { md5: "other" }), entry("b")] }),
      digest({ [ROOT]: [entry("a", { name: "renamed.md" }), entry("b")] }),
      digest({ [ROOT]: [entry("a"), folder("Sub")], Sub: [entry("b")] }),
      digest({ [ROOT]: [entry("a"), entry("b"), entry("c")] }),
      digest({ [ROOT]: [entry("a"), entry("b", { canDownload: false })] }),
    ]);
    expect(new Set([before, ...changed]).size).toBe(6);
  });

  it("gives an uploaded file the version it has always had, and each Google file one of its own", async () => {
    // A change here would make every connected folder download every file again.
    expect((await one({})).version).toBe(await sha256Hex(JSON.stringify(["md5-a", "text/markdown", "a.md"])));
    expect((await one({ sha256: "sha-a" })).version).toBe(await sha256Hex(JSON.stringify(["sha-a", "text/markdown", "a.md"])));
    const twins = await listed({ [ROOT]: ["a", "b"].map((id) => entry(id, { name: "Leave", mimeType: DOC, md5: null })) });
    expect(new Set(twins.files.map((file) => file.version)).size).toBe(2);
  });

  it("sees an edit of a Google Doc, which has no checksum, by its last edit", async () => {
    const doc = (modifiedTime: string) => one({ mimeType: DOC, md5: null, modifiedTime });
    expect((await doc("2026-12-01T09:00:00.000Z")).version).not.toBe((await doc("2026-12-01T09:00:01.000Z")).version);
  });
});

describe("planDriveSync", () => {
  async function plan(entries: DriveEntry[], documents: Partial<DriveDocument>[] = [], known: DriveListing["issues"] = [], acl = ENGINEERING, more: { read?: PdfTry[]; retry?: boolean } = {}) {
    const listing = await listed({ [ROOT]: entries });
    const at = new Map([...listing.files, ...listing.issues].map((file) => [file.fileId, file]));
    return planDriveSync({
      listing,
      acl,
      documents: documents.map((document) => ({
        documentId: `gd-${document.fileId}`,
        fileId: document.fileId!,
        name: `${document.fileId}.md`,
        version: document.version ?? at.get(document.fileId!)?.version ?? "gone",
        acl: document.acl ?? ENGINEERING,
        pdfReader: document.pdfReader ?? null,
      })),
      known,
      read: more.read ?? [],
      retry: more.retry ?? false,
    });
  }
  const fetched = (result: Awaited<ReturnType<typeof plan>>) => result.fetch.map(({ file }) => file.fileId);
  const removed = (result: Awaited<ReturnType<typeof plan>>) => result.remove.map(({ documentId }) => documentId);

  it("fetches what's new or changed, removes what's gone and skips the rest", async () => {
    const result = await plan([entry("same"), entry("edited"), entry("new")], [{ fileId: "same" }, { fileId: "edited", version: "old" }, { fileId: "gone" }]);
    expect(fetched(result)).toEqual(["edited", "new"]);
    expect(removed(result)).toEqual(["gd-gone"]);
    expect(result.fetch[0]!.previous).toEqual({ documentId: "gd-edited", aclMatches: true, sameVersion: false });
  });

  // What a Google file's version was before its file id joined it: documents synced then still carry it.
  const withoutId = (name: string) => sha256Hex(JSON.stringify(["2026-12-01T09:00:00.000Z", DOC, `${name}.docx`]));
  const doc = (id: string, name = id) => entry(id, { name, mimeType: DOC, md5: null });

  it("keeps a Google file synced under its old version, unless another file had that version too", async () => {
    const entries = [doc("alone"), doc("first", "Twin"), doc("second", "Twin")];
    const documents = [
      { fileId: "alone", version: await withoutId("alone") },
      { fileId: "first", version: await withoutId("Twin") },
      { fileId: "second", version: await withoutId("Twin") },
    ];
    expect(fetched(await plan(entries, documents))).toEqual(["first", "second"]);
  });

  it.each([
    ["renamed", [doc("first", "Renamed"), doc("second", "Twin")], ["first", "second"]],
    ["no longer listed", [doc("second", "Twin")], ["second"]],
  ])("reads a Google file again when the other document that had its old version is %s", async (_case, entries, again) => {
    const documents = [
      { fileId: "first", version: await withoutId("Twin") },
      { fileId: "second", version: await withoutId("Twin") },
    ];
    expect(fetched(await plan(entries, documents))).toEqual(again);
  });

  it("doesn't fetch a Google file that failed under its old version", async () => {
    const known = [{ fileId: "a", name: "a.docx", version: await withoutId("a"), code: "CORRUPT_FILE" as const }];
    expect(fetched(await plan([doc("a")], [], known))).toEqual([]);
  });

  it("fetches every file again when the readers changed", async () => {
    expect(fetched(await plan([entry("a"), entry("b")], [{ fileId: "a" }, { fileId: "b" }], [], HR))).toEqual(["a", "b"]);
  });

  it("doesn't fetch a file that failed before until it changes", async () => {
    const [failed] = (await listed({ [ROOT]: [entry("a")] })).files;
    const known = [{ fileId: "a", name: "a.md", version: failed!.version, code: "CORRUPT_FILE" as const }];
    const same = await plan([entry("a")], [], known);
    expect([fetched(same), same.issues.map((issue) => issue.code)]).toEqual([[], ["CORRUPT_FILE"]]);
    expect(fetched(await plan([entry("a", { md5: "edited" })], [], known))).toEqual(["a"]);
  });

  it("fetches a file once downloads are turned on, but not one whose download Drive refused", async () => {
    const [blocked] = (await listed({ [ROOT]: [entry("a", { canDownload: false })] })).issues;
    expect(fetched(await plan([entry("a")], [], [blocked!]))).toEqual(["a"]);
    // Refused while the listing allowed it: the issue carries the file's own version.
    const [refused] = (await listed({ [ROOT]: [entry("a")] })).files;
    const known = [{ fileId: "a", name: "a.md", version: refused!.version, code: "DOWNLOAD_BLOCKED" as const }];
    expect(fetched(await plan([entry("a")], [], known))).toEqual([]);
  });

  it("keeps the last version that worked of a file it can't read, under the folder's readers", async () => {
    const blocked = entry("a", { canDownload: false });
    const same = await plan([blocked], [{ fileId: "a", version: "old" }]);
    expect([removed(same), same.readers]).toEqual([[], []]);
    const changed = await plan([blocked], [{ fileId: "a", version: "old", acl: HR }]);
    expect([removed(changed), changed.readers]).toEqual([[], [{ documentId: "gd-a", name: "a.md" }]]);
  });

  const pdf = (id: string, more: Partial<DriveEntry> = {}) => entry(id, { name: `${id}.pdf`, mimeType: "application/pdf", ...more });
  const versionOf = async (file: DriveEntry) => (await listed({ [ROOT]: [file] })).files[0]!.version;
  const failedPdf = async (id: string, code: "NO_TEXT" | "PAGE_UNREADABLE" | "TOO_MANY_PAGES" | "IMAGE_TOO_LARGE" = "NO_TEXT") => ({ fileId: id, name: `${id}.pdf`, version: await versionOf(pdf(id)), code });
  const READ = { reader: PDF_READER, failedTries: 0, triedAt: 1 };
  const reread = (result: Awaited<ReturnType<typeof plan>>) => result.reread.map(({ file }) => file.fileId);

  it("reads PDFs an older reader read again, live or failed, and no other file", async () => {
    const known = [await failedPdf("failed"), { fileId: "note", name: "note.md", version: await versionOf(entry("note")), code: "EMPTY_FILE" as const }];
    const result = await plan(
      [pdf("older"), pdf("today"), pdf("failed"), entry("md"), entry("note")],
      [{ fileId: "older" }, { fileId: "today", pdfReader: PDF_READER }, { fileId: "md" }],
      known,
    );
    expect(reread(result)).toEqual(["failed", "older"]);
    expect([fetched(result), result.issues.map(({ fileId }) => fileId)]).toEqual([[], ["note"]]);
  });

  it("doesn't read a PDF again once today's reader tried that version, and keeps saying why one failed", async () => {
    const read = await Promise.all(["same", "failed", "unread"].map(async (fileId) => ({ fileId, version: await versionOf(pdf(fileId)), ...READ })));
    const known = [await failedPdf("failed"), await failedPdf("unread", "IMAGE_TOO_LARGE")];
    const entries = [pdf("same"), pdf("failed"), pdf("unread")];
    // The last one is live from an older reader, and today's can't read it.
    const documents = [{ fileId: "same" }, { fileId: "unread" }];
    const result = await plan(entries, documents, known, ENGINEERING, { read });
    expect([reread(result), fetched(result), removed(result)]).toEqual([[], [], []]);
    expect(result.issues.map(({ fileId }) => fileId)).toEqual(["failed", "unread"]);
    const byHand = await plan(entries, documents, known, ENGINEERING, { read, retry: true });
    expect([reread(byHand), fetched(byHand)]).toEqual([["unread"], ["failed"]]);
  });

  it("reads again what versions 2 to 4 of the reader refused over slices, tiles or too many pictures, once, and none of what they read", async () => {
    const known = [await failedPdf("sliced", "PAGE_UNREADABLE"), await failedPdf("tiled", "NO_TEXT"), await failedPdf("long", "TOO_MANY_PAGES")];
    const entries = ["sliced", "tiled", "long", "live", "same"].map((id) => pdf(id));
    const documents = [{ fileId: "live", pdfReader: 2 }, { fileId: "same" }];
    const triedBy = async (reader: number) =>
      plan(entries, documents, known, ENGINEERING, {
        read: await Promise.all(["sliced", "tiled", "long", "same"].map(async (fileId) => ({ fileId, version: await versionOf(pdf(fileId)), ...READ, reader }))),
      });
    for (const older of [2, 3, 4]) {
      const result = await triedBy(older);
      expect([reread(result), fetched(result), result.issues.map(({ fileId }) => fileId)]).toEqual([["sliced", "tiled"], [], ["long"]]);
    }
    expect(reread(await triedBy(PDF_READER))).toEqual([]);
  });

  it("reads only so many PDFs again per sync, and leaves the rest as they are", async () => {
    const ids = Array.from({ length: MAX_REREADS + 2 }, (_, index) => `p${String(index).padStart(2, "0")}`);
    const last = ids.at(-1)!;
    const result = await plan(ids.map((id) => pdf(id)), ids.slice(0, -1).map((fileId) => ({ fileId })), [await failedPdf(last)]);
    expect(reread(result)).toEqual(ids.slice(0, MAX_REREADS));
    expect([fetched(result), removed(result), result.issues.map(({ fileId }) => fileId)]).toEqual([[], [], [last]]);
  });

  it("starts with the PDFs untried longest, and leaves one alone after so many failed tries of this version", async () => {
    const ids = Array.from({ length: MAX_REREADS + 2 }, (_, index) => `p${String(index).padStart(2, "0")}`);
    const read = await Promise.all(
      ids.slice(0, MAX_REREADS).map(async (fileId, index) => ({ fileId, version: await versionOf(pdf(fileId)), reader: PDF_READER, failedTries: 1, triedAt: 100 - index })),
    );
    const documents = ids.map((fileId) => ({ fileId }));
    const pick = async (tries: typeof read) => reread(await plan(ids.map((id) => pdf(id)), documents, [], ENGINEERING, { read: tries }));
    expect(await pick(read)).toEqual(["p10", "p11", "p09", "p08", "p07", "p06", "p05", "p04", "p03", "p02"]);
    const spent = read.map((tried) => ({ ...tried, failedTries: MAX_REREAD_TRIES }));
    expect(await pick(spent)).toEqual(["p10", "p11"]);
    // An admin's own sync tries them again.
    expect(reread(await plan(ids.map((id) => pdf(id)), documents, [], ENGINEERING, { read: spent, retry: true }))).toHaveLength(MAX_REREADS);
    expect(await pick(spent.map((tried) => ({ ...tried, version: "older" })))).toHaveLength(MAX_REREADS);
  });

  it("takes out only what its owner emptied or deleted, and gives a file nobody could read the folder's readers", async () => {
    const files = [pdf("scan"), entry("blocked", { canDownload: false }), entry("emptied")];
    const known = [await failedPdf("scan"), { fileId: "emptied", name: "emptied.md", version: await versionOf(entry("emptied")), code: "EMPTY_FILE" as const }];
    const read = [{ fileId: "scan", version: known[0]!.version, ...READ }];
    const documents = files.map(({ id }) => ({ fileId: id, version: "old", acl: HR }));
    const result = await plan(files, [...documents, { fileId: "deleted" }], known, ENGINEERING, { read });
    expect(removed(result)).toEqual(["gd-emptied", "gd-deleted"]);
    expect(result.readers.map(({ documentId }) => documentId)).toEqual(["gd-blocked", "gd-scan"]);
    expect(result.issues.map(({ fileId }) => fileId)).toEqual(["blocked", "emptied", "scan"]);
  });

  it("goes on listing a live file that couldn't be read when its readers changed", async () => {
    const known = [await failedPdf("scan"), { fileId: "note", name: "note.md", version: await versionOf(entry("note")), code: "CORRUPT_FILE" as const }];
    const read = [{ fileId: "scan", version: known[0]!.version, ...READ }];
    const result = await plan([pdf("scan"), entry("note")], [{ fileId: "scan", pdfReader: PDF_READER }, { fileId: "note" }], known, ENGINEERING, { read });
    expect(result.issues.map(({ fileId }) => fileId)).toEqual(["note", "scan"]);
    expect([fetched(result), reread(result), result.readers, removed(result)]).toEqual([[], [], [], []]);
  });
});
