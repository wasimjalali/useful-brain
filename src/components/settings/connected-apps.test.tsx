import { act, fireEvent, render, screen } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

const actions = vi.hoisted(() => ({ loadConnectedAppsAction: vi.fn(), disconnectAppAction: vi.fn() }));
vi.mock("@/app/settings-actions", () => actions);
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: vi.fn() }), usePathname: () => "/chat" }));

import { ConnectedApps } from "./connected-apps";

const URL_ = "https://brain.brightwell.example/mcp";
const app = (id: string, name: string) => ({ id, name, host: "claude.ai", connectedAt: 1, lastUsedAt: Date.now() - 2 * 3_600_000 });
const ready = (apps: ReturnType<typeof app>[]) => ({ ok: true, data: { access: { url: URL_, apps } } });
const failed = (message: string) => ({ ok: false, error: { code: "INTERNAL_ERROR", message, retryable: true } });
const open = () => act(async () => void render(<ConnectedApps />));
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
    expect(screen.queryByText("Claude")).toBeNull();
    expect(screen.getByText("ChatGPT")).toBeInTheDocument();
    expect(screen.queryByRole("alert")).toBeNull();
    expect(screen.getByRole("button", { name: "Copy link" })).toHaveFocus();
  });

  it("says it couldn't load, and Retry reads again", async () => {
    actions.loadConnectedAppsAction.mockResolvedValueOnce(failed("Couldn't load your connected apps. Try again."));
    actions.loadConnectedAppsAction.mockResolvedValueOnce(ready([]));
    await open();
    expect(screen.getByRole("alert")).toHaveTextContent("Couldn't load your connected apps.");
    await press("Retry");
    expect(screen.getByText(URL_)).toBeInTheDocument();
  });
});
