import { beforeEach, describe, expect, it, vi } from "vitest";

import type { WorkspaceIdentity } from "@/lib/contracts/shell";
import { AppError } from "@/lib/rag/app-errors";

const brainJson = vi.fn();
let requestHeaders = new Headers();
const redirect = vi.fn((target: string) => {
  throw new Error(`REDIRECT:${target}`);
});

vi.mock("@/lib/cf/brain-client", () => ({ brainJson: (...args: unknown[]) => brainJson(...args) }));
vi.mock("next/navigation", () => ({ redirect: (target: string) => redirect(target) }));

vi.mock("next/headers", () => ({ headers: async () => requestHeaders }));

import { homeDestination, loadHomeDestination, loadIdentity, loadShellData } from "./shell-data";

const member: WorkspaceIdentity = {
  id: "p1",
  kind: "user",
  roles: ["standard"],
  departments: ["support"],
  isAdmin: false,
  department: "support",
  readableDocumentCount: 34,
};
const admin = { ...member, id: "p2", roles: ["admin"], isAdmin: true, department: null };
const workspace = { companyName: "Acme Corp", productName: "Acme Brain" };
const corpus = (corpusStatus: string, activeVersionId: string | null) => ({
  embeddingStorageStatus: { corpusStatus, activeVersionId },
  retrievalMode: "hybrid",
});
const shell = (identity: WorkspaceIdentity, corpusState: ReturnType<typeof corpus> | null = null) => ({
  identity,
  conversations: [],
  workspace,
  corpus: corpusState,
  unseenOutcomeAt: null,
});

beforeEach(() => {
  brainJson.mockReset();
  requestHeaders = new Headers();
  redirect.mockClear();
});

describe("homeDestination", () => {
  it("sends members to chat and admins with no ready corpus to Sources", () => {
    expect(homeDestination({ isAdmin: false, retrievalReady: false })).toBe("/chat");
    expect(homeDestination({ isAdmin: true, retrievalReady: true })).toBe("/chat");
    expect(homeDestination({ isAdmin: true, retrievalReady: false })).toBe("/admin/sources");
  });
});

describe("shell data", () => {
  it("redirects to /login when the session is missing", async () => {
    brainJson.mockRejectedValue(new AppError("AUTH_REQUIRED", "Sign in.", false));
    await expect(loadShellData()).rejects.toThrow("REDIRECT:/login");
  });

  it("keeps the page that was asked for through sign-in", async () => {
    brainJson.mockRejectedValue(new AppError("AUTH_REQUIRED", "Sign in.", false));
    requestHeaders.set("x-linked-page", "/library?doc=doc-1");
    await expect(loadShellData()).rejects.toThrow(`REDIRECT:/login?${new URLSearchParams({ next: "/library?doc=doc-1" })}`);
    requestHeaders.set("x-linked-page", "//evil.example");
    await expect(loadShellData()).rejects.toThrow(/REDIRECT:\/login$/);
  });

  it("returns a load error for any other failure instead of throwing", async () => {
    brainJson.mockRejectedValue(new Error("down"));
    const data = await loadShellData();
    expect(data.error).toMatch(/could not load/i);
    expect(data.identity).toBeNull();
  });

  it("loads the whole shell in one Brain call and carries the workspace names", async () => {
    brainJson.mockResolvedValue(shell(member));
    const data = await loadShellData();
    expect(brainJson.mock.calls.map((call) => call[0])).toEqual(["/shell"]);
    expect(data.identity).toEqual(member);
    expect(data.retrievalReady).toBe(true);
    expect(data.workspace).toEqual(workspace);
    // A Brain from before files in chats and the account menu says nothing of them.
    expect(data).toMatchObject({ chatFiles: false, connectedApps: null, canInvite: false });
    const said = { chatFiles: true, connectedApps: ["Claude"], canInvite: true };
    brainJson.mockResolvedValue({ ...shell(member), ...said });
    vi.resetModules();
    expect(await (await import("./shell-data")).loadShellData()).toMatchObject(said);
  });

  it("reads corpus status for an admin", async () => {
    brainJson.mockResolvedValue(shell(admin, corpus("ready", null)));
    const data = await loadShellData();
    expect(data.retrievalReady).toBe(false);
  });

  it("loadIdentity fails closed to null and still redirects an expired session", async () => {
    brainJson.mockRejectedValueOnce(new Error("down"));
    await expect(loadIdentity()).resolves.toBeNull();
    brainJson.mockRejectedValueOnce(new AppError("AUTH_REQUIRED", "Sign in.", false));
    await expect(loadIdentity()).rejects.toThrow("REDIRECT:/login");
  });

  it("resolves / for a member to chat", async () => {
    brainJson.mockResolvedValue(shell(member));
    await expect(loadHomeDestination()).resolves.toBe("/chat");
    expect(brainJson.mock.calls.map((call) => call[0])).toEqual(["/shell"]);
  });

  it("resolves / for an admin by corpus readiness", async () => {
    brainJson.mockResolvedValue(shell(admin, corpus("ready", null)));
    await expect(loadHomeDestination()).resolves.toBe("/admin/sources");
    brainJson.mockResolvedValue(shell(admin, corpus("active", "g1")));
    await expect(loadHomeDestination()).resolves.toBe("/chat");
  });
});
