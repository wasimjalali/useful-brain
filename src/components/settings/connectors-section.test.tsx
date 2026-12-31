import { readFileSync } from "node:fs";

import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { useState } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";

import type { DriveFolderStatus } from "@/lib/contracts/drive-connector";
import type { GithubConnectorStatus } from "@/lib/contracts/github-connector";
import type { ConnectorPanel, SettingsConnector } from "@/lib/contracts/settings-view";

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

import { ConnectorsSection } from "./connectors-section";

const HOUR = 3_600_000;
const CONNECTORS: SettingsConnector[] = [
  { id: "github", name: "GitHub", description: "Bring in files from a repository. They go live once you promote them in Sources.", status: "connected", connectable: true },
  { id: "google-drive", name: "Google Drive", description: "Keep documents from shared folders up to date", status: "connected", connectable: true },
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
  function Host() {
    const [panel, setPanel] = useState<ConnectorPanel | null>(null);
    return <ConnectorsSection connectors={connectors} onPanel={setPanel} panel={panel} />;
  }
  return render(<Host />);
}
const row = (name: string) => screen.getByText(name, { exact: false, selector: "[data-slot=item-title] *, [data-slot=item-title]" }).closest<HTMLElement>("[role=listitem]")!;

beforeEach(() => {
  for (const action of Object.values(actions)) action.mockReset();
  actions.loadNestedDriveFoldersAction.mockResolvedValue({ ok: true, data: { inside: {} } });
  actions.loadSharedDriveFoldersAction.mockResolvedValue({ ok: true, data: { folders: [], more: false } });
});

describe("the everyday job, from the list", () => {
  it("says where each connection stands and syncs GitHub in one click, with focus kept in its row", async () => {
    actions.syncGithubAction.mockResolvedValue({
      ok: true,
      data: { outcome: "updated", connector: github({ lastSync: { status: "queued", errorCode: null, finishedAt: null } }) },
    });
    setup(github(), [folder("hr")]);
    expect(await screen.findByText("Up to date, 2 hours ago")).toBeInTheDocument();
    expect(screen.getByText("Up to date, 1 hour ago")).toBeInTheDocument();
    const sync = screen.getByRole("button", { name: "Sync now, GitHub" });
    sync.focus();
    await act(async () => fireEvent.click(sync));
    expect(await screen.findByRole("button", { name: "Syncing, GitHub" })).toBeDisabled();
    expect(actions.syncGithubAction).toHaveBeenCalledExactlyOnceWith({ idempotencyKey: expect.stringMatching(/^[0-9a-f-]{36}$/) });
  });

  it("syncs every Drive folder that can sync, each under its own key", async () => {
    actions.syncDriveAction.mockImplementation(async (id: string) => ({
      ok: true,
      data: { outcome: "updated", folder: folder(id, { lastSync: { status: "queued", startedAt: 1, finishedAt: null, error: null } }) },
    }));
    setup(null, [folder("hr"), folder("eng"), folder("old", { state: "paused" })]);
    expect(await screen.findByText("3 folders")).toBeInTheDocument();
    expect(row("Google Drive")).toHaveTextContent("Up to date, 1 hour ago · 1 paused");
    fireEvent.click(screen.getByRole("button", { name: "Sync now, Google Drive" }));
    await waitFor(() => expect(actions.syncDriveAction).toHaveBeenCalledTimes(2));
    const [[first, one], [second, two]] = actions.syncDriveAction.mock.calls as [string, { idempotencyKey: string }][];
    expect([first, second]).toEqual(["hr", "eng"]);
    expect(one.idempotencyKey).not.toBe(two.idempotencyKey);
  });

  it("goes to Sources for a ready draft, and to the token field for a refused token", async () => {
    setup(github({ status: "needs_token" }), [
      folder("hr"),
      folder("eng", { lastChange: { at: 1, changes: [], outcome: "ready", outdated: false, autoPublished: false } }),
    ]);
    expect(await screen.findByText("A draft is ready to promote")).toBeInTheDocument();
    expect(row("Google Drive")).toHaveTextContent("Folder eng");
    expect(screen.getByRole("link", { name: "Open Sources, Google Drive" })).toHaveAttribute("href", "/admin/sources");
    fireEvent.click(screen.getByRole("button", { name: "Replace token, GitHub" }));
    expect(screen.getByLabelText("Fine-grained token")).toHaveFocus();
  });

  it("shows a refusal under the list and leaves the button to try again", async () => {
    actions.syncGithubAction.mockResolvedValue({
      ok: false,
      error: { code: "INTERNAL_ERROR", message: "Promote or discard the current draft first.", retryable: false },
    });
    setup(github(), []);
    fireEvent.click(await screen.findByRole("button", { name: "Sync now, GitHub" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("Promote or discard the current draft first.");
    expect(screen.getByRole("button", { name: "Sync now, GitHub" })).toBeEnabled();
  });
});

describe("after the session ended", () => {
  const ended = { ok: false, error: { code: "AUTH_REQUIRED", message: "Sign in to continue.", retryable: false } };

  it("a next step in the list offers Sign in", async () => {
    actions.syncGithubAction.mockResolvedValue(ended);
    setup(github(), []);
    fireEvent.click(await screen.findByRole("button", { name: "Sync now, GitHub" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("Your session has ended. Sign in to continue.");
    expect(screen.getByRole("button", { name: "Sign in" })).toBeInTheDocument();
  });

  it.each([
    ["GitHub's Disconnect", "Manage GitHub", async () => {
      fireEvent.click(screen.getByRole("button", { name: "Disconnect" }));
      fireEvent.click(within(screen.getByRole("alertdialog")).getByRole("button", { name: "Disconnect" }));
    }],
    ["a folder's Disconnect", "Manage Google Drive", async () => void fireEvent.click(screen.getByRole("button", { name: "Disconnect" }))],
    ["a form's save", "Manage Google Drive", async () => {
      fireEvent.click(screen.getByRole("button", { name: "Edit readers" }));
      fireEvent.click(screen.getByRole("button", { name: "Save readers" }));
    }],
  ])("%s offers Sign in", async (_, manage, act) => {
    for (const action of [actions.disconnectGithubAction, actions.changeDriveFolderAction, actions.setDriveReadersAction]) action.mockResolvedValue(ended);
    setup(github(), [folder("hr")]);
    await screen.findByText("Up to date, 1 hour ago");
    await screen.findByText("Up to date, 2 hours ago");
    fireEvent.click(screen.getByRole("button", { name: manage }));
    await act();
    expect(await screen.findByRole("alert")).toHaveTextContent("Your session has ended. Sign in to continue.");
    expect(screen.getByRole("button", { name: "Sign in" })).toBeInTheDocument();
  });

  it("a pasted Drive link that can't be read offers Sign in, not Retry", async () => {
    actions.checkDriveLinkAction.mockResolvedValue(ended);
    setup(null, []);
    fireEvent.click(await screen.findByRole("button", { name: "Connect Google Drive" }));
    fireEvent.change(await screen.findByLabelText("Folder"), { target: { value: "https://drive.google.com/drive/folders/hr" } });
    expect(await screen.findByRole("button", { name: "Sign in" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Retry" })).toBeNull();
  });
});

it("offers Connect with nothing connected, and gives it focus back when its panel closes", async () => {
  setup(null, []);
  await waitFor(() => expect(screen.getByRole("button", { name: "Connect GitHub" })).toBeEnabled());
  expect(within(row("Google Drive")).queryByRole("button", { name: /Sync now/ })).toBeNull();
  fireEvent.click(screen.getByRole("button", { name: "Connect Google Drive" }));
  expect(screen.getByRole("heading", { name: "Google Drive" })).toHaveFocus();
  fireEvent.click(screen.getByRole("button", { name: "Back to Connectors" }));
  expect(screen.getByRole("button", { name: "Connect Google Drive" })).toHaveFocus();
});

it("opens the only folder on its own settings", async () => {
  setup(null, [folder("hr")]);
  await screen.findByText("Up to date, 1 hour ago");
  fireEvent.click(screen.getByRole("button", { name: "Manage Google Drive" }));
  expect(screen.getByRole("heading", { name: "Folder hr" })).toHaveFocus();
});

it("says so with Retry when a connector's state can't be read, and still opens its panel", async () => {
  vi.spyOn(console, "error").mockImplementation(() => {});
  actions.loadGithubConnectorAction.mockRejectedValueOnce(new Error("offline"));
  setup(github(), []);
  const alert = await screen.findByRole("alert");
  expect(screen.getByRole("button", { name: "Manage GitHub" })).toBeEnabled();
  fireEvent.click(within(alert).getByRole("button", { name: "Retry" }));
  expect(await screen.findByText("Up to date, 2 hours ago")).toBeInTheDocument();
});

it("reads nothing where Brain wires no connector, as in the demo", async () => {
  setup(null, [], CONNECTORS.map((connector) => ({ ...connector, connectable: undefined, status: "not_connected" })));
  expect(screen.getAllByText("Not connected")).toHaveLength(2);
  expect(screen.queryByRole("button")).toBeNull();
  expect(actions.loadGithubConnectorAction).not.toHaveBeenCalled();
  expect(actions.loadDriveConnectorAction).not.toHaveBeenCalled();
});

it("says GitHub and Google Drive aren't set up, with the steps, when this install has no key for them", async () => {
  actions.loadGithubConnectorAction.mockResolvedValue({ ok: true, data: { connector: null, keyReady: false } });
  actions.loadDriveConnectorAction.mockResolvedValue({ ok: true, data: { shareAddress: null, folders: [] } });
  render(<ConnectorsSection connectors={CONNECTORS.map((connector) => ({ ...connector, status: "not_connected" }))} onPanel={vi.fn()} panel={null} />);
  expect(await screen.findByText("GitHub isn't set up yet. The operator needs to add its key.")).toBeInTheDocument();
  expect(await screen.findByText("Google Drive isn't set up yet. The operator needs to add its key.")).toBeInTheDocument();
  expect(screen.queryByRole("button", { name: /^Connect/ })).toBeNull();
  const runbook = readFileSync("docs/runbooks/operations.md", "utf8");
  const headings = [...runbook.matchAll(/^## (.+)$/gm)].map(([, title]) => title.toLowerCase().replace(/[^\w\s-]/g, "").replace(/ /g, "-"));
  for (const name of ["GitHub", "Google Drive"]) {
    const href = screen.getByRole("link", { name: `${name} setup steps` }).getAttribute("href")!;
    expect(headings).toContain(new URL(href).hash.slice(1));
  }
});

it("keeps a connected repository manageable after the key is gone", async () => {
  actions.loadGithubConnectorAction.mockResolvedValue({ ok: true, data: { connector: github(), keyReady: false } });
  actions.loadDriveConnectorAction.mockResolvedValue({ ok: true, data: { shareAddress: null, folders: [] } });
  render(<ConnectorsSection connectors={CONNECTORS} onPanel={vi.fn()} panel={null} />);
  await screen.findByText("Up to date, 2 hours ago");
  expect(await screen.findByRole("button", { name: "Manage GitHub" })).toBeInTheDocument();
  expect(screen.queryByRole("link", { name: "GitHub setup steps" })).toBeNull();
});
