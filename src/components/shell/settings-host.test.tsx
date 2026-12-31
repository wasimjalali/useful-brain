import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { SettingsHost } from "@/components/shell/settings-host";
import { admin, member } from "@/components/shell/test-support";

const signOutAction = vi.fn(async () => {});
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

vi.mock("@/app/actions", () => ({ signOutAction: () => signOutAction() }));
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

const adminData = {
  config: {
    answerModel: "@cf/deepseek-ai/deepseek-v4.1-flash-1214",
    embeddingModel: "@cf/baai/bge-m3",
    rerankerModel: "@cf/baai/bge-reranker-base",
    retrieval: "Hybrid, keyword and vector",
    passagesPerAnswer: 8,
    rerankFloor: 0.05,
    activeGeneration: "g-c305cf57",
    configVersion: "real-stack",
  },
  connectors: [{ id: "uploads", name: "Uploads", description: "Add files in Sources · 62 documents", status: "active" }],
  totalDocuments: 62,
};

beforeEach(() => {
  vi.clearAllMocks();
  loadConnectedAppsAction.mockResolvedValue({ ok: true, data: { access: null } });
  window.localStorage.clear();
  window.matchMedia = ((query: string) => ({
    matches: false,
    media: query,
    addEventListener: () => {},
    removeEventListener: () => {},
  })) as unknown as typeof window.matchMedia;
});

describe("SettingsHost", () => {
  it("never shows the total or admin sections to a member and never calls the admin endpoints", () => {
    render(<SettingsHost beforeSignOut={async () => {}} identity={member} onClose={vi.fn()} onSaveWorkspace={vi.fn()} onSignOutFailed={vi.fn()} />);
    expect(loadAdminSettingsAction).not.toHaveBeenCalled();
    expect(screen.queryByText("Admin")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Account" }));
    expect(screen.getByText("34")).toBeInTheDocument();
    expect(screen.queryByText(/ of \d+/)).toBeNull();
  });

  it("shows the saved time chats are kept, and refreshes the line under the chats", async () => {
    const wouldDelete = { 12: { chats: 0, requests: 0 }, 6: { chats: 0, requests: 0 }, 3: { chats: 0, requests: 0 } };
    loadAdminSettingsAction.mockResolvedValue({ ok: true, data: { ...adminData, chats: { months: 6, wouldDelete } } });
    setChatRetentionAction.mockResolvedValue({ ok: true, data: { months: 12, wouldDelete } });
    render(<SettingsHost beforeSignOut={async () => {}} identity={admin} initialSection="workspace" onClose={vi.fn()} onSaveWorkspace={vi.fn()} onSignOutFailed={vi.fn()} />);
    const choice = await screen.findByRole("combobox", { name: "Keep chats for" });
    expect(choice).toHaveTextContent("6 months");
    fireEvent.click(choice);
    await act(async () => {
      fireEvent.keyDown(screen.getByRole("option", { name: "12 months" }), { key: "Enter" });
    });
    expect(setChatRetentionAction).toHaveBeenCalledWith(12);
    expect(choice).toHaveTextContent("12 months");
    expect(refresh).toHaveBeenCalled();
  });

  it("opened at Connected apps, it shows Account scrolled to them, once", async () => {
    loadConnectedAppsAction.mockResolvedValue({ ok: true, data: { access: { url: "https://brain.brightwell.example/mcp", apps: [] } } });
    const scrolledTo: (string | null)[] = [];
    Element.prototype.scrollIntoView = function (this: Element) {
      scrolledTo.push(this.textContent);
    };
    render(<SettingsHost beforeSignOut={async () => {}} identity={member} initialSection="connected-apps" onClose={vi.fn()} onSaveWorkspace={vi.fn()} onSignOutFailed={vi.fn()} />);
    expect(screen.getByRole("heading", { name: "Account" })).toBeInTheDocument();
    await screen.findByText("Claude and ChatGPT");
    expect(scrolledTo).toEqual([expect.stringMatching(/^Claude and ChatGPT/)]);
    fireEvent.click(screen.getByRole("button", { name: "General" }));
    fireEvent.click(screen.getByRole("button", { name: "Account" }));
    await screen.findByText("Claude and ChatGPT");
    expect(scrolledTo).toHaveLength(1);
    Reflect.deleteProperty(Element.prototype, "scrollIntoView");
  });

  it("refreshes the account menu's Connected apps when one is disconnected", async () => {
    const app = { id: "cn-1", name: "Claude", host: "claude.ai", connectedAt: 1, lastUsedAt: Date.now() };
    const access = (apps: (typeof app)[]) => ({ ok: true, data: { access: { url: "https://brain.brightwell.example/mcp", apps } } });
    loadConnectedAppsAction.mockResolvedValue(access([app]));
    disconnectAppAction.mockResolvedValue(access([]));
    render(<SettingsHost beforeSignOut={async () => {}} identity={member} initialSection="account" onClose={vi.fn()} onSaveWorkspace={vi.fn()} onSignOutFailed={vi.fn()} />);
    fireEvent.click(await screen.findByRole("button", { name: "Disconnect Claude" }));
    await waitFor(() => expect(refresh).toHaveBeenCalledOnce());
  });

  it("changes the password of an account, and never offers it to the local operator, who has none", async () => {
    changePasswordAction.mockRejectedValueOnce(new Error("network down"));
    vi.spyOn(console, "error").mockImplementationOnce(() => {});
    const props = { beforeSignOut: async () => {}, onClose: vi.fn(), onSaveWorkspace: vi.fn(), onSignOutFailed: vi.fn() };
    const { unmount } = render(<SettingsHost {...props} identity={{ ...member, email: "maya.chen@brightwell.example" }} />);
    fireEvent.click(screen.getByRole("button", { name: "Account" }));
    fireEvent.click(screen.getByRole("button", { name: "Change password" }));
    fireEvent.change(screen.getByLabelText("Current password"), { target: { value: "correct horse battery" } });
    fireEvent.change(screen.getByLabelText("New password"), { target: { value: "a different long password" } });
    fireEvent.click(screen.getByRole("button", { name: "Save password" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("Couldn't save the change. Try again.");
    unmount();
    render(<SettingsHost {...props} identity={{ ...member, email: null }} />);
    fireEvent.click(screen.getByRole("button", { name: "Account" }));
    expect(screen.queryByRole("button", { name: "Change password" })).toBeNull();
  });

  it("offers Sign in when the admin data can't load because the session ended", async () => {
    loadAdminSettingsAction.mockResolvedValue({ ok: false, error: { code: "AUTH_REQUIRED", message: "Sign in to continue.", retryable: false } });
    await act(async () => {
      render(<SettingsHost beforeSignOut={async () => {}} identity={admin} onClose={vi.fn()} onSaveWorkspace={vi.fn()} onSignOutFailed={vi.fn()} />);
    });
    fireEvent.click(screen.getByRole("button", { name: "Model and retrieval" }));
    expect(screen.getByRole("alert")).toHaveTextContent("Your session has ended. Sign in to continue.");
    window.history.replaceState(null, "", "/library?settings=1");
    fireEvent.click(screen.getByRole("button", { name: "Sign in" }));
    expect(fullLoad).toHaveBeenCalledWith(`/login?${new URLSearchParams({ next: "/library?settings=1" })}`);
  });

  it("the page behind follows Files in chats at once, and only when the change was saved", async () => {
    const row = { id: "chat-files", name: "Files in chats", description: "People can add a file of their own to a chat", status: "off" };
    loadAdminSettingsAction.mockResolvedValue({ ok: true, data: { ...adminData, connectors: [row] } });
    setChatFilesAction.mockResolvedValueOnce({ ok: false, error: { code: "INTERNAL_ERROR", message: "Not saved.", retryable: true } });
    setChatFilesAction.mockResolvedValueOnce({ ok: true, data: { status: "on" } });
    await act(async () => {
      render(<SettingsHost beforeSignOut={async () => {}} identity={admin} onClose={vi.fn()} onSaveWorkspace={vi.fn()} onSignOutFailed={vi.fn()} />);
    });
    fireEvent.click(screen.getByRole("button", { name: "Workspace" }));
    const press = async () => {
      await waitFor(() => expect(screen.getByRole("switch", { name: "Files in chats" })).toBeEnabled());
      fireEvent.click(screen.getByRole("switch", { name: "Files in chats" }));
    };
    await press();
    await waitFor(() => expect(setChatFilesAction).toHaveBeenCalledTimes(1));
    expect(refresh).not.toHaveBeenCalled();
    await press();
    await waitFor(() => expect(refresh).toHaveBeenCalledOnce());
    expect(setChatFilesAction).toHaveBeenLastCalledWith("active");
  });

  it("the account menu follows Claude and ChatGPT at once", async () => {
    const row = { id: "connected-apps", name: "Claude and ChatGPT", description: "People connect their own account", status: "off" };
    loadAdminSettingsAction.mockResolvedValue({ ok: true, data: { ...adminData, connectors: [row] } });
    setConnectedAppsAction.mockResolvedValue({ ok: true, data: { status: "on" } });
    render(<SettingsHost beforeSignOut={async () => {}} identity={admin} initialSection="workspace" onClose={vi.fn()} onSaveWorkspace={vi.fn()} onSignOutFailed={vi.fn()} />);
    fireEvent.click(await screen.findByRole("switch", { name: "Claude and ChatGPT" }));
    await waitFor(() => expect(refresh).toHaveBeenCalledOnce());
  });

  it("offers Sign in when the session ended before a feature or Support desk was changed", async () => {
    const ended = { ok: false, error: { code: "AUTH_REQUIRED", message: "Sign in to continue.", retryable: false } };
    const connectors = [
      { id: "support-desk", name: "Support desk", description: "Creates tickets", status: "revoked" },
      { id: "chat-files", name: "Files in chats", description: "People can add a file of their own", status: "off" },
    ];
    loadAdminSettingsAction.mockResolvedValue({ ok: true, data: { ...adminData, connectors } });
    setChatFilesAction.mockResolvedValue(ended);
    setSupportDeskAction.mockResolvedValue(ended);
    await act(async () => {
      render(<SettingsHost beforeSignOut={async () => {}} identity={admin} onClose={vi.fn()} onSaveWorkspace={vi.fn()} onSignOutFailed={vi.fn()} />);
    });
    fireEvent.click(screen.getByRole("button", { name: "Workspace" }));
    await act(async () => void fireEvent.click(screen.getByRole("switch", { name: "Files in chats" })));
    expect(screen.getByRole("alert")).toHaveTextContent("Your session has ended. Sign in to continue.");
    expect(screen.getByRole("button", { name: "Sign in" })).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Connectors" }));
    await act(async () => void fireEvent.click(screen.getByRole("button", { name: "Restore" })));
    expect(screen.getByRole("button", { name: "Sign in" })).toBeInTheDocument();
  });

  it("shows an admin the total and the live config", async () => {
    loadAdminSettingsAction.mockResolvedValue({ ok: true, data: adminData });
    await act(async () => {
      render(<SettingsHost beforeSignOut={async () => {}} identity={admin} onClose={vi.fn()} onSaveWorkspace={vi.fn()} onSignOutFailed={vi.fn()} />);
    });
    fireEvent.click(screen.getByRole("button", { name: "Account" }));
    expect(screen.getByText("34 of 62")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Model and retrieval" }));
    expect(screen.getByText("@cf/baai/bge-m3")).toBeInTheDocument();
    expect(screen.getByText("g-c305cf57")).toBeInTheDocument();
  });

  it("shows Support desk revoked once Brain accepts the revoke, and keeps it connected when Brain refuses", async () => {
    const desk = { id: "support-desk", name: "Support desk", description: "Creates tickets", status: "connected" };
    loadAdminSettingsAction.mockResolvedValue({ ok: true, data: { ...adminData, connectors: [desk] } });
    setSupportDeskAction.mockResolvedValueOnce({
      ok: false,
      error: { code: "FORBIDDEN", message: "You cannot access that resource.", retryable: false },
    });
    setSupportDeskAction.mockResolvedValueOnce({ ok: true, data: { status: "revoked" } });
    await act(async () => {
      render(<SettingsHost beforeSignOut={async () => {}} identity={admin} onClose={vi.fn()} onSaveWorkspace={vi.fn()} onSignOutFailed={vi.fn()} />);
    });
    fireEvent.click(screen.getByRole("button", { name: "Connectors" }));
    for (let attempt = 0; attempt < 2; attempt += 1) {
      fireEvent.click(screen.getByRole("button", { name: "Revoke" }));
      await act(async () => {
        fireEvent.click(screen.getByRole("button", { name: "Revoke Support desk" }));
      });
      if (attempt === 0) {
        expect(screen.getByRole("alert")).toHaveTextContent("You cannot access that resource.");
        expect(screen.getByText("Connected")).toBeInTheDocument();
      }
    }
    expect(setSupportDeskAction.mock.calls).toEqual([["revoked"], ["revoked"]]);
    expect(screen.getByText("Revoked")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Restore" })).toBeInTheDocument();
  });

  it("says so when the admin config fails to load", async () => {
    loadAdminSettingsAction.mockResolvedValue({
      ok: false,
      error: { code: "INTERNAL_ERROR", message: "Couldn't load settings.", retryable: true },
    });
    await act(async () => {
      render(<SettingsHost beforeSignOut={async () => {}} identity={admin} onClose={vi.fn()} onSaveWorkspace={vi.fn()} onSignOutFailed={vi.fn()} />);
    });
    expect(screen.queryByRole("alert")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Model and retrieval" }));
    expect(screen.getByRole("alert")).toHaveTextContent("Couldn't load settings.");
    fireEvent.click(screen.getByRole("button", { name: "Connectors" }));
    expect(screen.getByRole("alert")).toHaveTextContent("Couldn't load settings.");
  });

  it("shows an error with Retry instead of loading forever when the load call itself rejects", async () => {
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    loadAdminSettingsAction.mockRejectedValueOnce(new Error("network down"));
    loadAdminSettingsAction.mockResolvedValueOnce({ ok: true, data: adminData });
    await act(async () => {
      render(<SettingsHost beforeSignOut={async () => {}} identity={admin} onClose={vi.fn()} onSaveWorkspace={vi.fn()} onSignOutFailed={vi.fn()} />);
    });
    fireEvent.click(screen.getByRole("button", { name: "Model and retrieval" }));
    expect(screen.queryByText("Loading settings")).toBeNull();
    expect(screen.getByRole("alert")).toHaveTextContent("Couldn't load the settings. Try again.");
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Retry" }));
    });
    expect(screen.getByText("g-c305cf57")).toBeInTheDocument();
  });

  it("opens at full size at once, with skeleton rows in the admin sections until their data arrives", async () => {
    let resolve: (value: unknown) => void = () => {};
    loadAdminSettingsAction.mockReturnValue(new Promise((done) => (resolve = done)));
    render(<SettingsHost beforeSignOut={async () => {}} identity={admin} onClose={vi.fn()} onSaveWorkspace={vi.fn()} onSignOutFailed={vi.fn()} />);
    expect(screen.getByRole("navigation", { name: "Settings sections" })).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Model and retrieval" }));
    expect(screen.getByRole("status")).toHaveTextContent("Loading settings");
    expect(document.querySelectorAll("[data-settings-skeleton]")).toHaveLength(2);
    await act(async () => resolve({ ok: true, data: adminData }));
    expect(screen.queryByRole("status")).toBeNull();
    expect(screen.getByText("g-c305cf57")).toBeInTheDocument();
  });

  it("reads the admin data again on Retry, and offers no Retry when asking again can't help", async () => {
    loadAdminSettingsAction.mockResolvedValueOnce({
      ok: false,
      error: { code: "INTERNAL_ERROR", message: "Couldn't load settings.", retryable: true },
    });
    loadAdminSettingsAction.mockResolvedValueOnce({ ok: true, data: adminData });
    await act(async () => {
      render(<SettingsHost beforeSignOut={async () => {}} identity={admin} onClose={vi.fn()} onSaveWorkspace={vi.fn()} onSignOutFailed={vi.fn()} />);
    });
    fireEvent.click(screen.getByRole("button", { name: "Connectors" }));
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Retry" }));
    });
    expect(loadAdminSettingsAction).toHaveBeenCalledTimes(2);
    expect(screen.getByText("Uploads")).toBeInTheDocument();
  });

  it("shows a refusal without Retry", async () => {
    loadAdminSettingsAction.mockResolvedValue({
      ok: false,
      error: { code: "FORBIDDEN", message: "You cannot access that resource.", retryable: false },
    });
    await act(async () => {
      render(<SettingsHost beforeSignOut={async () => {}} identity={admin} onClose={vi.fn()} onSaveWorkspace={vi.fn()} onSignOutFailed={vi.fn()} />);
    });
    fireEvent.click(screen.getByRole("button", { name: "Connectors" }));
    expect(screen.getByRole("alert")).toHaveTextContent("You cannot access that resource.");
    expect(screen.queryByRole("button", { name: "Retry" })).toBeNull();
  });

  it("keeps General, Account and Sign out working when the admin config fails", async () => {
    loadAdminSettingsAction.mockResolvedValue({
      ok: false,
      error: { code: "INTERNAL_ERROR", message: "Couldn't load settings.", retryable: true },
    });
    await act(async () => {
      render(<SettingsHost beforeSignOut={async () => {}} identity={admin} onClose={vi.fn()} onSaveWorkspace={vi.fn()} onSignOutFailed={vi.fn()} />);
    });
    expect(screen.getByRole("heading", { name: "General" })).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Account" }));
    fireEvent.click(screen.getByRole("button", { name: "Sign out" }));
    await waitFor(() => expect(signOutAction).toHaveBeenCalledOnce());
  });

  it("signs out through the existing logout action, then loads /login as a new document so nothing kept in this tab outlives the session", async () => {
    render(<SettingsHost beforeSignOut={async () => {}} identity={member} onClose={vi.fn()} onSaveWorkspace={vi.fn()} onSignOutFailed={vi.fn()} />);
    fireEvent.click(screen.getByRole("button", { name: "Account" }));
    fireEvent.click(screen.getByRole("button", { name: "Sign out" }));
    await waitFor(() => expect(signOutAction).toHaveBeenCalledOnce());
    await waitFor(() => expect(fullLoad).toHaveBeenCalledWith("/login"));
  });

  it("reports a sign-out that never reached the server, and stays on the page", async () => {
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    signOutAction.mockRejectedValueOnce(new Error("network down"));
    const onSignOutFailed = vi.fn();
    render(<SettingsHost beforeSignOut={async () => {}} identity={member} onClose={vi.fn()} onSaveWorkspace={vi.fn()} onSignOutFailed={onSignOutFailed} />);
    fireEvent.click(screen.getByRole("button", { name: "Account" }));
    fireEvent.click(screen.getByRole("button", { name: "Sign out" }));
    await waitFor(() => expect(onSignOutFailed).toHaveBeenCalledOnce());
    expect(fullLoad).not.toHaveBeenCalled();
  });
});
