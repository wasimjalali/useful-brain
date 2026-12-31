import { render, screen } from "@testing-library/react";
import type { ReactElement } from "react";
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
    expect(screen.getByRole("heading", { name: "Sign in to Useful Brain" })).toBeInTheDocument();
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

  it("sends the form back to a page of the app, and home for any other address", async () => {
    loadWorkspaceBranding.mockResolvedValue({ companyName: "Acme Corp", productName: "Acme Brain" });
    const returnTo = async (next: string | string[]) => {
      const page = await LoginPage({ searchParams: Promise.resolve({ next }) });
      return (page as ReactElement<{ returnTo: string }>).props.returnTo;
    };
    expect(await returnTo("/chat?doc=doc-1")).toBe("/chat?doc=doc-1");
    expect(await returnTo("/library?doc=doc-1")).toBe("/library?doc=doc-1");
    expect(await returnTo("//evil.example/chat?doc=doc-1")).toBe("/");
    expect(await returnTo(["/chat?doc=doc-1", "/chat?doc=doc-2"])).toBe("/");
  });
});
