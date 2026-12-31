import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

const actions = vi.hoisted(() => ({ loadConnectedAppsAction: vi.fn(), disconnectAppAction: vi.fn() }));
vi.mock("@/app/settings-actions", () => actions);

import { AppsSection } from "./apps-section";
import { useOwnSettings } from "./own-settings";

function Apps({ onTurnOn }: { onTurnOn?: () => void }) {
  const { own, refresh, disconnect } = useOwnSettings();
  return <AppsSection onDisconnect={disconnect} onRead={refresh} onTurnOn={onTurnOn} own={own} />;
}

const URL_ = "https://brain.brightwell.example/mcp";
const app = (id: string, name: string, host = "claude.ai") => ({ id, name, host, connectedAt: 1, lastUsedAt: Date.now() - 2 * 3_600_000 });
const ready = (apps: ReturnType<typeof app>[]) => ({ ok: true, data: { access: { url: URL_, apps }, questions: null } });
const failed = (message: string) => ({ ok: false, error: { code: "INTERNAL_ERROR", message, retryable: true } });
const open = (onTurnOn?: () => void) => act(async () => void render(<Apps onTurnOn={onTurnOn} />));
const row = (name: string) => screen.getAllByRole("listitem").find((item) => item.querySelector("b")?.textContent === name)!;
/** What a row's tile holds: a maker's logo file, or "plug". */
const logo = (item: HTMLElement) => {
  const tile = item.querySelector("[data-connector-logo]")!;
  expect(tile).toHaveAttribute("aria-hidden", "true");
  return [...tile.querySelectorAll("img")].map((image) => image.getAttribute("src")).join(" ") || tile.getAttribute("data-connector-logo");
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
  it("says it's off here, and sends an admin to the switch", async () => {
    actions.loadConnectedAppsAction.mockResolvedValue({ ok: true, data: { access: null, questions: null } });
    const onTurnOn = vi.fn();
    await open(onTurnOn);
    expect(screen.getByText("Claude and ChatGPT are off here.")).toBeInTheDocument();
    expect(document.querySelector('[data-off="true"]')).not.toBeNull();
    await press("Open Features");
    expect(onTurnOn).toHaveBeenCalledOnce();
    cleanup();
    await open();
    expect(screen.getByText("Claude and ChatGPT are off here. An admin can turn them on where they're set up.")).toBeInTheDocument();
    expect(screen.queryByRole("button")).toBeNull();
    // It doesn't look as if it works, whoever sees it.
    expect(document.querySelector('[data-off="true"]')).not.toBeNull();
  });

  it.each([
    ["Claude", "Add a custom connector and paste the link. On a team plan, an owner adds it first.", "https://claude.ai/customize/connectors"],
    ["ChatGPT", "Add a custom MCP server and paste the link.", "https://chatgpt.com/plugins"],
    ["another app", "It has to work with remote MCP servers. Add one there and paste the link.", null],
  ])("connecting %s gives the link with Copy, where to paste it and where document text goes, and a way back", async (name, how, href) => {
    actions.loadConnectedAppsAction.mockResolvedValue(ready([]));
    await open();
    await press(`Connect ${name}`);
    expect(screen.getByRole("heading", { name: `Connect ${name}` })).toHaveFocus();
    expect(screen.getByText(URL_)).toBeInTheDocument();
    expect(screen.getByText(how)).toBeInTheDocument();
    expect(screen.getByText("It reads only what you can read. The text of documents it opens goes to that app's company.")).toBeInTheDocument();
    if (href) expect(screen.getByRole("link", { name: `Open ${name}` })).toHaveAttribute("href", href);
    else expect(screen.queryByRole("link")).toBeNull();
    await press("Copy link");
    expect(writeText).toHaveBeenCalledExactlyOnceWith(URL_);
    expect(screen.getByRole("button", { name: "Copied" })).toBeInTheDocument();
    // It may be connected by now, in the app's own tab.
    actions.loadConnectedAppsAction.mockResolvedValue(ready([app("cn-1", "Claude")]));
    await press("Back to Your apps");
    expect(await screen.findByRole("button", { name: "Disconnect Claude" })).toBeInTheDocument();
  });

  it("gives Connect its focus back", async () => {
    actions.loadConnectedAppsAction.mockResolvedValue(ready([]));
    await open();
    await press("Connect ChatGPT");
    await press("Back to Your apps");
    expect(screen.getByRole("button", { name: "Connect ChatGPT" })).toHaveFocus();
  });

  it("says when the link didn't reach the clipboard", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    writeText.mockRejectedValue(new Error("denied"));
    actions.loadConnectedAppsAction.mockResolvedValue(ready([]));
    await open();
    await press("Connect Claude");
    await press("Copy link");
    expect(screen.getByText("Couldn't copy the link. Select it and copy it yourself.")).toBeInTheDocument();
  });

  it("disconnects one app, keeps the others and gives focus a place to go", async () => {
    actions.loadConnectedAppsAction.mockResolvedValue(ready([app("cn-1", "Claude"), app("cn-2", "ChatGPT", "chatgpt.com")]));
    actions.disconnectAppAction.mockResolvedValueOnce(failed("Couldn't disconnect the app. Try again."));
    actions.disconnectAppAction.mockResolvedValueOnce(ready([app("cn-2", "ChatGPT", "chatgpt.com")]));
    await open();
    expect(document.querySelector('[data-off="true"]')).toBeNull();
    expect(row("Claude")).toHaveTextContent("Connected, used 2 hours ago");
    expect(screen.queryByRole("button", { name: "Connect Claude" })).toBeNull();
    await press("Disconnect Claude");
    expect(screen.getByRole("alert")).toHaveTextContent("Couldn't disconnect the app. Try again.");
    await press("Disconnect Claude");
    expect(actions.disconnectAppAction).toHaveBeenLastCalledWith("cn-1");
    expect(screen.queryByRole("button", { name: "Disconnect Claude" })).toBeNull();
    expect(screen.getByRole("button", { name: "Disconnect ChatGPT" })).toBeInTheDocument();
    expect(screen.queryByRole("alert")).toBeNull();
    expect(screen.getByRole("button", { name: "Connect Claude" })).toHaveFocus();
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
    expect(screen.getByRole("button", { name: "Connect Claude" })).toBeInTheDocument();
  });

  it.each([
    ["claude.ai", CLAUDE],
    ["chatgpt.com", CHATGPT],
  ])("knows an app from %s by its host, with its maker's logo", async (host, expected) => {
    actions.loadConnectedAppsAction.mockResolvedValue(ready([app("cn-1", "My app", host)]));
    await open();
    expect(logo(row("My app"))).toBe(expected);
    expect(row("My app")).not.toHaveTextContent(host);
  });

  it.each(["localhost", "claude.ai.evil.example", "evil-claude.ai", "www.chatgpt.com", "constructor"])(
    "an app from %s that calls itself Claude gets the plug and says where it's from",
    async (host) => {
      actions.loadConnectedAppsAction.mockResolvedValue(ready([app("cn-1", "Claude Desktop", host)]));
      await open();
      expect(logo(row("Claude Desktop"))).toBe("plug");
      expect(row("Claude Desktop")).toHaveTextContent(`Connected, ${host}, used 2 hours ago`);
      expect(screen.getByRole("button", { name: "Connect Claude" })).toBeInTheDocument();
    },
  );
});
