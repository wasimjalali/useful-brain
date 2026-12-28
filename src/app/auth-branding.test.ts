import { beforeEach, describe, expect, it, vi } from "vitest";

const loadWorkspaceBranding = vi.hoisted(() => vi.fn());
vi.mock("@/app/shell-data", () => ({
  loadWorkspaceBranding: (...args: unknown[]) => loadWorkspaceBranding(...args),
}));
vi.mock("next/navigation", async (importOriginal) => ({
  ...(await importOriginal<typeof import("next/navigation")>()),
}));

import { redirect } from "next/navigation";

import { loadSignInBranding } from "./auth-branding";

beforeEach(() => {
  loadWorkspaceBranding.mockReset();
});

describe("loadSignInBranding", () => {
  it.each([
    ["a redirect", async () => redirect("/login")],
    ["dynamic rendering", async () => Promise.reject(Object.assign(new Error("dynamic"), { digest: "DYNAMIC_SERVER_USAGE" }))],
  ])("lets Next's %s error through instead of falling back", async (_case, fail) => {
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    loadWorkspaceBranding.mockImplementation(fail);
    await expect(loadSignInBranding()).rejects.toBeInstanceOf(Error);
    expect(log).not.toHaveBeenCalled();
    log.mockRestore();
  });
});
