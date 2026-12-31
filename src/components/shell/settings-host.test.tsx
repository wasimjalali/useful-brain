import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import type { ComponentProps } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { SettingsHost } from "@/components/shell/settings-host";
import { admin, member } from "@/components/shell/test-support";
import type { ConnectedAppsResponse } from "@/lib/contracts/connected-apps";
import type { AdminSettings } from "@/lib/contracts/settings-view";

const fullLoad = vi.hoisted(() => vi.fn());
vi.mock("@/lib/full-load", () => ({ fullLoad }));
const loadAdminSettingsAction = vi.fn();
const setSupportDeskAction = vi.fn();
const setConnectedAppsAction = vi.fn();
const setChatFilesAction = vi.fn();
const setChatRetentionAction = vi.fn();
const changePasswordAction = vi.fn();
const loadConnectedAppsAction = vi.fn();
const disconnectAppAction = vi.fn();
const refresh = vi.hoisted(() => vi.fn());
vi.mock("next/navigation", async (original) => ({ ...(await original<object>()), useRouter: () => ({ push: vi.fn(), replace: vi.fn(), refresh }) }));

vi.mock("@/app/settings-actions", () => ({
  loadAdminSettingsAction: () => loadAdminSettingsAction(),
  setSupportDeskAction: (status: string) => setSupportDeskAction(status),
  setConnectedAppsAction: (status: string) => setConnectedAppsAction(status),
  setChatFilesAction: (status: string) => setChatFilesAction(status),
  setChatRetentionAction: (months: unknown) => setChatRetentionAction(months),
  changePasswordAction: (change: unknown) => changePasswordAction(change),
  loadConnectedAppsAction: () => loadConnectedAppsAction(),
  disconnectAppAction: (id: string) => disconnectAppAction(id),
  loadGithubConnectorAction: vi.fn(),
  loadDriveConnectorAction: vi.fn(),
}));

const adminData: AdminSettings = {
  connectors: [
    { id: "uploads", status: "active" },
    { id: "chat-files", status: "off" },
    { id: "connected-apps", status: "on" },
    { id: "support-desk", status: "connected" },
  ],
  chats: null,
  answers: { model: "@cf/deepseek-ai/deepseek-v4.1-flash-1214", search: "hybrid", passages: 8 },
  documents: { total: 62, uploaded: 55 },
  people: 3,
};
const ended = { ok: false, error: { code: "AUTH_REQUIRED", message: "Sign in to continue.", retryable: false } };
const own = (over: Partial<ConnectedAppsResponse> = {}) => ({ ok: true, data: { access: null, questions: null, ...over } });

const props = { onClose: vi.fn(), onSaveWorkspace: vi.fn() };
/** Rendered, with what it read answered. */
const show = (over: Partial<ComponentProps<typeof SettingsHost>> = {}) =>
  act(async () => void render(<SettingsHost {...props} identity={admin} {...over} />));
const open = (name: string) => fireEvent.click(screen.getByRole("button", { name }));
const press = (role: "button" | "switch" | "radio", name: string) => act(async () => void fireEvent.click(screen.getByRole(role, { name })));

beforeEach(() => {
  vi.clearAllMocks();
  loadConnectedAppsAction.mockResolvedValue(own());
  loadAdminSettingsAction.mockResolvedValue({ ok: true, data: adminData });
  window.localStorage.clear();
  window.matchMedia = ((query: string) => ({
    matches: false,
    media: query,
    addEventListener: () => {},
    removeEventListener: () => {},
  })) as unknown as typeof window.matchMedia;
});

describe("SettingsHost", () => {
  it("never shows an admin's sections or totals to a member and never calls the admin endpoints", async () => {
    await show({ identity: member });
    expect(loadAdminSettingsAction).not.toHaveBeenCalled();
    expect(screen.queryByRole("button", { name: "Documents" })).toBeNull();
    open("Account");
    expect(document.querySelector(".ub-set-counts")).toHaveTextContent("34 documents you can read");
    expect(document.body).not.toHaveTextContent("62");
  });

  it("shows a person's questions today, and leaves them out where nothing limits them", async () => {
    loadConnectedAppsAction.mockResolvedValueOnce(own({ questions: { asked: 24, limit: 200 } }));
    await show({ identity: member, initialSection: "account" });
    expect(document.querySelector(".ub-set-ring")).toHaveTextContent("Questions you asked: 24 of 200 today");
    cleanup();
    await show({ identity: member, initialSection: "account" });
    expect(document.querySelector(".ub-set-ring")).toBeNull();
  });

  it("shows the saved time chats are kept, and refreshes the line under the chats", async () => {
    const wouldDelete = { 12: { chats: 0, requests: 0 }, 6: { chats: 0, requests: 0 }, 3: { chats: 0, requests: 0 } };
    loadAdminSettingsAction.mockResolvedValue({ ok: true, data: { ...adminData, chats: { months: 6, wouldDelete } } });
    setChatRetentionAction.mockResolvedValue({ ok: true, data: { months: 12, wouldDelete } });
    await show({ initialSection: "keep-chats" });
    expect(screen.getByRole("radio", { name: "6 months" })).toHaveAttribute("aria-checked", "true");
    await press("radio", "12 months");
    expect(setChatRetentionAction).toHaveBeenCalledWith(12);
    expect(screen.getByRole("radio", { name: "12 months" })).toHaveAttribute("aria-checked", "true");
    expect(refresh).toHaveBeenCalled();
  });

  it("refreshes the account menu's Connected apps when one is disconnected", async () => {
    const app = { id: "cn-1", name: "Claude", host: "claude.ai", connectedAt: 1, lastUsedAt: Date.now() };
    const access = (apps: (typeof app)[]) => own({ access: { url: "https://brain.brightwell.example/mcp", apps } });
    loadConnectedAppsAction.mockResolvedValue(access([app]));
    disconnectAppAction.mockResolvedValue(access([]));
    await show({ identity: member, initialSection: "apps" });
    await press("button", "Disconnect Claude");
    expect(refresh).toHaveBeenCalledOnce();
    expect(screen.getByRole("button", { name: "Connect Claude" })).toBeInTheDocument();
  });

  it("changes the password of an account, and never offers it to the local operator, who has none", async () => {
    changePasswordAction.mockRejectedValueOnce(new Error("network down"));
    vi.spyOn(console, "error").mockImplementationOnce(() => {});
    await show({ identity: { ...member, email: "maya.chen@brightwell.example" }, initialSection: "account" });
    open("Change password");
    fireEvent.change(screen.getByLabelText("Current password"), { target: { value: "correct horse battery" } });
    fireEvent.change(screen.getByLabelText("New password"), { target: { value: "a different long password" } });
    await press("button", "Save password");
    expect(screen.getByRole("alert")).toHaveTextContent("Couldn't save the change. Try again.");
    cleanup();
    await show({ identity: { ...member, email: null }, initialSection: "account" });
    expect(screen.queryByRole("button", { name: "Change password" })).toBeNull();
  });

  it("offers Sign in when the admin data can't load because the session ended", async () => {
    loadAdminSettingsAction.mockResolvedValue(ended);
    await show({ initialSection: "features" });
    expect(screen.getByRole("alert")).toHaveTextContent("Your session has ended. Sign in to continue.");
    window.history.replaceState(null, "", "/library?settings=1");
    open("Sign in");
    expect(fullLoad).toHaveBeenCalledWith(`/login?${new URLSearchParams({ next: "/library?settings=1" })}`);
  });

  it("the page behind follows files in chats at once, and only when the change was saved", async () => {
    setChatFilesAction.mockResolvedValueOnce({ ok: false, error: { code: "INTERNAL_ERROR", message: "Not saved.", retryable: true } });
    setChatFilesAction.mockResolvedValueOnce({ ok: true, data: { status: "on" } });
    await show({ initialSection: "features" });
    await press("switch", "Add files to a chat");
    expect(screen.getByRole("alert")).toHaveTextContent("Not saved.");
    expect(refresh).not.toHaveBeenCalled();
    await press("switch", "Add files to a chat");
    expect(refresh).toHaveBeenCalledOnce();
    expect(setChatFilesAction).toHaveBeenLastCalledWith("active");
    expect(screen.getByRole("switch", { name: "Add files to a chat" })).toBeChecked();
  });

  it("turning Claude and ChatGPT off shows in Your apps and the account menu at once", async () => {
    loadConnectedAppsAction.mockResolvedValueOnce(own({ access: { url: "https://brain.brightwell.example/mcp", apps: [] } }));
    setConnectedAppsAction.mockResolvedValue({ ok: true, data: { status: "off" } });
    await show({ initialSection: "features" });
    await press("switch", "Use Claude and ChatGPT");
    await press("button", "Turn off access");
    expect(setConnectedAppsAction).toHaveBeenCalledExactlyOnceWith("revoked");
    expect(refresh).toHaveBeenCalledOnce();
    open("Your apps");
    expect(screen.getByText("Claude and ChatGPT are off here.")).toBeInTheDocument();
  });

  it("turns support tickets off once Brain accepts it, and keeps them on when Brain refuses", async () => {
    setSupportDeskAction.mockResolvedValueOnce({ ok: false, error: { code: "FORBIDDEN", message: "You cannot access that resource.", retryable: false } });
    setSupportDeskAction.mockResolvedValueOnce({ ok: true, data: { status: "revoked" } });
    await show({ initialSection: "features" });
    const tickets = () => screen.getByRole("switch", { name: "Send support tickets" });
    await press("switch", "Send support tickets");
    await press("button", "Turn off tickets");
    expect(screen.getByRole("alert")).toHaveTextContent("You cannot access that resource.");
    expect(tickets()).toBeChecked();
    await press("switch", "Send support tickets");
    await press("button", "Turn off tickets");
    expect(setSupportDeskAction.mock.calls).toEqual([["revoked"], ["revoked"]]);
    expect(tickets()).not.toBeChecked();
  });

  it("offers Sign in when the session ended before a feature was changed", async () => {
    setChatFilesAction.mockResolvedValue(ended);
    await show({ initialSection: "features" });
    await press("switch", "Add files to a chat");
    expect(screen.getByRole("alert")).toHaveTextContent("Your session has ended. Sign in to continue.");
    expect(screen.getByRole("button", { name: "Sign in" })).toBeInTheDocument();
  });

  it("opens at once, an admin's sections filling in when their data arrives", async () => {
    let resolve: (value: unknown) => void = () => {};
    loadAdminSettingsAction.mockReturnValue(new Promise((done) => (resolve = done)));
    await show({ initialSection: "documents" });
    expect(screen.getByRole("status")).toHaveTextContent("Loading settings");
    await act(async () => resolve({ ok: true, data: adminData }));
    expect(screen.queryByText("Loading settings")).toBeNull();
    expect(document.querySelector(".ub-set-library")).toHaveTextContent("62 documents");
  });

  it.each([
    ["Brain answers with an error", () => loadAdminSettingsAction.mockResolvedValueOnce({ ok: false, error: { code: "INTERNAL_ERROR", message: "Couldn't load settings.", retryable: true } }), "Couldn't load settings."],
    ["the call itself rejects", () => loadAdminSettingsAction.mockRejectedValueOnce(new Error("network down")), "Couldn't load the settings. Try again."],
  ])("when %s it says so in an admin's sections alone, and Retry reads again", async (_, fail, says) => {
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    fail();
    await show();
    for (const name of ["Look", "Account", "Names"]) {
      open(name);
      expect(screen.queryByRole("alert"), name).toBeNull();
    }
    open("Documents");
    expect(screen.getByRole("alert")).toHaveTextContent(says);
    await press("button", "Retry");
    expect(loadAdminSettingsAction).toHaveBeenCalledTimes(2);
    expect(screen.getByText("Uploads")).toBeInTheDocument();
  });

  it("shows a refusal without Retry", async () => {
    loadAdminSettingsAction.mockResolvedValue({ ok: false, error: { code: "FORBIDDEN", message: "You cannot access that resource.", retryable: false } });
    await show({ initialSection: "documents" });
    expect(screen.getByRole("alert")).toHaveTextContent("You cannot access that resource.");
    expect(screen.queryByRole("button", { name: "Retry" })).toBeNull();
  });
});
