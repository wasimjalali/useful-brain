import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

const actions = vi.hoisted(() => ({
  loadDriveConnectorAction: vi.fn(async () => ({ ok: true, data: { shareAddress: "drive@brightwell.example", folders: [] } })),
  loadSharedDriveFoldersAction: vi.fn(async () => ({
    ok: true,
    data: { folders: [{ name: "Handbook", url: "https://drive.google.com/drive/folders/handbook", sharedBy: null }], more: false },
  })),
  connectDriveAction: vi.fn(async () => ({ ok: false, error: { code: "INTERNAL_ERROR", message: "Couldn't connect the folder.", retryable: true } })),
  loadGithubConnectorAction: vi.fn(async () => ({ ok: true, data: { connector: null, keyReady: true } })),
}));
vi.mock("@/app/settings-actions", async (original) => ({ ...(await original<object>()), ...actions }));
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: vi.fn() }), usePathname: () => "/chat" }));

import { SETTINGS_WINDOW, SettingsDialog, type AdminState } from "@/components/settings/settings-dialog";
import { WorkspaceBrandingProvider } from "@/components/shell/workspace-branding";
import type { AdminSettings } from "@/lib/contracts/settings-view";
import { windowProps } from "@/ui/dialog";
import packageJson from "../../../../package.json";

type Props = React.ComponentProps<typeof SettingsDialog>;

const DATA: AdminSettings = {
  connectors: [
    { id: "uploads", status: "active" },
    { id: "github", status: "not_connected", connectable: true },
    { id: "google-drive", status: "not_connected", connectable: true },
    { id: "chat-files", status: "on" },
    { id: "connected-apps", status: "off" },
    { id: "support-desk", status: "connected" },
  ],
  chats: { months: 12, wouldDelete: { 12: { chats: 0, requests: 0 }, 6: { chats: 0, requests: 0 }, 3: { chats: 0, requests: 0 } } },
  answers: { model: "deepseek/deepseek-v4.1-flash-1214", search: "hybrid", passages: 8 },
  documents: { total: 65, uploaded: 53 },
  people: 148,
};
const adminAt = (state: AdminState): NonNullable<Props["admin"]> => ({
  state,
  onRetry: vi.fn(),
  onSaveNames: vi.fn(async () => null),
  onSetFeature: vi.fn(async () => null),
  onSetChatRetention: vi.fn(async () => null),
});
const ADMIN = adminAt({ status: "ready", data: DATA });
const MEMBERS = ["Look", "Account", "Your apps"];
const ADMINS = [...MEMBERS, "Names", "Documents", "Features", "Keep chats"];

const app = { id: "cn-1", name: "Claude", host: "claude.ai", connectedAt: 1, lastUsedAt: 1 };
function element(over: Partial<Props> = {}, companyName: string | null = "Acme Corp") {
  return (
    <WorkspaceBrandingProvider value={{ companyName, productName: "Acme Brain", sample: false }}>
      <SettingsDialog
        account={{ name: "Maya Chen", email: "maya.chen@brightwell.example", role: "Engineering", readableDocuments: 34 }}
        onClose={vi.fn()}
        onDisconnectApp={vi.fn(async () => null)}
        onReadOwn={vi.fn()}
        own={{ status: "ready", now: 1, access: { url: "https://brain.brightwell.example/mcp", apps: [app] }, questions: { asked: 24, limit: 200 } }}
        {...over}
      />
    </WorkspaceBrandingProvider>
  );
}
const nav = () => screen.getByRole("navigation", { name: "Settings sections" });
const item = (name: string) => within(nav()).getByRole("button", { name });
const open = (name: string) => fireEvent.click(item(name));
const body = () => document.querySelector<HTMLElement>("[data-settings-body]")!;
const heading = () => screen.getByRole("heading", { level: 3 }).textContent;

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

describe("the sidebar", () => {
  it("lists a person's own sections, then an admin's under the company's name", () => {
    render(element({ admin: ADMIN }));
    expect(within(nav()).getAllByRole("button").map((button) => button.querySelector("span")?.textContent ?? button.textContent)).toEqual([
      ...ADMINS,
      `Version ${packageJson.version}`,
    ]);
    const company = within(nav()).getByRole("list", { name: "Acme Corp" });
    expect(within(company).getAllByRole("listitem")).toHaveLength(4);
    for (const name of ADMINS) {
      open(name);
      expect(item(name)).toHaveAttribute("aria-current", "page");
      expect(within(nav()).getAllByRole("button", { current: "page" })).toHaveLength(1);
      expect(body()).toHaveAccessibleName(name);
    }
  });

  it("calls a company without a name Your company", () => {
    render(element({ admin: ADMIN }, null));
    expect(within(nav()).getByRole("list", { name: "Your company" })).toBeInTheDocument();
  });

  it("shows what's set beside each section, for the eyes only", () => {
    render(element({ admin: ADMIN }));
    const values = Object.fromEntries(ADMINS.map((name) => [name, item(name).querySelector("small")?.textContent]));
    expect(values).toEqual({
      Look: "Device",
      Account: undefined,
      "Your apps": "1",
      Names: undefined,
      Documents: "65",
      Features: "2 of 3",
      "Keep chats": "12 months",
    });
    expect(item("Features").querySelector("small")).toHaveAttribute("aria-hidden", "true");
  });

  it("shows a member their own sections only, and the version as text", () => {
    render(element({ initialSection: "documents" }));
    expect(within(nav()).getAllByRole("button")).toHaveLength(3);
    expect(within(nav()).getByText(`Version ${packageJson.version}`).tagName).toBe("P");
    expect(nav()).not.toHaveTextContent("Acme Corp");
    // An admin's section asked for by name doesn't open either.
    expect(heading()).toBe("Look");
  });

  it("opens the facts about this install behind the version", () => {
    render(element({ admin: ADMIN }));
    open(`Version ${packageJson.version}`);
    expect(item(`Version ${packageJson.version}`)).toHaveAttribute("aria-current", "page");
    expect(document.querySelector(".ub-set-items")).toHaveAttribute("data-open", "false");
    const facts = [...document.querySelectorAll("dl > *")].map((fact) => fact.textContent);
    expect(facts).toEqual(["Answers written by", "DeepSeek V4.1 Flash", "Search", "Words and meaning together", "Version", `Useful Brain ${packageJson.version}`]);
    // Said nowhere else.
    expect(body()).toHaveTextContent("Finds up to 8 passages");
    expect(screen.queryByText(/rerank|generation|deepseek\/|cohere\/|@cf/i)).toBeNull();
  });
});

describe("the sections", () => {
  it("Look changes the theme at once", () => {
    render(element());
    const themes = within(screen.getByRole("radiogroup", { name: "Theme" }));
    expect(themes.getByRole("radio", { name: "Same as device" })).toBeChecked();
    fireEvent.click(themes.getByRole("radio", { name: "Dark" }));
    expect(themes.getByRole("radio", { name: "Dark" })).toBeChecked();
    expect(document.documentElement).toHaveClass("dark");
    expect(item("Look").querySelector("small")).toHaveTextContent("Dark");
  });

  it("opens on a source's own view for an admin, over any section, and on Look for a member", async () => {
    render(element({ admin: ADMIN, initialPanel: "google-drive", initialSection: "names" }));
    // The only shared folder is picked by itself.
    await screen.findByRole("radio", { name: /Handbook/ });
    fireEvent.click(screen.getByRole("radio", { name: "Everyone" }));
    fireEvent.click(screen.getByRole("button", { name: "Connect and sync" }));
    expect(await screen.findByText("Couldn't connect the folder.")).toBeInTheDocument();
    // Pressed again, Documents goes back to its sources and leaves that behind.
    open("Documents");
    expect(screen.queryByText("Couldn't connect the folder.")).toBeNull();
    expect(screen.queryByRole("textbox", { name: "Folder" })).toBeNull();
    expect(screen.getAllByRole("listitem").some((row) => row.textContent?.includes("Google Drive"))).toBe(true);
    cleanup();
    render(element({ initialPanel: "google-drive" }));
    expect(heading()).toBe("Look");
  });

  it("goes from Your apps to the switch that turns them on, and takes the focus along", () => {
    const off = { status: "ready", now: 1, access: null, questions: null } as const;
    render(element({ admin: ADMIN, own: off, initialSection: "apps" }));
    fireEvent.click(screen.getByRole("button", { name: "Open Features" }));
    expect(screen.getByRole("switch", { name: "Use Claude and ChatGPT" })).toBeInTheDocument();
    expect(body()).toHaveFocus();
    cleanup();
    render(element({ own: off, initialSection: "apps" }));
    expect(screen.queryByRole("button", { name: "Open Features" })).toBeNull();
    cleanup();
    // No switch on this install, as in the demo.
    const connectors = DATA.connectors.filter(({ id }) => id !== "connected-apps");
    render(element({ admin: adminAt({ status: "ready", data: { ...DATA, connectors } }), own: off, initialSection: "apps" }));
    expect(screen.getByText("Claude and ChatGPT aren't set up here.")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Open Features" })).toBeNull();
  });

  it.each(["Documents", "Features", "Keep chats", `Version ${packageJson.version}`])("%s holds its place while it loads, and says what went wrong", (name) => {
    const { rerender } = render(element({ admin: adminAt({ status: "loading" }) }));
    open(name);
    expect(within(body()).getByRole("status")).toHaveTextContent("Loading settings");
    expect(body().querySelector(".ub-set-pic")).toBeInTheDocument();
    const failed = adminAt({ status: "error", message: "Couldn't load settings.", retryable: true });
    rerender(element({ admin: failed }));
    expect(screen.getByRole("alert")).toHaveTextContent("Couldn't load settings.");
    fireEvent.click(screen.getByRole("button", { name: "Retry" }));
    expect(failed.onRetry).toHaveBeenCalledOnce();
    // A refusal can't be helped by asking again.
    rerender(element({ admin: adminAt({ status: "error", message: "You cannot access that resource.", retryable: false }) }));
    expect(screen.queryByRole("button", { name: "Retry" })).toBeNull();
  });

  it("keeps the names in reach, with what was typed, while the rest loads or can't be read", () => {
    const { rerender } = render(element({ admin: adminAt({ status: "loading" }), initialSection: "names" }));
    fireEvent.change(screen.getByLabelText("Company"), { target: { value: "Acme Inc" } });
    rerender(element({ admin: adminAt({ status: "error", message: "Couldn't load settings.", retryable: true }), initialSection: "names" }));
    expect(screen.getByLabelText("Company")).toHaveValue("Acme Inc");
    expect(screen.queryByRole("alert")).toBeNull();
  });
});

describe("the window", () => {
  it("takes the focus itself, so no section shows a ring before the keyboard moves", () => {
    render(element());
    expect(screen.getByRole("dialog", { name: "Settings" })).toHaveFocus();
  });

  it("closes from the close button and Escape", () => {
    const onClose = vi.fn();
    render(element({ onClose }));
    fireEvent.click(screen.getByRole("button", { name: "Close settings" }));
    fireEvent.keyDown(document, { key: "Escape" });
    expect(onClose).toHaveBeenCalledTimes(2);
  });

  // jsdom can't measure layout, so this proves the structure the size rests on.
  it("keeps one fixed size for every section: only the section scrolls, beside a sidebar and a close button that stay", () => {
    render(element({ admin: ADMIN }));
    const dialog = screen.getByRole("dialog", { name: "Settings" });
    const style = dialog.getAttribute("style");
    for (const name of ADMINS) {
      open(name);
      expect(dialog.getAttribute("style")).toBe(style);
      expect(body()).not.toContainElement(nav());
      expect(body()).not.toContainElement(screen.getByRole("button", { name: "Close settings" }));
    }
    expect(windowProps(SETTINGS_WINDOW.top, SETTINGS_WINDOW.width, SETTINGS_WINDOW.height).style.height).toBe(
      `min(${SETTINGS_WINDOW.height}px, calc(100dvh - ${SETTINGS_WINDOW.top + 16}px))`,
    );
  });

  it("remembers each section's scroll position", () => {
    render(element({ admin: ADMIN }));
    open("Features");
    body().scrollTop = 120;
    fireEvent.scroll(body());
    open("Account");
    expect(body().scrollTop).toBe(0);
    open("Features");
    expect(body().scrollTop).toBe(120);
  });
});
