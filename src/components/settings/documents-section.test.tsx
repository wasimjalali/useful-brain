import { readFileSync } from "node:fs";

import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { useState } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";

import type { DriveFolderStatus } from "@/lib/contracts/drive-connector";
import type { GithubConnectorStatus } from "@/lib/contracts/github-connector";
import type { SettingsConnector } from "@/lib/contracts/settings-view";

const actions = vi.hoisted(() => ({
  loadGithubConnectorAction: vi.fn(),
  syncGithubAction: vi.fn(),
  loadDriveConnectorAction: vi.fn(),
  loadNestedDriveFoldersAction: vi.fn(),
  loadSharedDriveFoldersAction: vi.fn(),
  syncDriveAction: vi.fn(),
  changeDriveFolderAction: vi.fn(),
  setDriveReadersAction: vi.fn(),
  checkDriveLinkAction: vi.fn(),
  disconnectGithubAction: vi.fn(),
}));
vi.mock("@/app/settings-actions", () => actions);
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: vi.fn() }), usePathname: () => "/chat" }));

import { DocumentsSection, type DocumentsView } from "./documents-section";

const HOUR = 3_600_000;
const CONNECTORS: SettingsConnector[] = [
  { id: "uploads", status: "active" },
  { id: "github", status: "connected", connectable: true },
  { id: "google-drive", status: "connected", connectable: true },
  { id: "chat-files", status: "on" },
];
const github = (over: Partial<GithubConnectorStatus> = {}): GithubConnectorStatus => ({
  status: "connected",
  hasToken: true,
  repository: "brightwell-synthetic/handbook",
  branch: "main",
  pathPrefix: "",
  readers: { kind: "everyone" },
  revision: 1,
  lastSync: { status: "no_changes", errorCode: null, finishedAt: Date.now() - 2 * HOUR },
  lastChange: null,
  draftOpen: false,
  unsynced: false,
  failingSince: null,
  ...over,
});
const folder = (id: string, over: Partial<DriveFolderStatus> = {}): DriveFolderStatus => ({
  id,
  name: `Folder ${id}`,
  url: `https://drive.google.com/drive/folders/${id}`,
  state: "connected",
  readers: { kind: "everyone" },
  autoPublish: { on: false, by: null, stopped: false, held: false },
  revision: 1,
  documents: 3,
  waiting: false,
  unsynced: false,
  failingSince: null,
  unpublishedSince: null,
  rereadsWaiting: 0,
  nextCheckAt: null,
  lastSync: { status: "no_changes", startedAt: Date.now() - HOUR, finishedAt: Date.now() - HOUR, error: null },
  lastChange: null,
  issues: [],
  ...over,
});

function setup(connector: GithubConnectorStatus | null, folders: DriveFolderStatus[], connectors = CONNECTORS) {
  actions.loadGithubConnectorAction.mockResolvedValue({ ok: true, data: { connector, keyReady: true } });
  actions.loadDriveConnectorAction.mockResolvedValue({ ok: true, data: { shareAddress: "drive-sync@brightwell-synthetic.iam.gserviceaccount.com", folders } });
  show(connectors);
}
function show(connectors = CONNECTORS, documents = { total: 65, uploaded: 53 }) {
  function Host() {
    const [view, setView] = useState<DocumentsView>(null);
    return <DocumentsSection connectors={connectors} documents={documents} onView={setView} people={148} view={view} />;
  }
  render(<Host />);
}
const row = (name: string) => screen.getAllByRole("listitem").find((item) => item.querySelector("b")?.textContent === name)!;
const button = (name: string) => within(row(name)).getByRole("button");
const picture = () => document.querySelector<HTMLElement>(".ub-set-pic")!;
const drawn = () => [...picture().querySelectorAll("[data-connector-logo]")].map((logo) => logo.getAttribute("data-connector-logo"));

beforeEach(() => {
  for (const action of Object.values(actions)) action.mockReset();
  actions.loadNestedDriveFoldersAction.mockResolvedValue({ ok: true, data: { inside: {} } });
  actions.loadSharedDriveFoldersAction.mockResolvedValue({ ok: true, data: { folders: [], more: false } });
});

describe("the sources", () => {
  it("says where each one stands and how many documents are live, and draws the connected ones", async () => {
    setup(github(), [folder("hr")]);
    expect(await screen.findByText("Up to date, 2 hours ago")).toBeInTheDocument();
    expect(row("Google Drive")).toHaveTextContent("Up to date, 1 hour ago");
    expect(row("Uploads")).toHaveTextContent("53 documents");
    expect(screen.getAllByRole("listitem")).toHaveLength(3);
    expect(drawn()).toEqual(["uploads", "github", "google-drive"]);
    // The total stands nowhere else.
    expect(picture()).not.toHaveAttribute("aria-hidden");
    expect(picture()).toHaveTextContent("65 documents");
  });

  it("leaves the uploads' count out where other people's private documents make it more than the total", () => {
    actions.loadGithubConnectorAction.mockReturnValue(new Promise(() => {}));
    actions.loadDriveConnectorAction.mockReturnValue(new Promise(() => {}));
    show(CONNECTORS, { total: 87, uploaded: 91 });
    expect(row("Uploads")).toHaveTextContent("Files you add yourself");
  });

  it("says a refused token, a ready draft and a paused folder on their rows", async () => {
    setup(github({ status: "needs_token" }), [
      folder("hr", { state: "paused" }),
      folder("eng", { lastChange: { at: 1, changes: [], outcome: "ready", outdated: false, autoPublished: false } }),
    ]);
    await waitFor(() => expect(row("Google Drive")).toHaveTextContent("Folder eng: A draft is ready to promote"));
    expect(row("GitHub").querySelector("small")).toHaveAttribute("data-tone", "warning");
    fireEvent.click(button("GitHub"));
    // Its field is ready.
    expect(screen.getByLabelText("Fine-grained token")).toHaveFocus();
  });

  it("opens each one in this window, with a way back that gives its row the focus", async () => {
    setup(null, []);
    for (const [name, heading] of [["Uploads", "Upload documents"], ["GitHub", "GitHub"], ["Google Drive", "Google Drive"]] as const) {
      await waitFor(() => expect(button(name)).toBeEnabled());
      fireEvent.click(button(name));
      expect(screen.getByRole("heading", { name: heading })).toHaveFocus();
      expect(document.querySelector(".ub-set-pic")).toBeNull();
      fireEvent.click(screen.getByRole("button", { name: "Back to Documents" }));
      expect(button(name)).toHaveFocus();
    }
    expect(drawn()).toEqual(["uploads"]);
    expect(screen.getAllByText("Not connected")).toHaveLength(2);
  });
});

describe("after the session ended", () => {
  const ended = { ok: false, error: { code: "AUTH_REQUIRED", message: "Sign in to continue.", retryable: false } };

  it("the list offers Sign in", async () => {
    setup(null, []);
    actions.loadGithubConnectorAction.mockResolvedValue(ended);
    cleanup();
    show();
    expect(await screen.findByRole("alert")).toHaveTextContent("Your session has ended. Sign in to continue.");
    expect(screen.getByRole("button", { name: "Sign in" })).toBeInTheDocument();
  });

  it.each([
    ["GitHub's Disconnect", "GitHub", async () => {
      fireEvent.click(screen.getByRole("button", { name: "Disconnect" }));
      fireEvent.click(within(screen.getByRole("alertdialog")).getByRole("button", { name: "Disconnect" }));
    }],
    ["a folder's Disconnect", "Google Drive", async () => void fireEvent.click(screen.getByRole("button", { name: "Disconnect" }))],
    ["a form's save", "Google Drive", async () => {
      fireEvent.click(screen.getByRole("button", { name: "Edit readers" }));
      fireEvent.click(screen.getByRole("button", { name: "Save readers" }));
    }],
  ])("%s offers Sign in", async (_, source, act) => {
    for (const action of [actions.disconnectGithubAction, actions.changeDriveFolderAction, actions.setDriveReadersAction]) action.mockResolvedValue(ended);
    setup(github(), [folder("hr")]);
    await screen.findByText("Up to date, 1 hour ago");
    await screen.findByText("Up to date, 2 hours ago");
    fireEvent.click(button(source));
    await act();
    expect(await screen.findByRole("alert")).toHaveTextContent("Your session has ended. Sign in to continue.");
    expect(screen.getByRole("button", { name: "Sign in" })).toBeInTheDocument();
  });

  it("a pasted Drive link that can't be read offers Sign in, not Retry", async () => {
    actions.checkDriveLinkAction.mockResolvedValue(ended);
    setup(null, []);
    fireEvent.click(button("Google Drive"));
    fireEvent.change(await screen.findByLabelText("Folder"), { target: { value: "https://drive.google.com/drive/folders/hr" } });
    expect(await screen.findByRole("button", { name: "Sign in" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Retry" })).toBeNull();
  });
});

it("opens the only folder on its own settings", async () => {
  setup(null, [folder("hr")]);
  await screen.findByText("Up to date, 1 hour ago");
  fireEvent.click(button("Google Drive"));
  expect(screen.getByRole("heading", { name: "Folder hr" })).toHaveFocus();
});

it("says so with Retry when a source's state can't be read, and still opens it", async () => {
  vi.spyOn(console, "error").mockImplementation(() => {});
  actions.loadGithubConnectorAction.mockRejectedValueOnce(new Error("offline"));
  setup(github(), []);
  const alert = await screen.findByRole("alert");
  // What it knows without it.
  expect(row("GitHub")).toHaveTextContent("Connected");
  expect(button("GitHub")).toBeEnabled();
  fireEvent.click(within(alert).getByRole("button", { name: "Retry" }));
  expect(await screen.findByText("Up to date, 2 hours ago")).toBeInTheDocument();
});

it("reads nothing where Brain wires no connector, as in the demo", async () => {
  setup(null, [], CONNECTORS.map(({ id, status }) => ({ id, status: id === "uploads" ? status : "not_connected" })));
  expect(screen.getAllByText("Not connected")).toHaveLength(2);
  expect(screen.getAllByRole("button")).toEqual([button("Uploads")]);
  expect(actions.loadGithubConnectorAction).not.toHaveBeenCalled();
  expect(actions.loadDriveConnectorAction).not.toHaveBeenCalled();
});

it("says GitHub and Google Drive aren't set up, with the steps behind them, when this install has no key for them", async () => {
  actions.loadGithubConnectorAction.mockResolvedValue({ ok: true, data: { connector: null, keyReady: false } });
  actions.loadDriveConnectorAction.mockResolvedValue({ ok: true, data: { shareAddress: null, folders: [] } });
  show();
  await waitFor(() => expect(screen.getAllByText("Not set up yet")).toHaveLength(2));
  expect(drawn()).toEqual(["uploads"]);
  const runbook = readFileSync("docs/runbooks/operations.md", "utf8");
  const headings = [...runbook.matchAll(/^## (.+)$/gm)].map(([, title]) => title.toLowerCase().replace(/[^\w\s-]/g, "").replace(/ /g, "-"));
  for (const name of ["GitHub", "Google Drive"]) {
    fireEvent.click(button(name));
    const href = (await screen.findByRole("link", { name: "Open the setup steps" })).getAttribute("href")!;
    expect(headings).toContain(new URL(href).hash.slice(1));
    fireEvent.click(screen.getByRole("button", { name: "Back to Documents" }));
  }
});

it("keeps a connected repository manageable after the key is gone", async () => {
  actions.loadGithubConnectorAction.mockResolvedValue({ ok: true, data: { connector: github(), keyReady: false } });
  actions.loadDriveConnectorAction.mockResolvedValue({ ok: true, data: { shareAddress: null, folders: [] } });
  show();
  await screen.findByText("Up to date, 2 hours ago");
  fireEvent.click(button("GitHub"));
  expect(screen.getByRole("button", { name: "Disconnect" })).toBeInTheDocument();
});
