import type { UploadErrorCode } from "../contracts/sources";
import type { UploadAcl } from "../ingest/upload-validation";

/** Why a listing can't be synced. The sync fails with this code and nothing is fetched or removed. */
export type ListingFailureCode = "TREE_TRUNCATED" | "LISTING_INVALID" | "SYNC_TOO_LARGE";

export type GitHubTreePayload = {
  truncated?: unknown;
  tree?: unknown;
};

export type SyncLimits = {
  /** Matching files per sync. */
  maxFiles: number;
  /** Matching bytes per sync, from the tree's `size` fields. */
  maxBytes: number;
  /** A larger file is listed but not fetched (`FILE_TOO_LARGE`). */
  maxFileBytes: number;
  /** A longer path (UTF-8 bytes) is listed but not fetched (`FILE_TOO_LARGE`). */
  maxPathBytes: number;
};

export const SYNC_LIMITS: SyncLimits = {
  maxFiles: 500,
  maxBytes: 25 * 1024 * 1024,
  maxFileBytes: 1024 * 1024,
  maxPathBytes: 512,
};

/** Regular files only. Git lists a symlink as a blob with mode `120000`. */
const REGULAR_FILE_MODES = new Set(["100644", "100755"]);
const TEXT_EXTENSIONS = [".md", ".markdown", ".txt"];
const BLOB_SHA = /^(?:[0-9a-f]{40}|[0-9a-f]{64})$/;

export type ListedFile = {
  path: string;
  sha: string;
  size: number;
};

/** One document of the active generation's catalog. */
export type CatalogEntry = {
  documentId: string;
  sourceId: string;
  /** The repository path, without the `owner/repo/` prefix. */
  path: string;
  /** `metadata.source_sha`: the blob SHA the document was built from. */
  sourceSha: string;
  acl: UploadAcl;
};

export type ChangedFile = {
  file: ListedFile;
  previous: CatalogEntry;
  /** The previous version may stay in the draft if this file fails permanently. */
  previousAclMatches: boolean;
};

export type SyncPlan =
  | { ok: false; code: ListingFailureCode }
  | {
      ok: true;
      /** Every matching file under the prefix, sorted by path. */
      files: ListedFile[];
      add: ListedFile[];
      change: ChangedFile[];
      unchanged: ListedFile[];
      /** This source's documents whose path isn't listed. */
      remove: CatalogEntry[];
      /** Added or changed files within the per-file budget. */
      fetch: ListedFile[];
      /** Added or changed files over the per-file budget: a failed `FILE_TOO_LARGE` row each. */
      tooLarge: ListedFile[];
    };

/**
 * Content-determined failures: the same blob fails the same way on every sync, so the
 * file can't be fixed by a retry and stale removal may go ahead. Every other code is
 * transient and fails the sync. The `Record` makes a new upload code pick a side.
 */
const FILE_FAILURE_KIND: Record<UploadErrorCode, "permanent" | "transient"> = {
  UNSUPPORTED_FORMAT: "permanent",
  FILE_TOO_LARGE: "permanent",
  EMPTY_FILE: "permanent",
  NO_TEXT: "permanent",
  TOO_MANY_PAGES: "permanent",
  IMAGE_TOO_LARGE: "permanent",
  PAGE_TOO_HEAVY: "permanent",
  PAGE_UNREADABLE: "permanent",
  TEXT_TOO_LARGE: "permanent",
  ARCHIVE_TOO_LARGE: "permanent",
  CORRUPT_FILE: "permanent",
  TIMED_OUT: "transient",
  INDEX_UNAVAILABLE: "transient",
  MODELS_UNAVAILABLE: "transient",
  DRAFT_CLOSED: "transient",
  NOT_RECEIVED: "transient",
  READ_FAILED: "transient",
  INTERNAL: "transient",
};

export function isPermanentFileFailure(code: UploadErrorCode): boolean {
  return FILE_FAILURE_KIND[code] === "permanent";
}

/** An emptied file says "no content", like a deletion: its old version goes instead of staying. */
const RETRACTED: ReadonlySet<string> = new Set<UploadErrorCode>(["EMPTY_FILE", "NO_TEXT"]);

export function isRetracted(code: string): boolean {
  return RETRACTED.has(code);
}

/** A terminal per-file result. A file with no outcome hasn't finished. */
export type FileOutcome =
  { path: string; status: "ready" } | { path: string; status: "failed"; code: UploadErrorCode };

class ListingFailure extends Error {
  constructor(readonly code: ListingFailureCode) {
    super(code);
    this.name = "ListingFailure";
  }
}

function hasDotOrEmptySegment(path: string): boolean {
  return path.split("/").some((segment) => segment === "" || segment === "." || segment === "..");
}

/** `""` is the repository root; otherwise `seg(/seg)*` with no empty, `.` or `..` segment. */
function assertValidPrefix(prefix: string): void {
  if (prefix !== "" && hasDotOrEmptySegment(prefix)) {
    throw new Error("path prefix must be validated before planning a sync");
  }
}

function underPrefix(path: string, prefix: string): boolean {
  return prefix === "" || path.startsWith(`${prefix}/`);
}

function isTextPath(path: string): boolean {
  const lower = path.toLowerCase();
  return TEXT_EXTENSIONS.some((extension) => lower.endsWith(extension));
}

function listMatchingFiles(payload: GitHubTreePayload, prefix: string): ListedFile[] {
  if (payload.truncated === true) {
    throw new ListingFailure("TREE_TRUNCATED");
  }
  if (!Array.isArray(payload.tree)) {
    throw new ListingFailure("LISTING_INVALID");
  }
  const files = new Map<string, ListedFile>();
  for (const item of payload.tree) {
    const entry = (item && typeof item === "object" ? item : {}) as Record<string, unknown>;
    const { path, type, mode, sha, size } = entry;
    if (typeof path !== "string" || typeof type !== "string" || hasDotOrEmptySegment(path)) {
      throw new ListingFailure("LISTING_INVALID");
    }
    if (type !== "blob" || !underPrefix(path, prefix) || !isTextPath(path)) {
      continue;
    }
    if (typeof mode !== "string") {
      throw new ListingFailure("LISTING_INVALID");
    }
    if (!REGULAR_FILE_MODES.has(mode)) {
      continue;
    }
    // A matching file we can't pin or size fails the listing: skipping it would make
    // its document look stale, and counting it as 0 would dodge the byte budget.
    if (typeof sha !== "string" || !BLOB_SHA.test(sha)) {
      throw new ListingFailure("LISTING_INVALID");
    }
    if (typeof size !== "number" || !Number.isSafeInteger(size) || size < 0) {
      throw new ListingFailure("LISTING_INVALID");
    }
    if (files.has(path)) {
      throw new ListingFailure("LISTING_INVALID");
    }
    files.set(path, { path, sha, size });
  }
  return [...files.values()].sort(comparePaths);
}

function checkSyncBudget(files: ListedFile[], limits: SyncLimits): void {
  const bytes = files.reduce((total, file) => total + file.size, 0);
  if (files.length > limits.maxFiles || bytes > limits.maxBytes) {
    throw new ListingFailure("SYNC_TOO_LARGE");
  }
}

function withinFileBudget(file: ListedFile, limits: SyncLimits): boolean {
  return (
    file.size <= limits.maxFileBytes && new TextEncoder().encode(file.path).byteLength <= limits.maxPathBytes
  );
}

function comparePaths(a: { path: string }, b: { path: string }): number {
  return a.path < b.path ? -1 : a.path > b.path ? 1 : 0;
}

function sortedNames(names: string[]): string {
  return JSON.stringify([...new Set(names)].sort());
}

export function sameAcl(a: UploadAcl, b: UploadAcl): boolean {
  return (
    a.accessScope === b.accessScope &&
    sortedNames(a.allowedRoles) === sortedNames(b.allowedRoles) &&
    sortedNames(a.allowedDepartments) === sortedNames(b.allowedDepartments)
  );
}

/**
 * Lists the tree's regular text files under the prefix, applies the sync budgets and
 * diffs the listing against this source's documents in the active catalog. A file is
 * unchanged only when its blob SHA and the snapshot ACL both match the catalog. A
 * listing that is truncated, malformed or over a budget is a failure, never a subset.
 */
export function planSync(input: {
  tree: GitHubTreePayload;
  pathPrefix: string;
  sourceId: string;
  snapshotAcl: UploadAcl;
  catalog: readonly CatalogEntry[];
  limits?: SyncLimits;
}): SyncPlan {
  const limits = input.limits ?? SYNC_LIMITS;
  assertValidPrefix(input.pathPrefix);
  let files: ListedFile[];
  try {
    files = listMatchingFiles(input.tree, input.pathPrefix);
    checkSyncBudget(files, limits);
  } catch (error) {
    if (error instanceof ListingFailure) {
      return { ok: false, code: error.code };
    }
    throw error;
  }

  const previous = new Map<string, CatalogEntry>();
  for (const entry of input.catalog) {
    if (entry.sourceId !== input.sourceId) {
      continue;
    }
    if (previous.has(entry.path)) {
      throw new Error("catalog holds two documents for one source path");
    }
    previous.set(entry.path, entry);
  }

  const add: ListedFile[] = [];
  const change: ChangedFile[] = [];
  const unchanged: ListedFile[] = [];
  for (const file of files) {
    const entry = previous.get(file.path);
    if (!entry) {
      add.push(file);
      continue;
    }
    const previousAclMatches = sameAcl(entry.acl, input.snapshotAcl);
    if (entry.sourceSha === file.sha && previousAclMatches) {
      unchanged.push(file);
    } else {
      change.push({ file, previous: entry, previousAclMatches });
    }
  }
  const listed = new Set(files.map((file) => file.path));
  const remove = [...previous.values()].filter((entry) => !listed.has(entry.path)).sort(comparePaths);

  const toIngest = [...add, ...change.map((changed) => changed.file)];
  return {
    ok: true,
    files,
    add,
    change,
    unchanged,
    remove,
    fetch: toIngest.filter((file) => withinFileBudget(file, limits)),
    tooLarge: toIngest.filter((file) => !withinFileBudget(file, limits)),
  };
}

function outcomesByPath(outcomes: readonly FileOutcome[]): Map<string, FileOutcome> {
  const byPath = new Map<string, FileOutcome>();
  for (const outcome of outcomes) {
    if (byPath.has(outcome.path)) {
      throw new Error("two outcomes for one path");
    }
    byPath.set(outcome.path, outcome);
  }
  return byPath;
}

function settled(outcome: FileOutcome | undefined): boolean {
  if (!outcome) {
    return false;
  }
  return outcome.status === "ready" || isPermanentFileFailure(outcome.code);
}

/**
 * Stale removal may run only after a complete listing and when every added or changed
 * file ended `ready` or failed permanently. A missing outcome means it hasn't finished.
 */
export function canDeleteStale(plan: SyncPlan, outcomes: readonly FileOutcome[]): boolean {
  if (!plan.ok) {
    return false;
  }
  const byPath = outcomesByPath(outcomes);
  return [...plan.add, ...plan.change.map((changed) => changed.file)].every((file) =>
    settled(byPath.get(file.path)),
  );
}

/**
 * Whether the plan needs a draft at all. A too-large file gets no document either way, so
 * on its own it opens a draft only when it's a changed file whose old version has the
 * wrong ACL and must go. Otherwise one oversize file would open an empty draft on every
 * sync, fail `NOTHING_ADDED` and hold `DRAFT_BUSY` until an admin discards it.
 */
export function planOpensDraft(plan: SyncPlan): boolean {
  if (!plan.ok) {
    return false;
  }
  if (plan.fetch.length > 0 || plan.remove.length > 0) {
    return true;
  }
  const tooLarge = new Set(plan.tooLarge.map((file) => file.path));
  return plan.change.some((changed) => tooLarge.has(changed.file.path) && !changed.previousAclMatches);
}

/**
 * The documents to remove from the draft: stale paths, plus the previous version of a
 * changed file that failed permanently when that version's ACL isn't the snapshot's (so
 * an old-ACL copy can't survive a reader change) or when the file was emptied (so a
 * retracted file stops serving its old text). Throws when `canDeleteStale` doesn't hold:
 * the sync should have failed instead of reaching removal.
 */
export function staleRemovals(plan: SyncPlan, outcomes: readonly FileOutcome[]): CatalogEntry[] {
  if (!plan.ok || !canDeleteStale(plan, outcomes)) {
    throw new Error("stale removal needs a complete listing and settled files");
  }
  const byPath = outcomesByPath(outcomes);
  const failedDropsOld = plan.change
    .filter((changed) => {
      const outcome = byPath.get(changed.file.path);
      return outcome?.status === "failed" && (!changed.previousAclMatches || isRetracted(outcome.code));
    })
    .map((changed) => changed.previous);
  return [...plan.remove, ...failedDropsOld];
}
