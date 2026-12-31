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
  lastChange: null,
  draftOpen: false,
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
      await actions.listGithubRepositoriesAction({ token: CANARY }),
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

  it("asks for a token's repositories with the token in the body only", async () => {
    const answer = { repositories: [{ repository: "brightwell-synthetic/handbook", defaultBranch: "main", private: true }], more: false };
    brainFetch.mockResolvedValue(Response.json(answer));
    const { listGithubRepositoriesAction } = await import("./settings-actions");
    expect(await listGithubRepositoriesAction({ token: CANARY, extra: "dropped" } as never)).toEqual({ ok: true, data: answer });
    const [request] = brainFetch.mock.calls[0];
    expect([request.method, request.url.includes(CANARY), new URL(request.url).pathname]).toEqual([
      "POST",
      false,
      "/admin/connectors/github/repositories",
    ]);
    expect(await request.json()).toEqual({ token: CANARY });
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

describe("admin settings load", () => {
  it("reads /config and the people count, never the whole people list", async () => {
    brainFetch.mockImplementation(async (request) =>
      new URL(request.url).pathname === "/config"
        ? Response.json({
            models: { answer: "a", embedding: "e", reranker: "r" },
            retrieval: { mode: "keyword", passages: 8, rerankFloor: 0.05, configVersion: "real-stack" },
            activeGenerationId: null,
            connectors: [{ id: "uploads", kind: "upload", status: "active" }],
          })
        : Response.json({ total: 3, enabledTotal: 3, activeDocuments: 62, uploadedDocuments: 55 }),
    );
    const { loadAdminSettingsAction } = await import("./settings-actions");
    const result = await loadAdminSettingsAction();
    expect(brainFetch.mock.calls.map(([request]) => new URL(request.url).pathname).sort()).toEqual([
      "/admin/people/count",
      "/config",
    ]);
    expect(result).toMatchObject({
      ok: true,
      data: { totalDocuments: 62, connectors: [{ id: "uploads", description: "Add files in Sources · 55 documents" }] },
    });
  });
});

describe("Support desk action", () => {
  it.each([
    ["revoked", "revoked"],
    ["active", "connected"],
  ] as const)("sends %s for support-desk alone and answers the row's new status", async (status, shown) => {
    brainFetch.mockResolvedValue(Response.json({ connectorId: "support-desk", status, revokedAt: null, updatedAt: 1 }));
    const { setSupportDeskAction } = await import("./settings-actions");
    expect(await setSupportDeskAction(status)).toEqual({ ok: true, data: { status: shown } });
    const [request] = brainFetch.mock.calls[0];
    expect([request.method, new URL(request.url).pathname]).toEqual(["POST", "/admin/connectors/state"]);
    expect(await request.json()).toEqual({ connectorId: "support-desk", status });
  });

  it("passes on Brain's refusal and refuses an unknown status without calling Brain", async () => {
    brainFetch.mockResolvedValue(Response.json({ code: "FORBIDDEN", message: "You cannot access that resource." }, { status: 403 }));
    const { setSupportDeskAction } = await import("./settings-actions");
    expect(await setSupportDeskAction("revoked")).toMatchObject({ ok: false, error: { message: "You cannot access that resource." } });
    brainFetch.mockReset();
    expect(await setSupportDeskAction("disabled" as never)).toMatchObject({ ok: false, error: { code: "VALIDATION_FAILED" } });
    expect(brainFetch).not.toHaveBeenCalled();
  });
});

it.each([["active", "on"], ["revoked", "off"]] as const)("sends %s for files in chats and answers that they're %s", async (status, shown) => {
  brainFetch.mockResolvedValue(Response.json({ connectorId: "chat-files", status, revokedAt: null, updatedAt: 1 }));
  const { setChatFilesAction } = await import("./settings-actions");
  expect(await setChatFilesAction(status)).toEqual({ ok: true, data: { status: shown } });
  expect(await brainFetch.mock.calls[0][0].json()).toEqual({ connectorId: "chat-files", status });
});

describe("Google Drive actions", () => {
  const readers = { kind: "departments", names: ["hr"] } as const;

  it.each([
    ["connectDriveAction", [{ link: " https://drive.google.com/drive/folders/hr ", readers: { ...readers, extra: 1 }, extra: 1 }], "", { link: "https://drive.google.com/drive/folders/hr", readers }],
    ["checkDriveLinkAction", [{ link: " https://drive.google.com/drive/folders/hr ", extra: 1 }], "/check", { link: "https://drive.google.com/drive/folders/hr" }],
    ["setDriveReadersAction", ["f-1", { readers, revision: 2, extra: 1 }], "/f-1/readers", { readers, revision: 2 }],
    ["setDriveAutoPublishAction", ["f-1", { on: true, revision: 2, extra: 1 }], "/f-1/auto-publish", { on: true, revision: 2 }],
    ["syncDriveAction", ["f-1", { idempotencyKey: "key-1", extra: 1 }], "/f-1/sync", { idempotencyKey: "key-1" }],
    ["changeDriveFolderAction", ["f-1", "pause"], "/f-1/pause", {}],
  ] as const)("%s forwards only its named fields", async (name, args, path, body) => {
    brainFetch.mockResolvedValue(Response.json({ outcome: "updated", folder: { id: "f-1" } }));
    const actions = (await import("./settings-actions")) as unknown as Record<string, (...input: unknown[]) => Promise<unknown>>;
    expect(await actions[name](...args)).toMatchObject({ ok: true });
    const [request] = brainFetch.mock.calls[0];
    expect([request.method, new URL(request.url).pathname]).toEqual(["POST", `/admin/connectors/drive${path}`]);
    expect(await request.json()).toEqual(body);
  });

  it.each([
    ["connectDriveAction", [undefined], "Paste the link of a Google Drive folder."],
    ["checkDriveLinkAction", [{ link: "x".repeat(2001) }], "Paste the link of a Google Drive folder."],
    ["connectDriveAction", [{ link: "x", readers: { kind: "private", names: ["a"] } }], "Pick who can read these files."],
    ["connectDriveAction", [{ link: "x", readers: { kind: "roles", names: [] } }], "Pick who can read these files."],
    ["setDriveReadersAction", ["../github", { readers, revision: 1 }], "Reload this folder and try again."],
    ["setDriveAutoPublishAction", ["f-1", { on: "yes", revision: 1 }], "Reload this folder and try again."],
    ["syncDriveAction", ["f-1", { idempotencyKey: 5 }], "Reload this folder and try again."],
    ["changeDriveFolderAction", ["f-1", "delete"], "Reload this folder and try again."],
  ] as const)("%s refuses a malformed input without calling Brain", async (name, args, message) => {
    const actions = (await import("./settings-actions")) as unknown as Record<string, (...input: unknown[]) => Promise<unknown>>;
    expect(await actions[name](...args)).toMatchObject({ ok: false, error: { code: "VALIDATION_FAILED", message } });
    expect(brainFetch).not.toHaveBeenCalled();
  });

  it("passes on Brain's Drive messages and hides anything else", async () => {
    const { connectDriveAction, loadDriveConnectorAction } = await import("./settings-actions");
    const notShared = "Useful Brain can't open this folder. Share it with the address in step 1, then try again.";
    brainFetch.mockResolvedValueOnce(Response.json({ code: "VALIDATION_FAILED", message: notShared }, { status: 400 }));
    expect(await connectDriveAction({ link: "x", readers: { kind: "everyone" } })).toMatchObject({ ok: false, error: { message: notShared } });
    brainFetch.mockResolvedValueOnce(Response.json({ code: "INTERNAL", message: "private_key leaked" }, { status: 500 }));
    expect(await loadDriveConnectorAction()).toMatchObject({ ok: false, error: { message: "Couldn't load Google Drive. Try again." } });
  });
});

describe("changePasswordAction", () => {
  const change = { currentPassword: "correct horse battery", newPassword: "a different long password" };

  it("sends the two passwords and nothing else, and logs neither", async () => {
    brainFetch.mockResolvedValue(Response.json({ ok: true }));
    const { changePasswordAction } = await import("./settings-actions");
    expect(await changePasswordAction({ ...change, assumePrincipalId: "p-1" } as typeof change)).toEqual({ ok: true, data: null });
    const [request] = brainFetch.mock.calls[0];
    expect(new URL(request.url).pathname).toBe("/account/password");
    expect(await request.json()).toEqual(change);
    expect(logged.join("\n")).not.toMatch(/correct horse|different long/);
  });

  it("passes on why Brain refused", async () => {
    brainFetch.mockResolvedValue(Response.json({ code: "VALIDATION_FAILED", message: "That isn't your current password." }, { status: 400 }));
    const { changePasswordAction } = await import("./settings-actions");
    expect(await changePasswordAction(change)).toMatchObject({ ok: false, error: { message: "That isn't your current password." } });
  });
});
