import { describe, expect, it } from "vitest";

import { UPLOAD_ERROR_CODES, type UploadErrorCode } from "../contracts/sources";
import type { UploadAcl } from "../ingest/upload-validation";
import { seededRandom, type SeededRandom } from "../../test/seeded-random";
import {
  canDeleteStale,
  isPermanentFileFailure,
  planOpensDraft,
  planSync,
  staleRemovals,
  type CatalogEntry,
  type FileOutcome,
  type ListedFile,
  type SyncLimits,
  type SyncPlan,
} from "./github-tree";

// Synthetic Brightwell repository.
const SOURCE = "src-github-brightwell";
const OTHER_SOURCE = "src-uploads";
const ENGINEERING: UploadAcl = {
  accessScope: "department",
  allowedRoles: [],
  allowedDepartments: ["engineering"],
};
const ENGINEERING_AND_SUPPORT: UploadAcl = {
  accessScope: "department",
  allowedRoles: [],
  allowedDepartments: ["engineering", "support"],
};
const SHA_A = "a".repeat(40);
const SHA_B = "b".repeat(40);
const SHA_C = "c".repeat(64);

function blob(path: string, extra: Record<string, unknown> = {}): Record<string, unknown> {
  return { path, type: "blob", mode: "100644", sha: SHA_A, size: 120, ...extra };
}

function doc(path: string, sha: string, acl: UploadAcl = ENGINEERING, sourceId = SOURCE): CatalogEntry {
  return { documentId: `doc:${sourceId}:${path}`, sourceId, path, sourceSha: sha, acl };
}

function plan(
  tree: unknown[],
  options: { prefix?: string; catalog?: CatalogEntry[]; truncated?: boolean } = {},
) {
  return planSync({
    tree: { truncated: options.truncated ?? false, tree },
    pathPrefix: options.prefix ?? "",
    sourceId: SOURCE,
    snapshotAcl: ENGINEERING,
    catalog: options.catalog ?? [],
  });
}

function listedPaths(result: SyncPlan): string[] {
  if (!result.ok) {
    throw new Error(`expected a listing, got ${result.code}`);
  }
  return result.files.map((file) => file.path);
}

describe("GitHub listing", () => {
  it("keeps regular text blobs under the prefix and skips symlinks, submodules and other files", () => {
    const result = plan(
      [
        blob("docs/runbook.md"),
        blob("docs/notes.TXT", { mode: "100755" }),
        blob("docs/guide.markdown"),
        blob("docs/link.md", { mode: "120000", size: undefined }),
        { path: "docs/vendor", type: "commit", mode: "160000", sha: SHA_B },
        { path: "docs/sub", type: "tree", mode: "040000", sha: SHA_B },
        blob("docs/diagram.png"),
        blob("docs2/other.md"),
        blob("readme.md"),
      ],
      { prefix: "docs" },
    );
    expect(listedPaths(result)).toEqual(["docs/guide.markdown", "docs/notes.TXT", "docs/runbook.md"]);
  });

  it.each([
    ["a truncated tree", { truncated: true, tree: [blob("readme.md")] }, "TREE_TRUNCATED"],
    ["no tree array", { truncated: false }, "LISTING_INVALID"],
    ["a matching blob without a size", { tree: [blob("readme.md", { size: undefined })] }, "LISTING_INVALID"],
    ["a matching blob with a string size", { tree: [blob("readme.md", { size: "120" })] }, "LISTING_INVALID"],
    ["an uppercase SHA", { tree: [blob("readme.md", { sha: "A".repeat(40) })] }, "LISTING_INVALID"],
    ["a 39-character SHA", { tree: [blob("readme.md", { sha: "a".repeat(39) })] }, "LISTING_INVALID"],
    ["a matching blob without a mode", { tree: [blob("readme.md", { mode: undefined })] }, "LISTING_INVALID"],
    ["a `..` segment", { tree: [blob("docs/../secrets.md")] }, "LISTING_INVALID"],
    ["a `.` segment outside the prefix", { tree: [blob("./other/readme.md")] }, "LISTING_INVALID"],
    ["an empty segment", { tree: [blob("docs//readme.md")] }, "LISTING_INVALID"],
    ["a duplicate path", { tree: [blob("readme.md"), blob("readme.md", { sha: SHA_B })] }, "LISTING_INVALID"],
    ["an entry that isn't an object", { tree: [null] }, "LISTING_INVALID"],
  ])("fails the whole listing on %s", (_name, tree, code) => {
    const result = planSync({
      tree,
      pathPrefix: "",
      sourceId: SOURCE,
      snapshotAcl: ENGINEERING,
      catalog: [],
    });
    expect(result).toEqual({ ok: false, code });
  });

  it("accepts 64-character SHAs and a zero size", () => {
    expect(listedPaths(plan([blob("empty.md", { sha: SHA_C, size: 0 })]))).toEqual(["empty.md"]);
  });

  it("refuses an unvalidated prefix instead of filtering with it", () => {
    for (const prefix of ["/docs", "docs/", "docs/../ops", "."]) {
      expect(() => plan([blob("docs/a.md")], { prefix })).toThrow(/path prefix/);
    }
  });
});

describe("GitHub sync budgets", () => {
  const limits: SyncLimits = { maxFiles: 2, maxBytes: 1000, maxFileBytes: 400, maxPathBytes: 12 };
  const run = (tree: unknown[]) =>
    planSync({
      tree: { tree },
      pathPrefix: "",
      sourceId: SOURCE,
      snapshotAcl: ENGINEERING,
      catalog: [],
      limits,
    });

  it("fails over the file or byte cap instead of syncing a subset", () => {
    expect(run([blob("a.md"), blob("b.md"), blob("c.md")])).toEqual({ ok: false, code: "SYNC_TOO_LARGE" });
    expect(run([blob("a.md", { size: 600 }), blob("b.md", { size: 401 })])).toEqual({
      ok: false,
      code: "SYNC_TOO_LARGE",
    });
  });

  it("lists an oversized file or long path but doesn't fetch it", () => {
    const result = run([blob("a.md", { size: 401 }), blob("a-long-name.md")]);
    if (!result.ok) throw new Error(result.code);
    expect(result.tooLarge.map((file) => file.path)).toEqual(["a-long-name.md", "a.md"]);
    expect(result.fetch).toEqual([]);
  });

  it("opens a draft for an oversized file only when its old version has the wrong ACL", () => {
    const withCatalog = (catalog: CatalogEntry[]) =>
      planSync({
        tree: { tree: [blob("docs/big.md", { size: 401, sha: SHA_B })] },
        pathPrefix: "",
        sourceId: SOURCE,
        snapshotAcl: ENGINEERING,
        catalog,
        limits,
      });
    const cases = [
      withCatalog([]),
      withCatalog([doc("docs/big.md", SHA_A)]),
      withCatalog([doc("docs/big.md", SHA_A, ENGINEERING_AND_SUPPORT)]),
    ];
    for (const result of cases) {
      expect(result.ok && result.tooLarge.map((file) => file.path)).toEqual(["docs/big.md"]);
    }
    expect(cases.map(planOpensDraft)).toEqual([false, false, true]);
    expect(planOpensDraft(run([blob("a.md")]))).toBe(true);
    expect(planOpensDraft(run([blob("a.md"), blob("b.md"), blob("c.md")]))).toBe(false);
  });
});

describe("GitHub diff against the active catalog", () => {
  it("splits files into add, change, unchanged and remove", () => {
    const result = plan(
      [
        blob("docs/new.md"),
        blob("docs/edited.md", { sha: SHA_B }),
        blob("docs/same.md"),
        blob("docs/reacl.md"),
      ],
      {
        prefix: "docs",
        catalog: [
          doc("docs/edited.md", SHA_A),
          doc("docs/same.md", SHA_A),
          doc("docs/reacl.md", SHA_A, ENGINEERING_AND_SUPPORT),
          doc("docs/gone.md", SHA_A),
          doc("old-folder/readme.md", SHA_A),
          doc("docs/upload.md", SHA_A, ENGINEERING, OTHER_SOURCE),
        ],
      },
    );
    if (!result.ok) throw new Error(result.code);
    expect(result.add.map((file) => file.path)).toEqual(["docs/new.md"]);
    expect(result.change.map((changed) => [changed.file.path, changed.previousAclMatches])).toEqual([
      ["docs/edited.md", true],
      ["docs/reacl.md", false],
    ]);
    expect(result.unchanged.map((file) => file.path)).toEqual(["docs/same.md"]);
    expect(result.remove.map((entry) => entry.path)).toEqual(["docs/gone.md", "old-folder/readme.md"]);
  });

  it("treats a reordered ACL as the same ACL", () => {
    const reordered = { ...ENGINEERING_AND_SUPPORT, allowedDepartments: ["support", "engineering"] };
    const result = planSync({
      tree: { tree: [blob("a.md")] },
      pathPrefix: "",
      sourceId: SOURCE,
      snapshotAcl: reordered,
      catalog: [doc("a.md", SHA_A, ENGINEERING_AND_SUPPORT)],
    });
    expect(result.ok && result.unchanged.length).toBe(1);
  });

  it("removes everything under the prefix only when the tree really has no matching file", () => {
    const catalog = [doc("docs/a.md", SHA_A)];
    const empty = plan([], { prefix: "docs", catalog });
    expect(empty.ok && empty.remove.map((entry) => entry.path)).toEqual(["docs/a.md"]);
    expect(canDeleteStale(empty, [])).toBe(true);
    for (const failed of [
      plan([], { catalog, truncated: true }),
      plan([blob("docs/a.md", { size: undefined })], { catalog }),
    ]) {
      expect(canDeleteStale(failed, [])).toBe(false);
      expect(() => staleRemovals(failed, [])).toThrow();
    }
  });
});

describe("stale removal and permanent failures", () => {
  const catalog = [
    doc("same-acl.md", SHA_A),
    doc("old-acl.md", SHA_A, ENGINEERING_AND_SUPPORT),
    doc("gone.md", SHA_A),
  ];
  const result = plan([blob("same-acl.md", { sha: SHA_B }), blob("old-acl.md", { sha: SHA_B })], { catalog });

  it("keeps a permanently failed file's previous version only when its ACL matches the snapshot", () => {
    const outcomes: FileOutcome[] = [
      { path: "same-acl.md", status: "failed", code: "TEXT_TOO_LARGE" },
      { path: "old-acl.md", status: "failed", code: "FILE_TOO_LARGE" },
    ];
    expect(staleRemovals(result, outcomes).map((entry) => entry.path)).toEqual(["gone.md", "old-acl.md"]);
  });

  it.each(["EMPTY_FILE", "NO_TEXT"] as const)("removes the old version of a file emptied on GitHub (%s)", (code) => {
    const outcomes: FileOutcome[] = [
      { path: "same-acl.md", status: "failed", code },
      { path: "old-acl.md", status: "ready" },
    ];
    expect(canDeleteStale(result, outcomes)).toBe(true);
    expect(staleRemovals(result, outcomes).map((entry) => entry.path)).toEqual(["gone.md", "same-acl.md"]);
  });

  it("removes nothing while a file is unfinished or failed transiently", () => {
    const unfinished: FileOutcome[] = [{ path: "same-acl.md", status: "ready" }];
    const transient: FileOutcome[] = [
      ...unfinished,
      { path: "old-acl.md", status: "failed", code: "INDEX_UNAVAILABLE" },
    ];
    for (const outcomes of [unfinished, transient]) {
      expect(canDeleteStale(result, outcomes)).toBe(false);
      expect(() => staleRemovals(result, outcomes)).toThrow();
    }
  });

  it("classifies every upload error code as permanent or transient", () => {
    const transient = UPLOAD_ERROR_CODES.filter((code) => !isPermanentFileFailure(code));
    expect(transient).toEqual(["TIMED_OUT", "INDEX_UNAVAILABLE", "MODELS_UNAVAILABLE", "DRAFT_CLOSED", "NOT_RECEIVED", "READ_FAILED", "INTERNAL"]);
  });
});

// Property tests: random trees and catalogs, replayable by seed.

const RUNS = 3000;
const SMALL_LIMITS: SyncLimits = { maxFiles: 4, maxBytes: 2000, maxFileBytes: 900, maxPathBytes: 24 };
const SEGMENTS = ["docs", "ops", "Docs", "ünï", "docs2"];
const BAD_SEGMENTS = [".", "..", ""];
const NAMES = ["readme.md", "guide.MARKDOWN", "notes.txt", "logo.png", "a.md", "x.txt"];
const MODES = ["100644", "100755", "120000", "160000", "040000"];
const SHAS = [SHA_A, SHA_B, SHA_C];
const PREFIXES = ["", "docs", "docs/ops"];
const ACLS = [ENGINEERING, ENGINEERING_AND_SUPPORT];

function randomPath(random: SeededRandom, allowBad: boolean): string {
  const segments = Array.from({ length: random.int(0, 2) }, () =>
    allowBad && random.chance(0.02) ? random.pick(BAD_SEGMENTS) : random.pick(SEGMENTS),
  );
  return [...segments, random.pick(NAMES)].join("/");
}

function randomEntry(random: SeededRandom): Record<string, unknown> {
  const entry: Record<string, unknown> = {
    path: randomPath(random, true),
    type: random.pick(["blob", "blob", "blob", "blob", "tree", "commit"]),
    mode: random.pick(MODES),
    sha: random.pick(SHAS),
    size: random.int(0, 1000),
  };
  if (random.chance(0.03)) delete entry.size;
  if (random.chance(0.02)) entry.sha = "Z".repeat(40);
  if (random.chance(0.01)) delete entry.mode;
  return entry;
}

function randomCase(seed: number) {
  const random = seededRandom(seed);
  const tree = Array.from({ length: random.int(0, 12) }, () => randomEntry(random));
  const catalog = new Map<string, CatalogEntry>();
  for (let i = random.int(0, 6); i > 0; i -= 1) {
    const sourceId = random.chance(0.8) ? SOURCE : OTHER_SOURCE;
    const path = randomPath(random, false);
    catalog.set(`${sourceId}:${path}`, doc(path, random.pick(SHAS), random.pick(ACLS), sourceId));
  }
  const input = {
    tree: { truncated: random.chance(0.03), tree },
    pathPrefix: random.pick(PREFIXES),
    sourceId: SOURCE,
    snapshotAcl: random.pick(ACLS),
    catalog: [...catalog.values()],
    limits: SMALL_LIMITS,
  };
  return { random, input, result: planSync(input) };
}

const hasBadSegment = (path: string) => path.split("/").some((segment) => BAD_SEGMENTS.includes(segment));
const isTextName = (path: string) => /\.(md|markdown|txt)$/i.test(path);
const inPrefix = (path: string, prefix: string) => prefix === "" || path.startsWith(`${prefix}/`);

describe("GitHub sync properties", () => {
  it("never lists a dot segment, a non-regular mode or a file outside the prefix, and never drops one", () => {
    const seen = new Set<string>();
    for (let seed = 1; seed <= RUNS; seed += 1) {
      const { input, result } = randomCase(seed);
      seen.add(result.ok ? "ok" : result.code);
      const entries = input.tree.tree as Record<string, unknown>[];
      if (!input.tree.truncated && entries.some((entry) => hasBadSegment(String(entry.path)))) {
        expect(result, `seed ${seed}`).toEqual({ ok: false, code: "LISTING_INVALID" });
      }
      const matching = entries.filter(
        (entry) =>
          entry.type === "blob" &&
          inPrefix(String(entry.path), input.pathPrefix) &&
          isTextName(String(entry.path)) &&
          (entry.mode === "100644" || entry.mode === "100755"),
      );
      if (!input.tree.truncated && matching.some((entry) => typeof entry.size !== "number")) {
        expect(result, `seed ${seed}`).toEqual({ ok: false, code: "LISTING_INVALID" });
      }
      if (!result.ok) continue;
      expect(
        result.files.map((file) => file.path),
        `seed ${seed}`,
      ).toEqual(matching.map((entry) => String(entry.path)).sort());
      for (const file of result.files) {
        expect(hasBadSegment(file.path)).toBe(false);
        expect(file.sha).toMatch(/^(?:[0-9a-f]{40}|[0-9a-f]{64})$/);
      }
    }
    expect([...seen].sort()).toEqual(["LISTING_INVALID", "SYNC_TOO_LARGE", "TREE_TRUNCATED", "ok"]);
  });

  it("never exceeds a budget, and only fails a cap the listing really exceeds", () => {
    for (let seed = 1; seed <= RUNS; seed += 1) {
      const { input, result } = randomCase(seed);
      if (!result.ok) {
        if (result.code === "SYNC_TOO_LARGE") {
          const unbounded = planSync({ ...input, limits: { ...SMALL_LIMITS, maxFiles: 1e6, maxBytes: 1e9 } });
          if (!unbounded.ok) throw new Error(`seed ${seed}: ${unbounded.code}`);
          const bytes = unbounded.files.reduce((total, file) => total + file.size, 0);
          expect(unbounded.files.length > SMALL_LIMITS.maxFiles || bytes > SMALL_LIMITS.maxBytes).toBe(true);
        }
        continue;
      }
      expect(result.files.length).toBeLessThanOrEqual(SMALL_LIMITS.maxFiles);
      expect(result.files.reduce((total, file) => total + file.size, 0)).toBeLessThanOrEqual(
        SMALL_LIMITS.maxBytes,
      );
      for (const file of result.fetch) {
        expect(file.size).toBeLessThanOrEqual(SMALL_LIMITS.maxFileBytes);
        expect(new TextEncoder().encode(file.path).byteLength).toBeLessThanOrEqual(SMALL_LIMITS.maxPathBytes);
      }
      const ingest = [...result.add, ...result.change.map((changed) => changed.file)];
      expect([...result.fetch, ...result.tooLarge].map((file) => file.path).sort()).toEqual(
        ingest.map((file) => file.path).sort(),
      );
    }
  });

  it("partitions the union of the listing and this source's catalog exactly", () => {
    for (let seed = 1; seed <= RUNS; seed += 1) {
      const { input, result } = randomCase(seed);
      if (!result.ok) continue;
      const ours = new Map(
        input.catalog.filter((entry) => entry.sourceId === SOURCE).map((entry) => [entry.path, entry]),
      );
      const parts: Array<[string, string[]]> = [
        ["add", result.add.map((file) => file.path)],
        ["change", result.change.map((changed) => changed.file.path)],
        ["unchanged", result.unchanged.map((file) => file.path)],
        ["remove", result.remove.map((entry) => entry.path)],
      ];
      const all = parts.flatMap(([, paths]) => paths);
      expect(new Set(all).size, `seed ${seed}: parts overlap`).toBe(all.length);
      const union = new Set([...result.files.map((file) => file.path), ...ours.keys()]);
      expect([...all].sort(), `seed ${seed}`).toEqual([...union].sort());
      const listed = new Map<string, ListedFile>(result.files.map((file) => [file.path, file]));
      for (const file of result.add) expect(ours.has(file.path)).toBe(false);
      for (const entry of result.remove) {
        expect(listed.has(entry.path)).toBe(false);
        expect(entry.sourceId).toBe(SOURCE);
      }
      for (const file of result.unchanged) {
        expect(ours.get(file.path)?.sourceSha).toBe(file.sha);
        expect(ours.get(file.path)?.acl).toEqual(input.snapshotAcl);
      }
    }
  });

  it("never removes a document when the listing failed or a file is unsettled, and only this source's", () => {
    const codes: UploadErrorCode[] = [...UPLOAD_ERROR_CODES];
    let removals = 0;
    for (let seed = 1; seed <= RUNS; seed += 1) {
      const { random, input, result } = randomCase(seed);
      const ingest = result.ok ? [...result.add, ...result.change.map((changed) => changed.file)] : [];
      const outcomes: FileOutcome[] = [];
      for (const file of ingest) {
        if (random.chance(0.1)) continue;
        outcomes.push(
          random.chance(0.6)
            ? { path: file.path, status: "ready" }
            : { path: file.path, status: "failed", code: random.pick(codes) },
        );
      }
      const unsettled =
        outcomes.length < ingest.length ||
        outcomes.some((outcome) => outcome.status === "failed" && !isPermanentFileFailure(outcome.code));
      if (!result.ok || unsettled) {
        expect(canDeleteStale(result, outcomes), `seed ${seed}`).toBe(false);
        expect(() => staleRemovals(result, outcomes)).toThrow();
        continue;
      }
      expect(canDeleteStale(result, outcomes), `seed ${seed}`).toBe(true);
      const removed = staleRemovals(result, outcomes);
      removals += removed.length;
      const kept = new Set([
        ...result.unchanged.map((file) => file.path),
        ...outcomes.filter((outcome) => outcome.status === "ready").map((outcome) => outcome.path),
        ...result.change
          .filter((changed) => {
            const outcome = outcomes.find((candidate) => candidate.path === changed.file.path);
            const emptied = outcome?.status === "failed" && ["EMPTY_FILE", "NO_TEXT"].includes(outcome.code);
            return changed.previousAclMatches && !emptied;
          })
          .map((changed) => changed.file.path),
      ]);
      for (const entry of removed) {
        expect(input.catalog).toContain(entry);
        expect(entry.sourceId).toBe(SOURCE);
        expect(kept.has(entry.path), `seed ${seed}: removed ${entry.path}`).toBe(false);
      }
      for (const entry of result.remove) expect(removed).toContain(entry);
    }
    expect(removals).toBeGreaterThan(0);
  });
});
