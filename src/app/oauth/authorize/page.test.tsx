import { act, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { ConnectRequest } from "@/lib/contracts/connected-apps";
import { AppError } from "@/lib/rag/app-errors";
import { DEFAULT_WORKSPACE_BRANDING } from "@/lib/workspace-branding";

const brainJson = vi.hoisted(() => vi.fn());
const fullLoad = vi.hoisted(() => vi.fn());
vi.mock("@/lib/cf/brain-client", () => ({ brainJson }));
vi.mock("@/lib/full-load", () => ({ fullLoad }));
vi.mock("@/app/shell-data", () => ({ loadWorkspaceBranding: async () => DEFAULT_WORKSPACE_BRANDING }));
vi.mock("next/navigation", async (original) => ({
  ...(await original<typeof import("next/navigation")>()),
  redirect: (to: string) => {
    throw new Error(`redirect ${to}`);
  },
}));

import ConnectAppPage, { generateMetadata } from "./page";

const REQUEST: ConnectRequest = {
  accountId: "member-maya",
  account: "maya.chen@brightwell.example",
  name: "Claude",
  publisher: "claude.ai",
  redirectHost: "claude.ai",
  local: false,
};
const SEARCH = { client_id: "c", resource: ["one", "two"], state: "a b&c" };
const QUERY = "client_id=c&resource=one&resource=two&state=a+b%26c";

const open = async () => render(await ConnectAppPage({ searchParams: Promise.resolve(SEARCH) }));
const answers = (response: () => Response | Promise<Response>) => {
  const sent = vi.fn<typeof fetch>(async () => response());
  vi.stubGlobal("fetch", sent);
  return sent;
};
const press = (name: string) => act(async () => void fireEvent.click(screen.getByRole("button", { name })));

beforeEach(() => {
  fullLoad.mockReset();
  brainJson.mockReset().mockResolvedValue(REQUEST);
});
afterEach(() => vi.unstubAllGlobals());

describe("the page that asks to connect an app", () => {
  it("names the app, where it goes, whose account it is and where document text goes, and does nothing by itself", async () => {
    const sent = answers(() => Response.json({}));
    await open();
    expect(brainJson).toHaveBeenCalledExactlyOnceWith("/connected-apps/consent", { json: { query: QUERY } });
    const facts = screen.getAllByRole("listitem").map((item) => item.textContent);
    expect(facts.slice(0, 3)).toEqual([
      "AppClaudePublished by claude.ai",
      "Sends you back toclaude.ai",
      "Your accountmaya.chen@brightwell.example",
    ]);
    expect(screen.getByText("The text of documents it opens goes to the company that makes the app.")).toBeInTheDocument();
    expect(sent).not.toHaveBeenCalled();
    // The address holds the app's request, so it isn't sent on to the next site.
    expect((await generateMetadata()).referrer).toBe("no-referrer");
  });

  it("warns about a name nobody checked and an app on this computer, and shows markup as text", async () => {
    brainJson.mockResolvedValue({ ...REQUEST, name: "<b>Claude</b>", publisher: null, redirectHost: "localhost:4711", local: true });
    await open();
    expect(screen.getByText("<b>Claude</b>")).toBeInTheDocument();
    expect(screen.getByText("The app chose this name. We can't check it.")).toBeInTheDocument();
    expect(screen.getByText("An app on this computer. Connect only if you just started it.")).toBeInTheDocument();
  });

  it.each([
    ["Connect app", true],
    ["Cancel", false],
  ])("%s sends the shown account's answer, then goes where Brain says", async (button, approve) => {
    const sent = answers(() => Response.json({ redirectTo: "https://claude.ai/cb?x=1" }));
    await open();
    await press(button);
    const [url, init] = sent.mock.calls[0];
    expect(url).toBe("/api/connected-apps/decision");
    expect(JSON.parse(String(init?.body))).toEqual({ query: QUERY, accountId: "member-maya", approve });
    expect(fullLoad).toHaveBeenCalledExactlyOnceWith("https://claude.ai/cb?x=1");
    expect(screen.getByRole("button", { name: "Cancel" })).toBeDisabled();
  });

  it("says why it didn't connect and lets them try again", async () => {
    answers(() => Response.json({}, { status: 403 }));
    await open();
    await press("Connect app");
    expect(screen.getByRole("alert")).toHaveTextContent("This page is for another account. Reload it to see yours.");
    vi.spyOn(console, "error").mockImplementation(() => {});
    answers(() => Promise.reject(new Error("offline")));
    await press("Connect app");
    expect(screen.getByRole("alert")).toHaveTextContent("Couldn't connect the app. Try again.");
    expect(screen.getByRole("button", { name: "Connect app" })).toBeEnabled();
    expect(fullLoad).not.toHaveBeenCalled();
  });

  it("signs a signed-out person in first, then comes back to the same request", async () => {
    brainJson.mockRejectedValue(new AppError("AUTH_REQUIRED", "Sign in to continue.", false));
    await expect(open()).rejects.toThrow(`redirect /login?${new URLSearchParams({ next: `/oauth/authorize?${QUERY}` })}`);
  });

  it.each([
    ["VALIDATION_FAILED", "This connection request isn't valid"],
    ["NOT_FOUND", "Connecting apps is turned off"],
    ["FORBIDDEN", "Connecting apps is turned off"],
    ["PROVIDER_TEMPORARY", "We couldn't check this request"],
  ] as const)("on %s it says so and offers no way on", async (code, title) => {
    brainJson.mockRejectedValue(new AppError(code, "no", false));
    await open();
    expect(screen.getByRole("heading", { level: 1, name: title })).toBeInTheDocument();
    expect(screen.queryByRole("button")).toBeNull();
    expect(screen.queryByRole("link", { name: /claude/i })).toBeNull();
  });
});
