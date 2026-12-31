import { render, screen } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { RATE_LIMITED_MESSAGE } from "@/lib/auth/sign-in-guard";
import { DEFAULT_WORKSPACE_BRANDING } from "@/lib/workspace-branding";

import ResetPage, { generateMetadata } from "./page";

const brainFetch = vi.hoisted(() => vi.fn());
vi.mock("@/lib/cf/brain-client", () => ({ brainFetch }));
const limit = vi.fn();
vi.mock("@opennextjs/cloudflare", () => ({
  getCloudflareContext: async () => ({
    env: {
      TURNSTILE_SITE_KEY: "site-key",
      TURNSTILE_SECRET_KEY: "secret-key",
      TURNSTILE_HOSTNAMES: "brain-staging.usefulbuild.com",
      // Used up by wrong passwords from the same office.
      AUTH_IP_LIMIT: { limit: async () => ({ success: false }) },
      LINK_IP_LIMIT: { limit },
    },
  }),
}));
vi.mock("next/headers", () => ({ headers: async () => new Headers({ "cf-connecting-ip": "203.0.113.7" }) }));
vi.mock("next/script", () => ({ default: () => null }));
vi.mock("@/app/shell-data", () => ({ loadWorkspaceBranding: async () => DEFAULT_WORKSPACE_BRANDING }));

beforeEach(() => {
  brainFetch.mockReset();
  limit.mockReset().mockResolvedValue({ success: true });
});

async function open() {
  render(await ResetPage({ params: Promise.resolve({ token: "t0ken" }) }));
}

const form = () => screen.queryByRole("button", { name: "Save password" });

// What the check itself does in each case is the invite page's test: both pages share it.
describe("ResetPage", () => {
  it("shows the form for an open link, after counting the open against the links' own limit", async () => {
    brainFetch.mockResolvedValue(Response.json({ open: true, email: "ana@acme.test" }));
    await open();
    expect(form()).toBeInTheDocument();
    expect(screen.getByLabelText("Email")).toHaveValue("ana@acme.test");
    expect(limit).toHaveBeenCalledWith({ key: "link:203.0.113.7" });
    expect(brainFetch).toHaveBeenCalledWith("/auth/reset/check", { method: "POST", json: { token: "t0ken" } });
  });

  it("says a dead link is dead, in its own words", async () => {
    brainFetch.mockResolvedValue(Response.json({ open: false }));
    await open();
    expect(screen.getByRole("heading", { name: "This reset link is no longer valid" })).toBeInTheDocument();
    expect(screen.getByText("Ask your admin for a new one.")).toBeInTheDocument();
    expect(form()).toBeNull();
  });

  it("shows no form when Brain doesn't say whose account it is", async () => {
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    brainFetch.mockResolvedValue(Response.json({ open: true }));
    await open();
    expect(screen.getByRole("heading", { name: "We couldn't check this reset link" })).toBeInTheDocument();
    expect(form()).toBeNull();
    log.mockRestore();
  });

  it("says it's limited without asking Brain", async () => {
    limit.mockResolvedValue({ success: false });
    await open();
    expect(screen.getByText(RATE_LIMITED_MESSAGE)).toBeInTheDocument();
    expect(brainFetch).not.toHaveBeenCalled();
  });

  it("sends no referrer, so the link in the address goes nowhere", async () => {
    expect(await generateMetadata()).toMatchObject({ referrer: "no-referrer" });
  });
});
