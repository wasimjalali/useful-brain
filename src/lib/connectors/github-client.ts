/**
 * The read-only GitHub client (plan §2). It sends only `GET` to five path
 * shapes on the public API host, never follows a redirect and checks the
 * parsed URL it's about to send, not the template, so a value URL parsing
 * collapses can't reach a sixth shape. Every failure is a `GithubClientError`
 * with a fixed code, message and the status: never a body or a header.
 */

import {
  classifyGithubResponse,
  RATE_LIMIT_BODY_BYTES,
  readRateLimitState,
  type GithubResource,
  type RateLimitState,
} from "./github-rate-limit";
import type { GitHubTreePayload } from "./github-tree";

export const GITHUB_API_ORIGIN = "https://api.github.com";
const REQUEST_DEADLINE_MS = 10_000;
/** The master plan's raw external response budget. */
const MAX_JSON_BYTES = 1024 * 1024;
/** GitHub caps a recursive tree at 7 MB; anything past this is refused, never buffered. */
export const MAX_TREE_BYTES = 8 * 1024 * 1024;
/** One blob, read through a bounded stream: a longer body is `FILE_TOO_LARGE`. */
export const MAX_BLOB_BYTES = 1024 * 1024;
/** One page of 100 repositories is about 600 KB: GitHub sends each one's owner and links in full. */
const MAX_REPOSITORIES_BYTES = 4 * 1024 * 1024;
const REPOSITORIES_PER_PAGE = 100;
/** Settings lists at most this many pages. A repository past them is typed or pasted instead. */
export const MAX_REPOSITORY_PAGES = 3;
const JSON_ACCEPT = "application/vnd.github+json";
const RAW_ACCEPT = "application/vnd.github.raw+json";

const OWNER = /^[A-Za-z0-9](?:[A-Za-z0-9-]{0,38})$/;
const REPO = /^[A-Za-z0-9._-]{1,100}$/;
const BRANCH = /^[A-Za-z0-9._/-]{1,255}$/;
const PREFIX = /^[\w. /-]{1,512}$/;
const TOKEN = /^github_pat_[A-Za-z0-9_]{20,244}$/;
const SHA = /^(?:[0-9a-f]{40}|[0-9a-f]{64})$/;

export type GithubInputField = "repository" | "branch" | "pathPrefix" | "token";

export class GithubInputError extends Error {
  constructor(readonly field: GithubInputField) {
    super(`invalid ${field}`);
    this.name = "GithubInputError";
  }
}

function hasDotOrEmptySegment(value: string): boolean {
  return value.split("/").some((segment) => segment === "" || segment === "." || segment === "..");
}

/** `owner/repo`, each part on GitHub's own character rules, never a dot segment. */
export function parseRepository(value: string): { owner: string; repo: string } {
  const parts = value.trim().split("/");
  if (parts.length !== 2 || !OWNER.test(parts[0]) || !REPO.test(parts[1]) || hasDotOrEmptySegment(parts[1])) {
    throw new GithubInputError("repository");
  }
  return { owner: parts[0], repo: parts[1] };
}

/** `""` passes only where the caller allows the default branch. */
export function parseBranch(value: string, allowBlank: boolean): string {
  const branch = value.trim();
  if (branch === "" && allowBlank) {
    return "";
  }
  if (!BRANCH.test(branch) || hasDotOrEmptySegment(branch) || branch.includes("..") || branch.startsWith("-")) {
    throw new GithubInputError("branch");
  }
  return branch;
}

/** Stored as `seg(/seg)*` with no leading or trailing slash; `""` is the repository root. */
export function parsePathPrefix(value: string): string {
  const prefix = value.trim().replace(/^\/+|\/+$/g, "");
  if (prefix === "") {
    return "";
  }
  if (!PREFIX.test(prefix) || hasDotOrEmptySegment(prefix)) {
    throw new GithubInputError("pathPrefix");
  }
  return prefix;
}

/** Fine-grained tokens only: a classic `ghp_` token can't be limited to one repository. */
export function parseToken(value: unknown): string {
  if (typeof value !== "string" || !TOKEN.test(value)) {
    throw new GithubInputError("token");
  }
  return value;
}

export function isGitSha(value: unknown): value is string {
  return typeof value === "string" && SHA.test(value);
}

export type GithubRequest =
  | { resource: "repositories"; page: number }
  | { resource: "repository"; owner: string; repo: string }
  | { resource: "branch"; owner: string; repo: string; branch: string }
  | { resource: "tree"; owner: string; repo: string; sha: string }
  | { resource: "blob"; owner: string; repo: string; sha: string };

const SEGMENT = "[A-Za-z0-9._%-]+";
const SHA_SEGMENT = "(?:[0-9a-f]{40}|[0-9a-f]{64})";
const repositoriesSearch = (page: number) => `?sort=pushed&per_page=${REPOSITORIES_PER_PAGE}&page=${page}`;
const ALLOWED_SHAPES: ReadonlyArray<{ path: RegExp; search: string }> = [
  ...Array.from({ length: MAX_REPOSITORY_PAGES }, (_, index) => ({ path: /^\/user\/repos$/, search: repositoriesSearch(index + 1) })),
  { path: new RegExp(`^/repos/${SEGMENT}/${SEGMENT}$`), search: "" },
  { path: new RegExp(`^/repos/${SEGMENT}/${SEGMENT}/branches/${SEGMENT}$`), search: "" },
  { path: new RegExp(`^/repos/${SEGMENT}/${SEGMENT}/git/trees/${SHA_SEGMENT}$`), search: "?recursive=1" },
  { path: new RegExp(`^/repos/${SEGMENT}/${SEGMENT}/git/blobs/${SHA_SEGMENT}$`), search: "" },
];

/** The allowlist, on a parsed URL: the API origin, one of the five shapes and nothing else. */
export function isAllowedGithubUrl(method: string, url: URL): boolean {
  return (
    method === "GET" &&
    url.origin === GITHUB_API_ORIGIN &&
    url.username === "" &&
    url.password === "" &&
    url.hash === "" &&
    ALLOWED_SHAPES.some((shape) => shape.path.test(url.pathname) && url.search === shape.search)
  );
}

/**
 * Validates every value, encodes it as one path segment and refuses the URL
 * unless parsing left the path exactly as built and it passes the allowlist.
 */
export function githubRequestUrl(request: GithubRequest): URL {
  let path: string;
  let search = "";
  if (request.resource === "repositories") {
    path = "/user/repos";
    search = repositoriesSearch(request.page);
  } else {
    const base = `/repos/${encodeURIComponent(request.owner)}/${encodeURIComponent(request.repo)}`;
    parseRepository(`${request.owner}/${request.repo}`);
    path = base;
    if (request.resource === "branch") {
      path = `${base}/branches/${encodeURIComponent(parseBranch(request.branch, false))}`;
    } else if (request.resource === "tree" || request.resource === "blob") {
      if (!isGitSha(request.sha)) {
        throw new GithubClientError("RESPONSE_INVALID", null);
      }
      path = `${base}/git/${request.resource}s/${request.sha}`;
      search = request.resource === "tree" ? "?recursive=1" : "";
    }
  }
  const url = new URL(`${GITHUB_API_ORIGIN}${path}${search}`);
  if (url.pathname !== path || !isAllowedGithubUrl("GET", url)) {
    throw new GithubClientError("REQUEST_REFUSED", null);
  }
  return url;
}

export type GithubClientErrorCode =
  | "REQUEST_REFUSED"
  | "REDIRECT_REFUSED"
  | "TOKEN_REJECTED"
  | "BRANCH_NOT_FOUND"
  | "RATE_LIMITED"
  | "UNEXPECTED_STATUS"
  | "RESPONSE_INVALID"
  | "TIMEOUT"
  | "UNAVAILABLE";

const ERROR_MESSAGES: Record<GithubClientErrorCode, string> = {
  REQUEST_REFUSED: "The GitHub request isn't allowed.",
  REDIRECT_REFUSED: "GitHub answered with a redirect.",
  TOKEN_REJECTED: "GitHub rejected the token.",
  BRANCH_NOT_FOUND: "GitHub has no such branch.",
  RATE_LIMITED: "GitHub is rate limiting the token.",
  UNEXPECTED_STATUS: "GitHub answered with an unexpected status.",
  RESPONSE_INVALID: "GitHub's answer wasn't valid.",
  TIMEOUT: "GitHub didn't answer in time.",
  UNAVAILABLE: "GitHub couldn't be reached.",
};

export class GithubClientError extends Error {
  constructor(
    readonly code: GithubClientErrorCode,
    readonly status: number | null,
    readonly retryAtMs: number | null = null,
    /** The clock reading `retryAtMs` was measured from, so a wait isn't shortened by later drift. */
    readonly atMs: number | null = null,
  ) {
    super(ERROR_MESSAGES[code]);
    this.name = "GithubClientError";
  }
}

/** Reads at most `maxBytes`; `null` when the body is longer. The rest is cancelled, never buffered. */
export async function readBounded(response: Response, maxBytes: number): Promise<Uint8Array | null> {
  if (!response.body) {
    return new Uint8Array(0);
  }
  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) {
      break;
    }
    total += value.byteLength;
    if (total > maxBytes) {
      await reader.cancel();
      return null;
    }
    chunks.push(value);
  }
  const out = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    out.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return out;
}

/** The first 4 KiB of an error body, for classification only. */
async function headOfBody(response: Response): Promise<string> {
  if (!response.body) {
    return "";
  }
  const reader = response.body.getReader();
  const head = new Uint8Array(RATE_LIMIT_BODY_BYTES);
  let length = 0;
  while (length < head.length) {
    const { done, value } = await reader.read();
    if (done) {
      break;
    }
    const take = value.subarray(0, head.length - length);
    head.set(take, length);
    length += take.byteLength;
  }
  await reader.cancel();
  return new TextDecoder().decode(head.subarray(0, length));
}

export type GithubRepository = { fullName: string; defaultBranch: string; private: boolean };

/** One listed repository, or null when its name or default branch is one the connector can't sync. */
function toRepository(value: unknown): GithubRepository | null {
  const item = (value && typeof value === "object" ? value : {}) as Record<string, unknown>;
  if (typeof item.full_name !== "string" || typeof item.default_branch !== "string" || typeof item.private !== "boolean") {
    throw new GithubClientError("RESPONSE_INVALID", 200);
  }
  try {
    const { owner, repo } = parseRepository(item.full_name);
    return { fullName: `${owner}/${repo}`, defaultBranch: parseBranch(item.default_branch, false), private: item.private };
  } catch (error) {
    if (error instanceof GithubInputError) {
      return null;
    }
    throw error;
  }
}

export type GithubFetch = (request: Request) => Promise<Response>;

export class GithubClient {
  /** `x-ratelimit-*` from the last response GitHub sent, for the throttle before a fetch page. */
  lastRateLimit: RateLimitState = { remaining: null, resetAtMs: null };

  constructor(
    private readonly token: string,
    private readonly fetchImpl: GithubFetch = (request) => fetch(request),
    private readonly now: () => number = Date.now,
  ) {}

  /**
   * The repositories the token's owner has access to and the token can read, last pushed first
   * (`GET /user/repos`, which takes a fine-grained token with Metadata read). A fine-grained token always reads public
   * repositories, so the list can hold a public one it wasn't given. `more` is true when the page limit cut it short.
   */
  async listRepositories(): Promise<{ repositories: GithubRepository[]; more: boolean }> {
    const repositories: GithubRepository[] = [];
    for (let page = 1; page <= MAX_REPOSITORY_PAGES; page += 1) {
      const body = await this.getJson({ resource: "repositories", page }, MAX_REPOSITORIES_BYTES);
      if (!Array.isArray(body)) {
        throw new GithubClientError("RESPONSE_INVALID", 200);
      }
      repositories.push(...body.flatMap((item) => toRepository(item) ?? []));
      if (body.length < REPOSITORIES_PER_PAGE) {
        return { repositories, more: false };
      }
    }
    return { repositories, more: true };
  }

  /** The repository exists and the token can see it. */
  async getRepository(owner: string, repo: string): Promise<{ defaultBranch: string }> {
    const body = await this.getJson({ resource: "repository", owner, repo });
    const branch = (body as { default_branch?: unknown }).default_branch;
    if (typeof branch !== "string") {
      throw new GithubClientError("RESPONSE_INVALID", 200);
    }
    try {
      return { defaultBranch: parseBranch(branch, false) };
    } catch {
      throw new GithubClientError("RESPONSE_INVALID", 200);
    }
  }

  /** The commit the branch points at, checked as a SHA before anything uses it. */
  async getBranch(owner: string, repo: string, branch: string): Promise<{ commitSha: string }> {
    const body = await this.getJson({ resource: "branch", owner, repo, branch });
    const sha = (body as { commit?: { sha?: unknown } }).commit?.sha;
    if (!isGitSha(sha)) {
      throw new GithubClientError("RESPONSE_INVALID", 200);
    }
    return { commitSha: sha };
  }

  /** The recursive tree at a pinned commit, read through an 8 MiB bounded stream. `planSync` validates it. */
  async getTree(owner: string, repo: string, commitSha: string): Promise<GitHubTreePayload> {
    return (await this.getJson({ resource: "tree", owner, repo, sha: commitSha }, MAX_TREE_BYTES)) as GitHubTreePayload;
  }

  /** One file's bytes by its immutable blob SHA. `null` when the body is over 1 MiB. */
  async getBlob(owner: string, repo: string, sha: string): Promise<Uint8Array | null> {
    const request: GithubRequest = { resource: "blob", owner, repo, sha };
    const response = await this.send(request, RAW_ACCEPT);
    if (!response.ok) {
      this.raise(response.status, response.headers, await headOfBody(response), request.resource);
    }
    return readBounded(response, MAX_BLOB_BYTES);
  }

  private async send(request: GithubRequest, accept = JSON_ACCEPT): Promise<Response> {
    const url = githubRequestUrl(request);
    let response: Response;
    try {
      response = await this.fetchImpl(
        new Request(url, {
          method: "GET",
          redirect: "manual",
          headers: {
            accept,
            authorization: `Bearer ${this.token}`,
            "user-agent": "useful-brain-connector",
            "x-github-api-version": "2022-11-28",
          },
          signal: AbortSignal.timeout(REQUEST_DEADLINE_MS),
        }),
      );
    } catch (error) {
      const timedOut = error instanceof DOMException && (error.name === "TimeoutError" || error.name === "AbortError");
      throw new GithubClientError(timedOut ? "TIMEOUT" : "UNAVAILABLE", null);
    }
    this.lastRateLimit = readRateLimitState(response.headers);
    if (response.status >= 300 && response.status < 400) {
      await response.body?.cancel();
      throw new GithubClientError("REDIRECT_REFUSED", response.status);
    }
    // A fetch that followed a redirect anyway would report another URL here.
    if (response.url !== "" && response.url !== url.href) {
      await response.body?.cancel();
      throw new GithubClientError("REDIRECT_REFUSED", response.status);
    }
    return response;
  }

  private async getJson(request: GithubRequest, maxBytes = MAX_JSON_BYTES): Promise<unknown> {
    const response = await this.send(request);
    if (!response.ok) {
      this.raise(response.status, response.headers, await headOfBody(response), request.resource);
    }
    const bytes = await readBounded(response, maxBytes);
    if (bytes === null) {
      throw new GithubClientError("RESPONSE_INVALID", response.status);
    }
    try {
      const body: unknown = JSON.parse(new TextDecoder().decode(bytes));
      if (!body || typeof body !== "object") {
        throw new Error("not an object");
      }
      return body;
    } catch {
      throw new GithubClientError("RESPONSE_INVALID", response.status);
    }
  }

  /** Classifies and drops the body: only the code, status and retry time leave. */
  private raise(status: number, headers: Headers, body: string, resource: GithubResource): never {
    const now = this.now();
    const verdict = classifyGithubResponse({ status, headers, body }, resource, now);
    if (verdict.kind === "rate_limited") {
      throw new GithubClientError("RATE_LIMITED", status, verdict.retryAtMs, now);
    }
    if (verdict.kind === "rejected") {
      throw new GithubClientError(verdict.code, status);
    }
    throw new GithubClientError("UNEXPECTED_STATUS", status);
  }
}

/**
 * The connect check: the token can read the repository and the branch exists.
 * A blank branch resolves to the repository's default branch.
 */
export async function checkGithubAccess(
  client: GithubClient,
  target: { owner: string; repo: string; branch: string },
): Promise<{ branch: string; commitSha: string }> {
  const { defaultBranch } = await client.getRepository(target.owner, target.repo);
  const branch = target.branch === "" ? defaultBranch : target.branch;
  const { commitSha } = await client.getBranch(target.owner, target.repo, branch);
  return { branch, commitSha };
}
