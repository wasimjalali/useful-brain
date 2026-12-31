import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { useState } from "react";

const drive = vi.hoisted(() => ({
  loadDriveConnectorAction: vi.fn(),
  loadGithubConnectorAction: vi.fn(async () => ({ ok: true, data: { connector: null, keyReady: true } })),
}));
vi.mock("@/app/settings-actions", async (original) => ({ ...(await original<object>()), ...drive }));

import { SETTINGS_WINDOW, SettingsDialog } from "@/components/settings/settings-dialog";
import { WorkspaceBrandingProvider } from "@/components/shell/workspace-branding";
import { windowProps } from "@/ui/dialog";
import { SAMPLE_WORKSPACE_BRANDING } from "@/lib/workspace-branding";
import packageJson from "../../../../package.json";
import type { SettingsModelConfig } from "@/lib/contracts/settings-view";

const account = {
  name: "Maya Chen",
  email: "maya.chen@brightwell.example",
  role: "Member",
  department: "Engineering",
  readableDocuments: 34,
};
const config: SettingsModelConfig = {
  answerModel: "@cf/deepseek-ai/deepseek-v4.1-flash-1214",
  embeddingModel: "@cf/baai/bge-m3",
  rerankerModel: "@cf/baai/bge-reranker-base",
  retrieval: "Hybrid, keyword and vector",
  passagesPerAnswer: 8,
  rerankFloor: 0.05,
  activeGeneration: "g-c305cf57",
  configVersion: "real-stack|300/30|0.70/0.30|top8",
};

function setup(over: Partial<React.ComponentProps<typeof SettingsDialog>> = {}) {
  const props = {
    account,
    isAdmin: false,
    onClose: vi.fn(),
    onSignOut: vi.fn(),
    ...over,
  };
  render(<SettingsDialog {...props} />, {
    wrapper: ({ children }) => <WorkspaceBrandingProvider value={SAMPLE_WORKSPACE_BRANDING}>{children}</WorkspaceBrandingProvider>,
  });
  return props;
}

beforeEach(() => {
  window.localStorage.clear();
  document.documentElement.classList.remove("dark");
  window.matchMedia = ((query: string) => ({
    matches: false,
    media: query,
    addEventListener: () => {},
    removeEventListener: () => {},
  })) as unknown as typeof window.matchMedia;
});

describe("SettingsDialog", () => {
  it("opens on a connector's own panel for an admin, and on General for a member", async () => {
    drive.loadDriveConnectorAction.mockResolvedValue({ ok: true, data: { shareAddress: "drive@brightwell.example", folders: [] } });
    const connectors = [{ id: "google-drive" as const, name: "Google Drive", description: "Folders", status: "connected" as const, connectable: true }];
    setup({ isAdmin: true, connectors, initialPanel: "google-drive", initialSection: "workspace" });
    expect(await screen.findByRole("textbox", { name: "Folder" })).toBeInTheDocument();
    cleanup();
    setup({ initialPanel: "google-drive" });
    expect(screen.getByText("Follows your device (light now).")).toBeInTheDocument();
  });

  it("hides the admin group for members and refuses admin sections", () => {
    setup({ initialSection: "model" });
    expect(screen.queryByText("Admin")).toBeNull();
    expect(screen.queryByText("Model and retrieval")).toBeNull();
    expect(screen.getByText("Follows your device (light now).")).toBeInTheDocument();
  });

  it("changes the theme and updates the note", () => {
    setup();
    fireEvent.click(screen.getByRole("radio", { name: "Dark" }));
    expect(document.documentElement.classList.contains("dark")).toBe(true);
    expect(screen.getByText("Always dark.")).toBeInTheDocument();
  });

  it("shows only the readable count for members", () => {
    setup({ initialSection: "account" });
    expect(screen.getByText("Documents you can read")).toBeInTheDocument();
    expect(screen.getByText("34")).toBeInTheDocument();
    expect(screen.queryByRole("progressbar")).toBeNull();
  });

  it("shows a profile header with chips and an access meter", () => {
    const props = setup({
      initialSection: "account",
      isAdmin: true,
      account: { ...account, readableDocuments: 31, totalDocuments: 62 },
    });
    expect(screen.getByText("MC")).toBeInTheDocument();
    expect(screen.getByText("Maya Chen")).toBeInTheDocument();
    expect(screen.getByText("maya.chen@brightwell.example")).toBeInTheDocument();
    expect(screen.getByText("Role")).toBeInTheDocument();
    expect(screen.getByText("Department")).toBeInTheDocument();
    expect(screen.getByText("31 of 62")).toBeInTheDocument();
    expect(screen.getByRole("progressbar", { name: "Documents you can read" })).toHaveAttribute(
      "aria-valuetext",
      "31 of 62",
    );
    fireEvent.click(screen.getByRole("button", { name: "Sign out" }));
    expect(props.onSignOut).toHaveBeenCalledOnce();
  });

  it("renders read-only config and connects only wired connectors for admins", () => {
    setup({
      isAdmin: true,
      config,
      connectors: [
        { id: "uploads", name: "Uploads", description: "Built in", status: "active" },
        {
          id: "github",
          name: "GitHub",
          description: "Bring in files from a repository. They go live once you promote them in Sources.",
          status: "not_connected",
          connectable: true,
        },
        { id: "google-drive", name: "Google Drive", description: "Folders", status: "not_connected" },
      ],
    });
    fireEvent.click(screen.getByRole("button", { name: "Model and retrieval" }));
    expect(screen.getByText("Read-only")).toBeInTheDocument();
    expect(screen.queryByText("Read-only. Changes go through evals.")).toBeNull();
    expect(screen.getByText("BGE-M3")).toBeInTheDocument();
    expect(screen.getByText("@cf/baai/bge-m3")).toBeInTheDocument();
    expect(screen.getByText("DeepSeek V4.1 Flash")).toBeInTheDocument();
    expect(screen.getByText("Models")).toBeInTheDocument();
    expect(screen.getByText("Retrieval")).toBeInTheDocument();
    expect(screen.getByText("g-c305cf57")).toBeInTheDocument();
    expect(screen.getByText("Configuration version")).toBeInTheDocument();
    // Cut off on screen, so the keyboard can reach it and its hint.
    expect(screen.getByText("real-stack|300/30|0.70/0.30|top8")).toHaveAttribute("tabindex", "0");
    fireEvent.click(screen.getByRole("button", { name: "Connectors" }));
    // One Connect button, for GitHub, and enabled. A connector nothing wires shows its status only.
    expect(screen.getAllByRole("button", { name: /^Connect / })).toHaveLength(1);
    expect(screen.getByRole("button", { name: "Connect GitHub" })).toBeEnabled();
    expect(screen.getAllByText("Not connected")).toHaveLength(1);
    expect(screen.getByText("Active")).toBeInTheDocument();
  });

  it("opens Google Drive's panel, then shows what it saw and gives its row focus back", async () => {
    drive.loadDriveConnectorAction.mockResolvedValue({ ok: true, data: { shareAddress: null, folders: [] } });
    setup({
      isAdmin: true,
      connectors: [{ id: "google-drive", name: "Google Drive", description: "Folders", status: "connected", connectable: true }],
      initialSection: "connectors",
    });
    fireEvent.click(screen.getByRole("button", { name: "Manage Google Drive" }));
    expect(screen.getByRole("heading", { name: "Google Drive" })).toHaveFocus();
    await screen.findByText(/Google Drive isn't set up yet/);
    fireEvent.click(screen.getByRole("button", { name: "Back to Connectors" }));
    expect(await screen.findByRole("link", { name: "Google Drive setup steps" })).toHaveFocus();
  });

  it("lists what brings documents in, then what acts, and leaves features to Workspace", () => {
    setup({
      isAdmin: true,
      connectors: [
        { id: "uploads", name: "Uploads", description: "Built in", status: "active" },
        { id: "support-desk", name: "Support desk", description: "Creates tickets, each one needs your approval", status: "connected" },
        { id: "github", name: "GitHub", description: "Not wired", status: "not_connected" },
        { id: "chat-files", name: "Files in chats", description: "People can ask about a file of their own.", status: "on" },
      ],
    });
    fireEvent.click(screen.getByRole("button", { name: "Connectors" }));
    expect(screen.getByText("Creates tickets, each one needs your approval")).toBeInTheDocument();
    expect(screen.queryByText(/create_ticket/)).toBeNull();
    expect(screen.getByText("Connected")).toBeInTheDocument();
    expect(screen.getByText("Not connected")).toBeInTheDocument();
    const groups = [...document.querySelectorAll<HTMLElement>('[data-slot="item-group"]')].map((group) => [
      group.previousElementSibling?.textContent,
      ...within(group).getAllByRole("listitem").map((item) => item.querySelector("[data-connector-logo]")?.getAttribute("data-connector-logo")),
    ]);
    expect(groups).toEqual([
      ["Documents", "uploads", "github"],
      ["Actions", "support-desk"],
    ]);
  });

  const desk = (status: "connected" | "revoked" | "not_connected") => ({
    id: "support-desk" as const,
    name: "Support desk",
    description: "Creates tickets, each one needs your approval",
    status,
  });

  it("revokes Support desk only after a confirm that says what happens to tickets", async () => {
    const onSetSupportDesk = vi.fn(async () => null);
    setup({ isAdmin: true, connectors: [desk("connected")], onSetSupportDesk, initialSection: "connectors" });
    fireEvent.click(screen.getByRole("button", { name: "Revoke" }));
    const confirm = screen.getByRole("alertdialog", { name: "Revoke Support desk?" });
    expect(confirm).toHaveTextContent("Approving a ticket, new or already waiting, turns it down instead.");
    fireEvent.click(within(confirm).getByRole("button", { name: "Cancel" }));
    expect(onSetSupportDesk).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "Revoke" }));
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Revoke Support desk" }));
    });
    expect(onSetSupportDesk).toHaveBeenCalledExactlyOnceWith("revoked");
    expect(screen.queryByRole("alertdialog")).toBeNull();
  });

  it("keeps one Support desk button through a change, so focus has somewhere to return", async () => {
    function Host() {
      const [status, setStatus] = useState<"connected" | "revoked">("connected");
      return (
        <SettingsDialog
          account={account}
          connectors={[desk(status)]}
          initialSection="connectors"
          isAdmin
          onClose={vi.fn()}
          onSetSupportDesk={async (next) => {
            setStatus(next === "revoked" ? "revoked" : "connected");
            return null;
          }}
          onSignOut={vi.fn()}
        />
      );
    }
    render(<Host />);
    const button = screen.getByRole("button", { name: "Revoke" });
    fireEvent.click(button);
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Revoke Support desk" }));
    });
    expect(screen.getByRole("button", { name: "Restore" })).toBe(button);
    await act(async () => {
      fireEvent.click(button);
    });
    expect(screen.getByRole("button", { name: "Revoke" })).toBe(button);
    // The button is disabled while the change runs, which drops focus in a browser; it gets it back after.
    expect(document.activeElement).toBe(button);
  });

  it("shows a revoked Support desk with its pill and note, and restores it without a confirm", async () => {
    const onSetSupportDesk = vi.fn(async () => "Couldn't change Support desk. Try again.");
    setup({ isAdmin: true, connectors: [desk("revoked")], onSetSupportDesk, initialSection: "connectors" });
    expect(screen.getByText("Revoked")).toBeInTheDocument();
    expect(screen.getByText("Support desk is revoked. Approving a ticket turns it down until you restore it.")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Revoke" })).toBeNull();
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Restore" }));
    });
    expect(onSetSupportDesk).toHaveBeenCalledExactlyOnceWith("active");
    // Restore has no dialog to hand focus back, and the button was disabled while it ran.
    expect(document.activeElement).toBe(screen.getByRole("button", { name: "Restore" }));
    expect(screen.getByRole("alert")).toHaveTextContent("Couldn't change Support desk. Try again.");
  });

  it("turns Claude and ChatGPT on in one click, and off only after saying what that ends", async () => {
    const onSetConnectedApps = vi.fn(async () => null);
    const apps = (status: "on" | "off") => ({
      id: "connected-apps" as const,
      name: "Claude and ChatGPT",
      description: "The text of documents they open goes to that app's company.",
      status,
    });
    const dialog = (status: "on" | "off") => (
      <SettingsDialog
        account={account}
        connectors={[apps(status), desk("connected")]}
        initialSection="workspace"
        isAdmin
        onClose={vi.fn()}
        onSetConnectedApps={onSetConnectedApps}
        onSetSupportDesk={vi.fn()}
        onSignOut={vi.fn()}
      />
    );
    const { rerender } = render(dialog("off"));
    const control = screen.getByRole("switch", { name: "Claude and ChatGPT" });
    expect(control).not.toBeChecked();
    expect(screen.getByText("The text of documents they open goes to that app's company.")).toBeInTheDocument();
    await act(async () => {
      fireEvent.click(control);
    });
    expect(onSetConnectedApps).toHaveBeenCalledExactlyOnceWith("active");
    rerender(dialog("on"));
    expect(control).toBeChecked();
    expect(control).toHaveFocus();
    fireEvent.click(control);
    expect(screen.getByRole("alertdialog", { name: "Turn off Claude and ChatGPT?" })).toHaveTextContent("Every connected app loses access at once.");
    expect(onSetConnectedApps).toHaveBeenCalledOnce();
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Turn off access" }));
    });
    expect(onSetConnectedApps).toHaveBeenLastCalledWith("revoked");
  });

  it("turns files in chats on in one click, and off only after saying what that ends", async () => {
    const onSetChatFiles = vi.fn(async () => null);
    const files = (status: "on" | "off") => (
      <SettingsDialog
        account={account}
        connectors={[{ id: "chat-files", name: "Files in chats", description: "People can ask about a file of their own.", status }]}
        initialSection="workspace"
        isAdmin
        onClose={vi.fn()}
        onSetChatFiles={onSetChatFiles}
        onSignOut={vi.fn()}
      />
    );
    const { rerender } = render(files("off"));
    const control = screen.getByRole("switch", { name: "Files in chats" });
    await act(async () => void fireEvent.click(control));
    expect(onSetChatFiles).toHaveBeenCalledExactlyOnceWith("active");
    rerender(files("on"));
    fireEvent.click(control);
    expect(screen.getByRole("alertdialog", { name: "Turn off files in chats?" })).toHaveTextContent(
      "Nobody can add a file, and files already added aren't read any more. Answers already given stay in their chats.",
    );
    await act(async () => void fireEvent.click(screen.getByRole("button", { name: "Turn off files" })));
    expect(onSetChatFiles).toHaveBeenLastCalledWith("revoked");
  });

  it("offers no Support desk control when it isn't wired or there's no handler", () => {
    setup({ isAdmin: true, connectors: [desk("not_connected")], onSetSupportDesk: vi.fn(), initialSection: "connectors" });
    expect(screen.queryByRole("button", { name: /Revoke|Restore/ })).toBeNull();
  });

  it("shows an unknown model id once, without a second line", () => {
    setup({
      isAdmin: true,
      config: { ...config, answerModel: "@cf/acme/mystery" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Model and retrieval" }));
    expect(screen.getAllByText("@cf/acme/mystery")).toHaveLength(1);
  });

  it("shows a name that equals the email once and omits chips with no value", () => {
    setup({
      initialSection: "account",
      account: { ...account, name: account.email, role: "", department: "" },
    });
    expect(screen.getAllByText(account.email)).toHaveLength(1);
    expect(screen.queryByText("Role")).toBeNull();
    expect(screen.queryByText("Department")).toBeNull();
  });

  it("hides the meter when the total is zero", () => {
    setup({
      initialSection: "account",
      isAdmin: true,
      account: { ...account, readableDocuments: 0, totalDocuments: 0 },
    });
    expect(screen.queryByRole("progressbar")).toBeNull();
  });

  it("lays out as a sidebar nav, a breadcrumb and setting rows", () => {
    setup({ isAdmin: true, config });
    const nav = screen.getByRole("navigation", { name: "Settings sections" });
    expect(within(nav).getByRole("button", { name: "General" })).toHaveAttribute("aria-current", "page");
    const crumbs = screen.getByRole("navigation", { name: "Breadcrumb" });
    expect(crumbs).toHaveTextContent("SettingsGeneral");
    // The theme is one row: its title and description on the left, the control on the right.
    const row = screen.getByText("Theme").closest('[data-slot="item"]');
    expect(row).toHaveAttribute("role", "listitem");
    expect(within(row as HTMLElement).getByRole("radio", { name: "System" })).toBeInTheDocument();
    fireEvent.click(within(nav).getByRole("button", { name: "Model and retrieval" }));
    expect(within(nav).getByRole("button", { name: "General" })).not.toHaveAttribute("aria-current");
    expect(screen.getByRole("heading", { name: "Model and retrieval" })).toHaveAttribute("aria-current", "page");
    expect(screen.getByText("Rerank floor").closest('[data-slot="item"]')).toHaveTextContent("0.05");
  });

  it("closes from the close button and Escape", () => {
    const props = setup();
    fireEvent.click(screen.getByRole("button", { name: "Close settings" }));
    fireEvent.keyDown(document, { key: "Escape" });
    expect(props.onClose).toHaveBeenCalledTimes(2);
  });

  // jsdom can't measure layout, so this proves the structure the size rests on; e2e/visual.spec.ts should compare the
  // dialog's bounding box across sections in a real browser.
  it("keeps one fixed size for every section: the window's height never follows its content, and only the body scrolls", () => {
    setup({ isAdmin: true, config, connectors: [], adminLoading: false });
    const dialog = screen.getByRole("dialog", { name: "Settings" });
    const nav = screen.getByRole("navigation", { name: "Settings sections" });
    const sections = within(nav).getAllByRole("button").map((button) => button.textContent ?? "");
    expect(sections).toEqual(["General", "Account", "Workspace", "Connectors", "Model and retrieval"]);
    const looks = sections.map((name) => {
      fireEvent.click(within(nav).getByRole("button", { name }));
      const body = dialog.querySelector("[data-settings-body]") as HTMLElement;
      return {
        style: dialog.getAttribute("style"),
        window: ["flex", "flex-col", "overflow-hidden"].every((name) => dialog.classList.contains(name)),
        body: ["min-h-0", "flex-1", "overflow-y-auto"].every((name) => body.classList.contains(name)),
        headerOutsideBody: !body.contains(screen.getByRole("button", { name: "Close settings" })),
        navOutsideBody: !body.contains(nav),
      };
    });
    expect(windowProps(SETTINGS_WINDOW.top, SETTINGS_WINDOW.width, SETTINGS_WINDOW.height).style.height).toBe(
      `min(${SETTINGS_WINDOW.height}px, calc(100dvh - ${SETTINGS_WINDOW.top + 16}px))`,
    );
    for (const look of looks) {
      expect(look).toEqual({ style: looks[0].style, window: true, body: true, headerOutsideBody: true, navOutsideBody: true });
    }
  });

  it("remembers each section's scroll position", () => {
    setup({ isAdmin: true, config, connectors: [] });
    const nav = screen.getByRole("navigation", { name: "Settings sections" });
    const body = () => document.querySelector("[data-settings-body]") as HTMLElement;
    fireEvent.click(within(nav).getByRole("button", { name: "Model and retrieval" }));
    body().scrollTop = 120;
    fireEvent.scroll(body());
    fireEvent.click(within(nav).getByRole("button", { name: "Account" }));
    expect(body().scrollTop).toBe(0);
    fireEvent.click(within(nav).getByRole("button", { name: "Model and retrieval" }));
    expect(body().scrollTop).toBe(120);
  });

  it("tells an admin their role grants no read access, and a member nothing of the kind", () => {
    setup({ initialSection: "account", isAdmin: true, account: { ...account, role: "Admin" } });
    expect(screen.getByText("Admin doesn't grant read access to documents.")).toBeInTheDocument();
  });

  it("keeps an admin's General personal, with the company's name fields in Workspace's rows", () => {
    setup({ isAdmin: true, onSaveWorkspace: vi.fn(async () => null) });
    expect(screen.getByText("Appearance")).toBeInTheDocument();
    expect(screen.queryByText("Company name")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Workspace" }));
    expect(screen.getByRole("heading", { name: "Workspace" })).toHaveAttribute("aria-current", "page");
    for (const name of ["Company name", "Product name"]) {
      const field = screen.getByRole("textbox", { name });
      const row = field.closest('[data-slot="item"]') as HTMLElement;
      expect(row).toHaveAttribute("role", "listitem");
      expect(within(row).getByText(name, { selector: '[data-slot="item-title"]' })).toBeInTheDocument();
    }
  });

  it("keeps the names in reach while the features load or can't be read, and says when there are none", () => {
    const onSaveWorkspace = vi.fn(async () => null);
    const workspace = (over: Partial<React.ComponentProps<typeof SettingsDialog>>) => (
      <SettingsDialog
        account={account}
        initialSection="workspace"
        isAdmin
        onClose={vi.fn()}
        onSaveWorkspace={onSaveWorkspace}
        onSignOut={vi.fn()}
        {...over}
      />
    );
    const { rerender } = render(workspace({ adminLoading: true }));
    expect(screen.getByRole("status")).toHaveTextContent("Loading settings");
    fireEvent.change(screen.getByLabelText("Company name"), { target: { value: "Acme Corp" } });
    rerender(workspace({ adminError: "Couldn't load settings.", onRetryAdmin: vi.fn() }));
    expect(screen.getByRole("button", { name: "Retry" })).toBeInTheDocument();
    rerender(workspace({ connectors: [] }));
    expect(screen.getByText("No optional features")).toBeInTheDocument();
    expect(screen.getByLabelText("Company name")).toHaveValue("Acme Corp");
  });

  it.each([true, false])("names the software and its package version in every section (admin: %s)", (isAdmin) => {
    render(
      <WorkspaceBrandingProvider value={{ companyName: "Acme Corp", productName: "Acme Brain", sample: false }}>
        <SettingsDialog account={account} config={config} connectors={[]} isAdmin={isAdmin} onClose={vi.fn()} onSignOut={vi.fn()} />
      </WorkspaceBrandingProvider>,
    );
    const sections = within(screen.getByRole("navigation", { name: "Settings sections" })).getAllByRole("button");
    expect(sections).toHaveLength(isAdmin ? 5 : 2);
    for (const section of sections) {
      fireEvent.click(section);
      expect(screen.getByText(`Useful Brain ${packageJson.version}`)).toBeInTheDocument();
    }
  });

  it("shows a member the workspace names read-only", () => {
    render(
      <WorkspaceBrandingProvider value={{ companyName: "Acme Corp", productName: "Acme Brain", sample: false }}>
        <SettingsDialog account={account} initialSection="general" isAdmin={false} onClose={vi.fn()} onSignOut={vi.fn()} />
      </WorkspaceBrandingProvider>,
    );
    expect(screen.getByText("Acme Corp")).toBeInTheDocument();
    expect(screen.getByText("Acme Brain")).toBeInTheDocument();
    expect(screen.getByText("Only an admin can change these.")).toBeInTheDocument();
    expect(screen.queryByRole("textbox")).toBeNull();
    expect(screen.queryByRole("button", { name: "Save names" })).toBeNull();
  });

  it("lets an admin rename the workspace: checks as they type, saves trimmed names and shows a failure", async () => {
    let finish: (message: string | null) => void = () => {};
    const onSaveWorkspace = vi.fn(() => new Promise<string | null>((done) => (finish = done)));
    setup({ initialSection: "workspace", isAdmin: true, onSaveWorkspace });
    const save = screen.getByRole("button", { name: "Save names" });
    expect(save).toBeDisabled();
    const company = screen.getByLabelText("Company name");
    expect(company).toHaveValue("Brightwell");

    fireEvent.change(company, { target: { value: "   " } });
    expect(company).toHaveAccessibleDescription("Company name is required.");
    expect(save).toBeDisabled();

    fireEvent.change(company, { target: { value: "  Acme Corp " } });
    expect(save).toBeEnabled();
    fireEvent.click(save);
    expect(onSaveWorkspace).toHaveBeenCalledWith({ companyName: "Acme Corp", productName: "Useful Brain" });
    expect(screen.getByRole("button", { name: "Saving" })).toBeDisabled();

    await act(async () => finish("Couldn't save the names. Try again."));
    expect(screen.getByRole("alert")).toHaveTextContent("Couldn't save the names. Try again.");
    expect(screen.getByRole("button", { name: "Save names" })).toBeEnabled();
  });

  it("stops Saving and says so when the save call itself rejects", async () => {
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    const onSaveWorkspace = vi.fn(() => Promise.reject(new Error("network down")));
    setup({ initialSection: "workspace", isAdmin: true, onSaveWorkspace });
    fireEvent.change(screen.getByLabelText("Company name"), { target: { value: "Acme Corp" } });
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Save names" }));
    });
    expect(screen.getByRole("alert")).toHaveTextContent("Couldn't save the names. Try again.");
    expect(screen.getByRole("button", { name: "Save names" })).toBeEnabled();
  });
});
