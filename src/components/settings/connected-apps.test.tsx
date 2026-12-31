import { act, fireEvent, render, screen } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

const actions = vi.hoisted(() => ({ loadConnectedAppsAction: vi.fn(), disconnectAppAction: vi.fn() }));
vi.mock("@/app/settings-actions", () => actions);
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: vi.fn() }), usePathname: () => "/chat" }));

import { ConnectedApps } from "./connected-apps";

const URL_ = "https://brain.brightwell.example/mcp";
const app = (id: string, name: string, host = "claude.ai") => ({ id, name, host, connectedAt: 1, lastUsedAt: Date.now() - 2 * 3_600_000 });
const ready = (apps: ReturnType<typeof app>[]) => ({ ok: true, data: { access: { url: URL_, apps } } });
const failed = (message: string) => ({ ok: false, error: { code: "INTERNAL_ERROR", message, retryable: true } });
const open = () => act(async () => void render(<ConnectedApps />));
/** What a row's tile holds: a maker's logo file, or "plug". Titles repeat, so rows are found by their description. */
const logo = (description: string) => {
  const tile = screen.getByText(description).closest('[role="listitem"]')?.querySelector("[data-connector-logo]");
  expect(tile).toHaveAttribute("aria-hidden", "true");
  return [...tile!.querySelectorAll("img")].map((image) => image.getAttribute("src")).join(" ") || tile!.getAttribute("data-connector-logo");
};
const CLAUDE = "/brand/claude-spark.svg";
const CHATGPT = "/brand/openai-blossom-black.svg /brand/openai-blossom-white.svg";
const press = (name: string) => act(async () => void fireEvent.click(screen.getByRole("button", { name })));
const writeText = vi.fn();

beforeEach(() => {
  actions.loadConnectedAppsAction.mockReset();
  actions.disconnectAppAction.mockReset();
  writeText.mockReset().mockResolvedValue(undefined);
  Object.defineProperty(navigator, "clipboard", { configurable: true, value: { writeText } });
});

describe("a person's connected apps", () => {
  it("shows nothing while an admin has it off", async () => {
    actions.loadConnectedAppsAction.mockResolvedValue({ ok: true, data: { access: null } });
    await open();
    expect(document.body.textContent).toBe("");
  });

  it("gives the link with Copy, where to paste it and where document text goes", async () => {
    actions.loadConnectedAppsAction.mockResolvedValue(ready([]));
    await open();
    expect(screen.getByText(URL_)).toBeInTheDocument();
    expect(screen.getByText(/The text of documents they open goes to that app's company/)).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Open Claude" })).toHaveAttribute("href", "https://claude.ai/customize/connectors");
    expect(screen.getByRole("link", { name: "Open ChatGPT" })).toHaveAttribute("href", "https://chatgpt.com/plugins");
    expect(screen.queryByText("Your connected apps")).toBeNull();
    await press("Copy link");
    expect(writeText).toHaveBeenCalledExactlyOnceWith(URL_);
    expect(screen.getByRole("button", { name: "Copied" })).toBeInTheDocument();
  });

  it("says when the link didn't reach the clipboard", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    writeText.mockRejectedValue(new Error("denied"));
    actions.loadConnectedAppsAction.mockResolvedValue(ready([]));
    await open();
    await press("Copy link");
    expect(screen.getByText("Couldn't copy the link. Select it and copy it yourself.")).toBeInTheDocument();
  });

  it("disconnects one app, keeps the others and gives focus a place to go", async () => {
    actions.loadConnectedAppsAction.mockResolvedValue(ready([app("cn-1", "Claude"), app("cn-2", "ChatGPT")]));
    actions.disconnectAppAction.mockResolvedValueOnce(failed("Couldn't disconnect the app. Try again."));
    actions.disconnectAppAction.mockResolvedValueOnce(ready([app("cn-2", "ChatGPT")]));
    await open();
    expect(screen.getAllByText("claude.ai · Used 2 hours ago")).toHaveLength(2);
    await press("Disconnect Claude");
    expect(screen.getByRole("alert")).toHaveTextContent("Couldn't disconnect the app. Try again.");
    await press("Disconnect Claude");
    expect(actions.disconnectAppAction).toHaveBeenLastCalledWith("cn-1");
    expect(screen.queryByRole("button", { name: "Disconnect Claude" })).toBeNull();
    expect(screen.getByRole("button", { name: "Disconnect ChatGPT" })).toBeInTheDocument();
    expect(screen.queryByRole("alert")).toBeNull();
    expect(screen.getByRole("button", { name: "Copy link" })).toHaveFocus();
  });

  it("offers Sign in when the session ended", async () => {
    actions.loadConnectedAppsAction.mockResolvedValue({ ok: false, error: { code: "AUTH_REQUIRED", message: "Sign in to continue.", retryable: false } });
    await open();
    expect(screen.getByRole("alert")).toHaveTextContent("Your session has ended.");
    expect(screen.getByRole("button", { name: "Sign in" })).toBeInTheDocument();
  });

  it("offers Sign in when the session ended before Disconnect", async () => {
    actions.loadConnectedAppsAction.mockResolvedValue(ready([app("cn-1", "Claude")]));
    actions.disconnectAppAction.mockResolvedValue({ ok: false, error: { code: "AUTH_REQUIRED", message: "Sign in to continue.", retryable: false } });
    await open();
    await press("Disconnect Claude");
    expect(screen.getByRole("alert")).toHaveTextContent("Your session has ended.");
    expect(screen.getByRole("button", { name: "Sign in" })).toBeInTheDocument();
  });

  it("says it couldn't load, and Retry reads again", async () => {
    actions.loadConnectedAppsAction.mockResolvedValueOnce(failed("Couldn't load your connected apps. Try again."));
    actions.loadConnectedAppsAction.mockResolvedValueOnce(ready([]));
    await open();
    expect(screen.getByRole("alert")).toHaveTextContent("Couldn't load your connected apps.");
    await press("Retry");
    expect(screen.getByText(URL_)).toBeInTheDocument();
  });

  it("shows each maker's logo beside where to paste the link, and a link icon on the link", async () => {
    actions.loadConnectedAppsAction.mockResolvedValue(ready([]));
    await open();
    expect(screen.getByText("Claude", { exact: true })).toBeInTheDocument();
    expect(screen.getByText("ChatGPT", { exact: true })).toBeInTheDocument();
    expect(logo("Add a custom connector and paste the link. On a team plan, an owner adds it first.")).toBe(CLAUDE);
    expect(logo("Add a custom MCP server and paste the link.")).toBe(CHATGPT);
    expect(logo(URL_)).toBe("link");
  });

  it.each([
    ["claude.ai", CLAUDE],
    ["chatgpt.com", CHATGPT],
    ["localhost", "plug"],
    ["claude.ai.evil.example", "plug"],
    ["evil-claude.ai", "plug"],
    ["www.chatgpt.com", "plug"],
    ["constructor", "plug"],
  ])("picks a connected app's logo by where it sent the person back (%s), never by its name", async (host, expected) => {
    actions.loadConnectedAppsAction.mockResolvedValue(ready([app("cn-1", "Claude", host)]));
    await open();
    expect(logo(`${host} · Used 2 hours ago`)).toBe(expected);
  });
});
