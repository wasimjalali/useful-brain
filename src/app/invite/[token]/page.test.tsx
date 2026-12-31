import { render, screen } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { RATE_LIMITED_MESSAGE } from "@/lib/auth/sign-in-guard";
import { SAMPLE_WORKSPACE_BRANDING } from "@/lib/workspace-branding";

import InvitePage from "./page";

const brainFetch = vi.hoisted(() => vi.fn());
vi.mock("@/lib/cf/brain-client", () => ({ brainFetch }));
let env: Record<string, unknown> = {};
vi.mock("@opennextjs/cloudflare", () => ({ getCloudflareContext: async () => ({ env }) }));
vi.mock("next/headers", () => ({ headers: async () => new Headers({ "cf-connecting-ip": "203.0.113.7" }) }));
vi.mock("next/script", () => ({ default: () => null }));
const loadWorkspaceBranding = vi.hoisted(() => vi.fn());
vi.mock("@/app/shell-data", () => ({
  loadWorkspaceBranding: (...args: unknown[]) => loadWorkspaceBranding(...args),
}));
vi.mock("next/navigation", async (importOriginal) => ({
  ...(await importOriginal<typeof import("next/navigation")>()),
}));

const limit = vi.fn();

beforeEach(() => {
  brainFetch.mockReset();
  loadWorkspaceBranding.mockReset().mockResolvedValue(SAMPLE_WORKSPACE_BRANDING);
  limit.mockReset().mockResolvedValue({ success: true });
  env = {
    TURNSTILE_SITE_KEY: "site-key",
    TURNSTILE_SECRET_KEY: "secret-key",
    TURNSTILE_HOSTNAMES: "brain-staging.usefulbuild.com",
    // Used up by wrong passwords from the same office.
    AUTH_IP_LIMIT: { limit: async () => ({ success: false }) },
    LINK_IP_LIMIT: { limit },
  };
});

async function open() {
  render(await InvitePage({ params: Promise.resolve({ token: "t0ken" }) }));
}

const form = () => screen.queryByRole("button", { name: "Create account" });
const DEAD = "This invite link is no longer valid";

describe("InvitePage", () => {
  it("shows the form for an open invite, after counting the open against the links' own limit", async () => {
    brainFetch.mockResolvedValue(Response.json({ open: true }));
    await open();
    expect(form()).toBeInTheDocument();
    expect(limit).toHaveBeenCalledWith({ key: "link:203.0.113.7" });
    expect(brainFetch).toHaveBeenCalledWith("/auth/invite/check", { method: "POST", json: { token: "t0ken" } });
  });

  it("says a dead link is dead instead of showing the form", async () => {
    brainFetch.mockResolvedValue(Response.json({ open: false }));
    await open();
    expect(screen.getByRole("heading", { name: DEAD })).toBeInTheDocument();
    expect(screen.getByText("Ask your admin for a new one.")).toBeInTheDocument();
    expect(form()).toBeNull();
  });

  it("says it's limited without asking Brain or calling the link dead", async () => {
    limit.mockResolvedValue({ success: false });
    await open();
    expect(screen.getByText(RATE_LIMITED_MESSAGE)).toBeInTheDocument();
    expect(screen.queryByText(DEAD)).toBeNull();
    expect(form()).toBeNull();
    expect(brainFetch).not.toHaveBeenCalled();
  });

  it.each([
    ["Brain is unreachable", () => brainFetch.mockRejectedValue(new Error("down"))],
    ["Brain fails", () => brainFetch.mockResolvedValue(Response.json({ open: false }, { status: 500 }))],
    ["Brain's answer is unreadable", () => brainFetch.mockResolvedValue(Response.json({}))],
    ["the limiter fails", () => limit.mockRejectedValue(new Error("limiter"))],
  ])("says it couldn't check, not that the link is dead, when %s", async (_case, arrange) => {
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    arrange();
    await open();
    expect(screen.getByRole("heading", { name: "We couldn't check this invite link" })).toBeInTheDocument();
    expect(screen.queryByText(DEAD)).toBeNull();
    expect(form()).toBeNull();
    expect(log).toHaveBeenCalled();
    log.mockRestore();
  });

  it("says it couldn't check when both the link check and the workspace read fail", async () => {
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    brainFetch.mockRejectedValue(new Error("check down"));
    loadWorkspaceBranding.mockRejectedValue(new Error("branding down at 10.0.0.4 for t0ken"));
    await open();
    expect(screen.getByRole("heading", { name: "We couldn't check this invite link" })).toBeInTheDocument();
    expect(screen.queryByText(DEAD)).toBeNull();
    expect(form()).toBeNull();
    const brandingLog = log.mock.calls.find(([event]) => event === "workspace_branding_load_failed");
    expect(brandingLog).toEqual(["workspace_branding_load_failed", "Error"]);
    expect(JSON.stringify(brandingLog)).not.toContain("10.0.0.4");
    expect(JSON.stringify(brandingLog)).not.toContain("t0ken");
    log.mockRestore();
  });

  it("shows the default names on an open invite when the workspace read fails", async () => {
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    brainFetch.mockResolvedValue(Response.json({ open: true }));
    loadWorkspaceBranding.mockRejectedValue(new Error("down"));
    await open();
    expect(form()).toBeInTheDocument();
    expect(screen.getByLabelText("Useful Brain")).toHaveTextContent("Useful Brain");
    log.mockRestore();
  });

  it("still names the saved workspace when the read works", async () => {
    brainFetch.mockResolvedValue(Response.json({ open: true }));
    loadWorkspaceBranding.mockResolvedValue({ companyName: "Acme Corp", productName: "Acme Brain" });
    await open();
    expect(screen.getByLabelText("Acme Brain")).toHaveTextContent("Acme Brain");
    expect(screen.getByText("Acme Corp")).toBeInTheDocument();
  });
});
