import { render, screen } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

const loadWorkspaceBranding = vi.hoisted(() => vi.fn());
vi.mock("@/app/shell-data", () => ({
  loadWorkspaceBranding: (...args: unknown[]) => loadWorkspaceBranding(...args),
}));
vi.mock("@opennextjs/cloudflare", () => ({ getCloudflareContext: async () => ({ env: {} }) }));
vi.mock("next/script", () => ({ default: () => null }));
vi.mock("next/navigation", async (importOriginal) => ({
  ...(await importOriginal<typeof import("next/navigation")>()),
}));

import LoginPage, { generateMetadata } from "./page";

beforeEach(() => {
  loadWorkspaceBranding.mockReset();
});

describe("LoginPage", () => {
  it("renders the form with the default names when the workspace read fails", async () => {
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    loadWorkspaceBranding.mockRejectedValue(new Error("Brain is down at 10.0.0.4"));
    render(await LoginPage({ searchParams: Promise.resolve({}) }));
    expect(screen.getByRole("heading", { name: "Sign in to Brightwell" })).toBeInTheDocument();
    expect(screen.getByLabelText("Useful Brain")).toHaveTextContent("Useful Brain");
    expect(screen.getByRole("button", { name: "Sign in" })).toBeInTheDocument();
    expect(log).toHaveBeenCalledTimes(1);
    expect(log.mock.calls[0]).toEqual(["workspace_branding_load_failed", "Error"]);
    expect(JSON.stringify(log.mock.calls)).not.toContain("10.0.0.4");
    log.mockRestore();
  });

  it("uses the default product name in the tab title when the workspace read fails", async () => {
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    loadWorkspaceBranding.mockRejectedValue(new Error("down"));
    await expect(generateMetadata()).resolves.toEqual({ title: "Useful Brain" });
    log.mockRestore();
  });

  it("shows the saved company and product names when the workspace read works", async () => {
    loadWorkspaceBranding.mockResolvedValue({ companyName: "Acme Corp", productName: "Acme Brain" });
    render(await LoginPage({ searchParams: Promise.resolve({}) }));
    expect(screen.getByRole("heading", { name: "Sign in to Acme Corp" })).toBeInTheDocument();
    expect(screen.getByLabelText("Acme Brain")).toHaveTextContent("Acme Brain");
    await expect(generateMetadata()).resolves.toEqual({ title: "Acme Brain" });
  });
});
