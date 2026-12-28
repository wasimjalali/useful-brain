/** @vitest-environment node */

import { describe, expect, it } from "vitest";

import {
  checkGithubAccess,
  GithubClient,
  GithubClientError,
  GithubInputError,
  githubRequestUrl,
  isAllowedGithubUrl,
  MAX_BLOB_BYTES,
  MAX_REPOSITORY_PAGES,
  MAX_TREE_BYTES,
  parseBranch,
  parsePathPrefix,
  parseRepository,
  parseToken,
  type GithubRequest,
} from "./github-client";

const CANARY = `github_pat_${"C".repeat(22)}_canary${"9".repeat(53)}`;
const COMMIT = "4f6c2a9e0b1d3c5e7f9a1b3c5d7e9f0a2b4c6d8e";

// Recorded shapes of GitHub's answers, for the made-up Brightwell handbook repository.
const REPOSITORY = { id: 1, full_name: "brightwell-synthetic/handbook", private: true, default_branch: "main" };
const BRANCH = { name: "main", commit: { sha: COMMIT, url: "https://api.github.com/x" }, protected: false };

function jsonResponse(body: unknown, status = 200, headers: Record<string, string> = {}): Response {
  return new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json", ...headers } });
}

function recorder(responses: Response[]) {
  const sent: Request[] = [];
  const client = new GithubClient(
    CANARY,
    async (request) => {
      sent.push(request);
      const next = responses.shift();
      if (!next) throw new Error("no recorded response");
      return next;
    },
    () => 1_000_000,
  );
  return { client, sent };
}

async function failure(work: Promise<unknown>): Promise<GithubClientError> {
  const error = await work.then(
    () => null,
    (caught: unknown) => caught,
  );
  expect(error).toBeInstanceOf(GithubClientError);
  return error as GithubClientError;
}

describe("input validation", () => {
  it.each(["brightwell-synthetic/handbook", "brightwell/handbook.docs"])("accepts repository %s", (value) => {
    expect(parseRepository(value)).toEqual({ owner: value.split("/")[0], repo: value.split("/")[1] });
  });

  it.each(["brightwell", "brightwell/handbook/extra", "brightwell/..", "brightwell/.", "../handbook", "-brightwell/handbook", "brightwell/hand book", "brightwell/%2e%2e"])(
    "refuses repository %s",
    (value) => {
      expect(() => parseRepository(value)).toThrow(GithubInputError);
    },
  );

  it.each(["main", "release/2026-12", "v1.2"])("accepts branch %s", (value) => {
    expect(parseBranch(value, false)).toBe(value);
  });

  it.each(["..", ".", "a/../b", "a//b", "/main", "main/", "a..b", "-x", "a b", "a%2fb"])("refuses branch %s", (value) => {
    expect(() => parseBranch(value, false)).toThrow(GithubInputError);
  });

  it("allows a blank branch only where the default branch applies", () => {
    expect(parseBranch(" ", true)).toBe("");
    expect(() => parseBranch("", false)).toThrow(GithubInputError);
  });

  it("normalises the path prefix and refuses dot or empty segments", () => {
    expect(parsePathPrefix("")).toBe("");
    expect(parsePathPrefix("/docs/handbook/")).toBe("docs/handbook");
    for (const bad of ["docs/../secrets", "docs/./x", "docs//x", "docs\u0000"]) {
      expect(() => parsePathPrefix(bad)).toThrow(GithubInputError);
    }
  });

  it("accepts only a fine-grained token", () => {
    expect(parseToken(CANARY)).toBe(CANARY);
    for (const bad of [`ghp_${"a".repeat(36)}`, "github_pat_short", `${CANARY} `, 42, `github_pat_${"a".repeat(300)}`]) {
      expect(() => parseToken(bad)).toThrow(GithubInputError);
    }
  });
});

describe("the allowlist", () => {
  const SHA64 = "a".repeat(64);
  it.each<[GithubRequest, string]>([
    [{ resource: "repositories", page: 1 }, "/user/repos?sort=pushed&per_page=100&page=1"],
    [{ resource: "repository", owner: "brightwell", repo: "handbook" }, "/repos/brightwell/handbook"],
    [{ resource: "branch", owner: "brightwell", repo: "handbook", branch: "release/1" }, "/repos/brightwell/handbook/branches/release%2F1"],
    [{ resource: "tree", owner: "brightwell", repo: "handbook", sha: COMMIT }, `/repos/brightwell/handbook/git/trees/${COMMIT}?recursive=1`],
    [{ resource: "blob", owner: "brightwell", repo: "handbook", sha: SHA64 }, `/repos/brightwell/handbook/git/blobs/${SHA64}`],
  ])("builds %j on the API host", (request, path) => {
    expect(githubRequestUrl(request).href).toBe(`https://api.github.com${path}`);
  });

  it("refuses values that would collapse or change the path", () => {
    expect(() => githubRequestUrl({ resource: "repositories", page: MAX_REPOSITORY_PAGES + 1 })).toThrow(GithubClientError);
    expect(() => githubRequestUrl({ resource: "repository", owner: "brightwell", repo: ".." })).toThrow(GithubInputError);
    expect(() => githubRequestUrl({ resource: "branch", owner: "brightwell", repo: "handbook", branch: "../../x" })).toThrow(
      GithubInputError,
    );
    for (const sha of ["ABC", COMMIT.toUpperCase(), `${COMMIT}0`, "../x"]) {
      expect(() => githubRequestUrl({ resource: "blob", owner: "brightwell", repo: "handbook", sha })).toThrow(
        GithubClientError,
      );
    }
  });

  it.each([
    ["POST", "https://api.github.com/repos/brightwell/handbook"],
    ["GET", "https://github.com/repos/brightwell/handbook"],
    ["GET", "http://api.github.com/repos/brightwell/handbook"],
    ["GET", "https://api.github.com:8443/repos/brightwell/handbook"],
    ["GET", "https://user:pass@api.github.com/repos/brightwell/handbook"],
    ["GET", "https://api.github.com/repos/brightwell/handbook/issues"],
    ["GET", "https://api.github.com/repos/brightwell/handbook?per_page=1"],
    ["GET", `https://api.github.com/repos/brightwell/handbook/git/trees/${COMMIT}`],
    ["GET", "https://api.github.com/user"],
    ["GET", "https://api.github.com/user/repos"],
    ["GET", "https://api.github.com/user/repos?sort=pushed&per_page=100&page=1&visibility=private"],
    ["POST", "https://api.github.com/user/repos?sort=pushed&per_page=100&page=1"],
  ])("refuses %s %s", (method, href) => {
    expect(isAllowedGithubUrl(method, new URL(href))).toBe(false);
  });
});

describe("GithubClient", () => {
  it("sends one authenticated GET per call, refusing redirects", async () => {
    const { client, sent } = recorder([jsonResponse(REPOSITORY), jsonResponse(BRANCH)]);
    await expect(checkGithubAccess(client, { owner: "brightwell-synthetic", repo: "handbook", branch: "" })).resolves.toEqual({
      branch: "main",
      commitSha: COMMIT,
    });
    expect(sent.map((request) => [request.method, request.url, request.redirect])).toEqual([
      ["GET", "https://api.github.com/repos/brightwell-synthetic/handbook", "manual"],
      ["GET", "https://api.github.com/repos/brightwell-synthetic/handbook/branches/main", "manual"],
    ]);
    expect(sent[0].headers.get("authorization")).toBe(`Bearer ${CANARY}`);
  });

  const listed = (name: string, more: Record<string, unknown> = {}) => ({
    full_name: `brightwell-synthetic/${name}`,
    default_branch: "main",
    private: true,
    owner: { login: "brightwell-synthetic" },
    ...more,
  });

  it("lists the repositories the token can read, leaving out one the connector couldn't sync", async () => {
    const { client, sent } = recorder([
      jsonResponse([listed("handbook"), listed("docs", { private: false, default_branch: "trunk" }), listed("odd", { default_branch: "a#b" })]),
    ]);
    expect(await client.listRepositories()).toEqual({
      repositories: [
        { fullName: "brightwell-synthetic/handbook", defaultBranch: "main", private: true },
        { fullName: "brightwell-synthetic/docs", defaultBranch: "trunk", private: false },
      ],
      more: false,
    });
    expect(sent.map((request) => [request.method, request.url, request.redirect])).toEqual([
      ["GET", "https://api.github.com/user/repos?sort=pushed&per_page=100&page=1", "manual"],
    ]);
    expect(sent[0].url).not.toContain(CANARY);
  });

  it("stops at the page limit and says there are more, and refuses an answer that isn't a list", async () => {
    const page = () => jsonResponse(Array.from({ length: 100 }, (_, index) => listed(`repo-${index}`)));
    const { client, sent } = recorder([page(), page(), page(), page()]);
    const { repositories, more } = await client.listRepositories();
    expect([repositories.length, more, sent.length]).toEqual([300, true, MAX_REPOSITORY_PAGES]);
    for (const body of [{ message: "odd" }, [listed("handbook", { private: "yes" })]]) {
      expect((await failure(recorder([jsonResponse(body)]).client.listRepositories())).code).toBe("RESPONSE_INVALID");
    }
  });

  it("refuses a redirect, such as a renamed repository, without following it", async () => {
    const moved = new Response(null, { status: 301, headers: { location: "https://api.github.com/repositories/9" } });
    const { client, sent } = recorder([moved]);
    const error = await failure(client.getRepository("brightwell-synthetic", "handbook"));
    expect([error.code, error.status, sent.length]).toEqual(["REDIRECT_REFUSED", 301, 1]);
  });

  it.each([
    [401, {}, "", "repository", "TOKEN_REJECTED"],
    [404, {}, "", "repository", "TOKEN_REJECTED"],
    [403, {}, `{"message":"Resource not accessible by personal access token ${CANARY}"}`, "repository", "TOKEN_REJECTED"],
    [401, {}, `{"message":"Bad credentials ${CANARY}"}`, "repositories", "TOKEN_REJECTED"],
    [404, {}, "", "branch", "BRANCH_NOT_FOUND"],
    [403, { "retry-after": "30" }, "", "repository", "RATE_LIMITED"],
    [403, { "x-ratelimit-remaining": "0", "x-ratelimit-reset": "2000" }, "", "branch", "RATE_LIMITED"],
    [403, {}, `${" ".repeat(3000)}You have exceeded a secondary rate limit.`, "repository", "RATE_LIMITED"],
    [429, {}, "", "repository", "RATE_LIMITED"],
    [500, {}, `internal ${CANARY}`, "repository", "UNEXPECTED_STATUS"],
  ] as const)("a %i %j on the %s is %s, with no body in the error", async (status, headers, body, resource, code) => {
    const answer = new Response(body, { status, headers });
    const { client } = recorder([answer]);
    const call =
      resource === "repositories" ? client.listRepositories() : resource === "branch" ? client.getBranch("brightwell-synthetic", "handbook", "main") : client.getRepository("brightwell-synthetic", "handbook");
    const error = await failure(call);
    expect([error.code, error.status]).toEqual([code, status]);
    const visible = JSON.stringify({ ...error, message: error.message, stack: error.stack });
    expect(visible).not.toContain(CANARY);
    expect(visible).not.toContain("secondary");
    expect(visible).not.toContain("Resource not accessible");
  });

  it("validates values taken from a response before using them", async () => {
    const badSha = recorder([jsonResponse({ commit: { sha: "../../x" } })]);
    expect((await failure(badSha.client.getBranch("brightwell-synthetic", "handbook", "main"))).code).toBe("RESPONSE_INVALID");
    const badDefault = recorder([jsonResponse({ default_branch: "../main" })]);
    expect((await failure(badDefault.client.getRepository("brightwell-synthetic", "handbook"))).code).toBe("RESPONSE_INVALID");
    const tooBig = recorder([new Response(`{"default_branch":"main","pad":"${"x".repeat(1024 * 1024)}"}`)]);
    expect((await failure(tooBig.client.getRepository("brightwell-synthetic", "handbook"))).code).toBe("RESPONSE_INVALID");
  });

  it("lists the tree at a pinned commit through an 8 MiB bound and reads the rate-limit headers", async () => {
    const tree = { sha: COMMIT, truncated: false, tree: [{ path: "docs/a.md", mode: "100644", type: "blob", sha: COMMIT, size: 3 }] };
    const { client, sent } = recorder([jsonResponse(tree, 200, { "x-ratelimit-remaining": "41", "x-ratelimit-reset": "1700000000" })]);
    expect(await client.getTree("brightwell-synthetic", "handbook", COMMIT)).toEqual(tree);
    expect(sent[0].url).toBe(`https://api.github.com/repos/brightwell-synthetic/handbook/git/trees/${COMMIT}?recursive=1`);
    expect(client.lastRateLimit).toEqual({ remaining: 41, resetAtMs: 1_700_000_000_000 });
    const huge = recorder([new Response(`{"tree":[],"pad":"${"x".repeat(MAX_TREE_BYTES)}"}`)]);
    expect((await failure(huge.client.getTree("brightwell-synthetic", "handbook", COMMIT))).code).toBe("RESPONSE_INVALID");
  });

  it("fetches a blob raw by its SHA and returns null past 1 MiB instead of buffering it", async () => {
    const { client, sent } = recorder([new Response("# Onboarding"), new Response(new Uint8Array(MAX_BLOB_BYTES + 1))]);
    expect(new TextDecoder().decode((await client.getBlob("brightwell-synthetic", "handbook", COMMIT))!)).toBe("# Onboarding");
    expect(sent[0].headers.get("accept")).toBe("application/vnd.github.raw+json");
    expect(await client.getBlob("brightwell-synthetic", "handbook", COMMIT)).toBeNull();
    const limited = recorder([new Response("", { status: 429 })]);
    expect((await failure(limited.client.getBlob("brightwell-synthetic", "handbook", COMMIT))).code).toBe("RATE_LIMITED");
  });

  it("turns a network failure or timeout into a fixed code", async () => {
    const timeout = new GithubClient(CANARY, async () => {
      throw new DOMException(`timed out ${CANARY}`, "TimeoutError");
    });
    expect((await failure(timeout.getRepository("brightwell-synthetic", "handbook"))).code).toBe("TIMEOUT");
    const offline = new GithubClient(CANARY, async () => {
      throw new TypeError(`network ${CANARY}`);
    });
    const error = await failure(offline.getRepository("brightwell-synthetic", "handbook"));
    expect([error.code, error.message.includes(CANARY)]).toEqual(["UNAVAILABLE", false]);
  });
});
