import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { GithubConnectInput } from "@/lib/contracts/github-connector";

// The web Worker hop: form, server action, the real brain client and the Brain service binding.
const CANARY = `github_pat_${"C".repeat(22)}_canary${"9".repeat(53)}`;
const brainFetch = vi.fn<(request: Request) => Promise<Response>>();

vi.mock("@opennextjs/cloudflare", () => ({
  getCloudflareContext: async () => ({ env: { BRAIN: { fetch: (request: Request) => brainFetch(request) } } }),
}));
vi.mock("next/headers", () => ({
  headers: async () => new Headers({ cookie: "ub_session=brightwell-admin", "x-request-id": "req-github-1" }),
}));

const FORM: GithubConnectInput = {
  repository: "brightwell-synthetic/handbook",
  branch: "",
  pathPrefix: "docs",
  readers: { kind: "departments", names: ["engineering"] },
  token: CANARY,
  revision: null,
};
const STATUS = {
  status: "connected",
  hasToken: true,
  repository: "brightwell-synthetic/handbook",
  branch: "main",
  pathPrefix: "docs",
  readers: { kind: "departments", names: ["engineering"] },
  revision: 1,
  lastSync: null,
};

let logged: string[];

beforeEach(() => {
  brainFetch.mockReset();
  logged = [];
  for (const method of ["log", "info", "warn", "error", "debug"] as const) {
    vi.spyOn(console, method).mockImplementation((...args: unknown[]) => {
      logged.push(args.map((arg) => (arg instanceof Error ? `${arg.message} ${arg.stack}` : String(arg))).join(" "));
    });
  }
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe("GitHub connector actions", () => {
  it("forwards only the form's fields to Brain and returns its status", async () => {
    brainFetch.mockResolvedValue(Response.json({ outcome: "updated", connector: STATUS }));
    const { connectGithubAction } = await import("./settings-actions");
    const result = await connectGithubAction({ ...FORM, extra: "dropped" } as GithubConnectInput);
    expect(result).toEqual({ ok: true, data: { outcome: "updated", connector: STATUS } });
    const [request] = brainFetch.mock.calls[0];
    expect([request.method, new URL(request.url).pathname]).toEqual(["POST", "/admin/connectors/github"]);
    expect(await request.json()).toEqual(FORM);
    expect(JSON.stringify(result)).not.toContain(CANARY);
  });

  it.each([
    ["Brain's fixed refusal", () => Response.json({ code: "TOKEN_REJECTED", message: "This token can't read that repository." }, { status: 400 })],
    ["a body that echoes the token", () => Response.json({ code: "VALIDATION_FAILED", message: `bad token ${CANARY}` }, { status: 400 })],
    ["a non-JSON error page with the token", () => new Response(`<h1>${CANARY}</h1>`, { status: 502 })],
    ["a failed binding call", () => Promise.reject(new Error(`connection reset while sending ${CANARY}`))],
  ])("keeps the token out of the result and the logs on %s", async (_name, answer) => {
    brainFetch.mockImplementation(async () => answer());
    const actions = await import("./settings-actions");
    const results = [
      await actions.connectGithubAction(FORM),
      await actions.replaceGithubTokenAction({ token: CANARY, revision: 1 }),
    ];
    for (const result of results) {
      expect(result.ok).toBe(false);
      if (!result.ok) {
        expect(result.error.message.length).toBeGreaterThan(0);
      }
    }
    const visible = JSON.stringify(results) + logged.join("\n");
    expect(visible).not.toContain("github_pat_");
  });

  it("returns Brain's own copy for the edit lock", async () => {
    brainFetch.mockResolvedValue(
      Response.json({ code: "CONFLICT", message: "Wait for the running sync to finish." }, { status: 409 }),
    );
    const { editGithubAction } = await import("./settings-actions");
    const result = await editGithubAction({ ...FORM, branch: "main", revision: 1 });
    expect(result).toMatchObject({ ok: false, error: { message: "Wait for the running sync to finish.", retryable: false } });
  });

  it("sends Sync now with only its key, passes on DRAFT_BUSY and hides anything else", async () => {
    const { syncGithubAction } = await import("./settings-actions");
    brainFetch.mockResolvedValueOnce(Response.json({ outcome: "updated", connector: STATUS }));
    expect(await syncGithubAction({ idempotencyKey: "sync-key-1", extra: "dropped" } as never)).toMatchObject({ ok: true });
    const [request] = brainFetch.mock.calls[0];
    expect([request.method, new URL(request.url).pathname]).toEqual(["POST", "/admin/connectors/github/sync"]);
    expect(await request.json()).toEqual({ idempotencyKey: "sync-key-1" });

    brainFetch.mockResolvedValueOnce(
      Response.json({ code: "DRAFT_BUSY", message: "Promote or discard the current draft first." }, { status: 409 }),
    );
    expect(await syncGithubAction({ idempotencyKey: "sync-key-2" })).toMatchObject({
      ok: false,
      error: { message: "Promote or discard the current draft first." },
    });
    brainFetch.mockResolvedValueOnce(new Response("<h1>upstream</h1>", { status: 502 }));
    expect(await syncGithubAction({ idempotencyKey: "sync-key-3" })).toMatchObject({
      ok: false,
      error: { message: "Couldn't start the sync." },
    });
  });
});

describe("workspace names action", () => {
  it("sends only the two trimmed names to Brain's admin route", async () => {
    brainFetch.mockResolvedValue(Response.json({ companyName: "Acme Corp", productName: "Acme Brain" }));
    const { saveWorkspaceAction } = await import("./settings-actions");
    const result = await saveWorkspaceAction({ companyName: " Acme Corp ", productName: "Acme Brain", extra: "dropped" } as never);
    expect(result).toEqual({ ok: true, data: { companyName: "Acme Corp", productName: "Acme Brain" } });
    const [request] = brainFetch.mock.calls[0];
    expect([request.method, new URL(request.url).pathname]).toEqual(["PUT", "/admin/workspace"]);
    expect(await request.json()).toEqual({ companyName: "Acme Corp", productName: "Acme Brain" });
  });

  it("refuses an invalid name without calling Brain", async () => {
    const { saveWorkspaceAction } = await import("./settings-actions");
    const result = await saveWorkspaceAction({ companyName: "", productName: "Acme Brain" });
    expect(result).toEqual({
      ok: false,
      error: { code: "VALIDATION_FAILED", message: "Company name is required.", retryable: false },
    });
    expect(brainFetch).not.toHaveBeenCalled();
  });
});
