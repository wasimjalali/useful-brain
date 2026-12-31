import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { GithubConnectorStatus } from "@/lib/contracts/github-connector";

const actions = vi.hoisted(() => ({
  loadGithubConnectorAction: vi.fn(),
  listGithubRepositoriesAction: vi.fn(),
  connectGithubAction: vi.fn(),
  editGithubAction: vi.fn(),
  replaceGithubTokenAction: vi.fn(),
  disconnectGithubAction: vi.fn(),
  syncGithubAction: vi.fn(),
}));
vi.mock("@/app/settings-actions", () => actions);
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: vi.fn() }), usePathname: () => "/chat" }));

import { GithubConnector, useGithub } from "./github-connector";
import { CONNECTOR_POLL_MS } from "./use-connector";

const TOKEN = `github_pat_${"N".repeat(22)}_brightwell${"7".repeat(50)}`;
const CONNECTED: GithubConnectorStatus = {
  status: "connected",
  hasToken: true,
  repository: "brightwell-synthetic/handbook",
  branch: "main",
  pathPrefix: "docs",
  readers: { kind: "departments", names: ["engineering"] },
  revision: 3,
  lastSync: null,
  lastChange: null,
  draftOpen: false,
  unsynced: false,
  failingSince: null,
};
const QUEUED: GithubConnectorStatus = { ...CONNECTED, lastSync: { status: "queued", errorCode: null, finishedAt: null } };
const SYNCED: GithubConnectorStatus = { ...CONNECTED, lastSync: { status: "succeeded", errorCode: null, finishedAt: 1 } };
const HANDBOOK = { repository: "brightwell-synthetic/handbook", defaultBranch: "trunk", private: true };
const RUNBOOKS = { repository: "brightwell-synthetic/runbooks", defaultBranch: "main", private: true };

const loaded = (connector: GithubConnectorStatus | null) => ({ ok: true, data: { connector } });
const updated = (connector: GithubConnectorStatus) => ({ ok: true, data: { outcome: "updated", connector } });
const listed = (repositories: (typeof HANDBOOK)[], more = false) => ({ ok: true, data: { repositories, more } });
const refusal = (message: string, retryable = false) => ({ ok: false, error: { code: "INTERNAL_ERROR", message, retryable } });

function Panel() {
  return <GithubConnector live={useGithub(true)} onBack={() => {}} />;
}

/** Opens the panel on this state. */
function setup(connector: GithubConnectorStatus | null) {
  actions.loadGithubConnectorAction.mockResolvedValue(loaded(connector));
  return render(<Panel />);
}

const type = (label: string, value: string) => fireEvent.change(screen.getByLabelText(label), { target: { value } });
const pasteToken = async () => {
  await screen.findByLabelText("Fine-grained token");
  type("Fine-grained token", TOKEN);
};
const connectButton = () => screen.getByRole("button", { name: "Connect and sync" });

beforeEach(() => {
  for (const action of Object.values(actions)) action.mockReset();
});
afterEach(() => vi.useRealTimers());

describe("connecting", () => {
  it("offers no form without Brain's key, only the steps to add it", async () => {
    actions.loadGithubConnectorAction.mockResolvedValue({ ok: true, data: { connector: null, keyReady: false } });
    render(<Panel />);
    expect(await screen.findByText("GitHub isn't set up yet. The operator needs to add its key.")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Open the setup steps" })).toBeInTheDocument();
    expect(screen.queryByLabelText("Fine-grained token")).toBeNull();
  });

  it("lists what the token can read, picks the only one with its default branch, and shows the first sync", async () => {
    actions.listGithubRepositoriesAction.mockResolvedValue(listed([HANDBOOK]));
    actions.connectGithubAction.mockResolvedValue(updated(QUEUED));
    setup(null);
    await pasteToken();
    expect(screen.getByLabelText("Fine-grained token")).toHaveAttribute("type", "password");
    expect(await screen.findByRole("radio", { name: HANDBOOK.repository })).toBeChecked();
    expect(screen.getByText("Syncs Markdown and text files on trunk.")).toBeInTheDocument();
    expect(screen.queryByLabelText("Branch")).toBeNull();
    expect(screen.getByRole("button", { name: /Engineering/ })).toHaveAttribute("aria-pressed", "true");
    fireEvent.click(connectButton());
    expect(await screen.findByText("First sync queued")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Syncing" })).toBeDisabled();
    expect(actions.listGithubRepositoriesAction).toHaveBeenCalledExactlyOnceWith({ token: TOKEN });
    expect(actions.connectGithubAction).toHaveBeenCalledExactlyOnceWith({
      repository: HANDBOOK.repository,
      branch: "trunk",
      pathPrefix: "",
      readers: { kind: "departments", names: ["engineering"] },
      token: TOKEN,
      revision: null,
    });
    expect(screen.getByRole("heading", { name: "GitHub" })).toHaveFocus();
    expect(document.body.innerHTML).not.toContain(TOKEN);
  });

  it("leaves the pick to the admin with several, and tucks branch and folder under More options", async () => {
    actions.listGithubRepositoriesAction.mockResolvedValue(listed([HANDBOOK, RUNBOOKS]));
    actions.connectGithubAction.mockResolvedValue(refusal("That branch doesn't exist."));
    setup(null);
    await pasteToken();
    const runbooks = await screen.findByRole("radio", { name: RUNBOOKS.repository });
    expect(runbooks).not.toBeChecked();
    expect(connectButton()).toBeDisabled();
    fireEvent.click(runbooks);
    fireEvent.click(screen.getByRole("button", { name: "More options" }));
    expect(screen.getByLabelText("Branch")).toHaveValue("main");
    type("Folder", "docs");
    fireEvent.click(connectButton());
    expect(await screen.findByRole("alert")).toHaveTextContent("That branch doesn't exist.");
    expect(actions.connectGithubAction).toHaveBeenCalledWith(
      expect.objectContaining({ repository: RUNBOOKS.repository, branch: "main", pathPrefix: "docs" }),
    );
    expect(runbooks).toBeChecked();
  });

  it("takes a pasted link for a repository that isn't listed, with the branch and folder it names", async () => {
    actions.listGithubRepositoriesAction.mockResolvedValue(listed([HANDBOOK, RUNBOOKS]));
    actions.connectGithubAction.mockResolvedValue(updated(QUEUED));
    setup(null);
    await pasteToken();
    await screen.findByRole("radio", { name: RUNBOOKS.repository });
    type("Repository", "https://github.com/brightwell-synthetic/wiki/tree/release/guides");
    expect(screen.getByRole("radio", { name: /brightwell-synthetic\/wiki/ })).toBeChecked();
    expect(screen.getByLabelText("Branch")).toHaveValue("release");
    expect(screen.getByLabelText("Folder")).toHaveValue("guides");
    // Clearing the field takes the link's repository with it.
    type("Repository", "");
    expect(connectButton()).toBeDisabled();
    type("Repository", "https://github.com/brightwell-synthetic/wiki");
    fireEvent.click(connectButton());
    await screen.findByText("First sync queued");
    expect(actions.connectGithubAction).toHaveBeenCalledWith(
      expect.objectContaining({ repository: "brightwell-synthetic/wiki", branch: "", pathPrefix: "" }),
    );
  });

  it("narrows the list as you type, and a whole name that isn't listed is its own pick", async () => {
    actions.listGithubRepositoriesAction.mockResolvedValue(listed([HANDBOOK]));
    actions.connectGithubAction.mockResolvedValue(updated(QUEUED));
    setup(null);
    await pasteToken();
    expect(await screen.findByRole("radio", { name: HANDBOOK.repository })).toBeChecked();
    type("Repository", "brightwell-synthetic/");
    expect(screen.getByRole("radio", { name: HANDBOOK.repository })).toBeChecked();
    // Part of a listed name and a repository of its own: what's typed is what connects.
    type("Repository", "brightwell-synthetic/hand");
    expect(screen.getByRole("radio", { name: HANDBOOK.repository })).not.toBeChecked();
    expect(screen.getByRole("radio", { name: /^brightwell-synthetic\/hand ?As typed$/ })).toBeChecked();
    fireEvent.click(connectButton());
    await screen.findByText("First sync queued");
    expect(actions.connectGithubAction).toHaveBeenCalledWith(expect.objectContaining({ repository: "brightwell-synthetic/hand", branch: "" }));
  });

  it("picks nothing by itself from a list that answers after something is typed", async () => {
    let answer: (result: unknown) => void = () => {};
    actions.listGithubRepositoriesAction.mockReturnValue(new Promise((resolve) => (answer = resolve)));
    setup(null);
    await pasteToken();
    type("Repository", "hand");
    await waitFor(() => expect(actions.listGithubRepositoriesAction).toHaveBeenCalled());
    await act(async () => answer(listed([HANDBOOK])));
    expect(await screen.findByRole("radio", { name: HANDBOOK.repository })).not.toBeChecked();
    expect(connectButton()).toBeDisabled();
  });

  it("drops a pick from the old token's list when the token changes, and keeps what was typed", async () => {
    actions.listGithubRepositoriesAction.mockResolvedValueOnce(listed([HANDBOOK])).mockResolvedValue(listed([RUNBOOKS, { ...RUNBOOKS, repository: "brightwell-synthetic/wiki" }]));
    setup(null);
    await pasteToken();
    expect(await screen.findByRole("radio", { name: HANDBOOK.repository })).toBeChecked();
    type("Fine-grained token", `${TOKEN}2`);
    expect(await screen.findByRole("radio", { name: RUNBOOKS.repository })).not.toBeChecked();
    expect(screen.queryByRole("radio", { name: HANDBOOK.repository })).toBeNull();
    expect(connectButton()).toBeDisabled();
    type("Repository", RUNBOOKS.repository);
    expect(screen.getByRole("radio", { name: RUNBOOKS.repository })).toBeChecked();
    type("Fine-grained token", `${TOKEN}3`);
    expect(screen.getByRole("radio", { name: new RegExp(RUNBOOKS.repository) })).toBeChecked();
  });

  it("gives focus back to the button when Brain refuses to connect", async () => {
    actions.listGithubRepositoriesAction.mockResolvedValue(listed([HANDBOOK]));
    // A browser drops focus from a button that's disabled; jsdom doesn't.
    actions.connectGithubAction.mockImplementation(async () => {
      (document.activeElement as HTMLElement).blur();
      return refusal("That branch doesn't exist.");
    });
    setup(null);
    await pasteToken();
    await screen.findByRole("radio", { name: HANDBOOK.repository });
    connectButton().focus();
    fireEvent.click(connectButton());
    await screen.findByRole("alert");
    await waitFor(() => expect(connectButton()).toHaveFocus());
  });

  it("says when GitHub refuses the token or doesn't answer, and asks again only on Retry", async () => {
    actions.listGithubRepositoriesAction
      .mockResolvedValueOnce(refusal("GitHub didn't answer. Try again.", true))
      .mockResolvedValueOnce(refusal("GitHub refused this token. Create a new one and paste it here."));
    setup(null);
    await pasteToken();
    fireEvent.click(await screen.findByRole("button", { name: "Retry" }));
    expect(await screen.findByText("GitHub refused this token. Create a new one and paste it here.")).toBeInTheDocument();
    expect(screen.getByLabelText("Fine-grained token")).toHaveAccessibleDescription(/GitHub refused this token/);
    expect(screen.queryByRole("button", { name: "Retry" })).toBeNull();
    expect(actions.listGithubRepositoriesAction).toHaveBeenCalledTimes(2);
  });

  it("asks GitHub nothing for text that isn't a fine-grained token", async () => {
    vi.useFakeTimers();
    setup(null);
    await act(() => vi.advanceTimersByTimeAsync(0));
    type("Fine-grained token", `ghp_${"a".repeat(36)}`);
    await act(() => vi.advanceTimersByTimeAsync(1000));
    expect(screen.getByText("Use a fine-grained token. It starts with github_pat_.")).toBeInTheDocument();
    expect(actions.listGithubRepositoriesAction).not.toHaveBeenCalled();
  });

  it("links to GitHub's own token page, read-only and for the repository's owner once it's known", async () => {
    setup(null);
    const link = await screen.findByRole("link", { name: "Create a token on GitHub" });
    const page = "https://github.com/settings/personal-access-tokens/new?name=Useful+Brain+sync&contents=read";
    expect(link).toHaveAttribute("href", page);
    type("Repository", "brightwell-synthetic/handbook");
    expect(link).toHaveAttribute("href", `${page}&target_name=brightwell-synthetic`);
    expect(link).toHaveAttribute("rel", "noopener noreferrer");
  });

  it("opens a disconnected repository straight on its form, which only needs a token", async () => {
    actions.listGithubRepositoriesAction.mockResolvedValue(listed([RUNBOOKS, HANDBOOK]));
    actions.connectGithubAction.mockResolvedValue(updated(QUEUED));
    setup({ ...CONNECTED, status: "revoked", hasToken: false });
    await pasteToken();
    await screen.findByRole("radio", { name: RUNBOOKS.repository });
    expect(screen.getByRole("radio", { name: HANDBOOK.repository })).toBeChecked();
    fireEvent.click(connectButton());
    await screen.findByText("First sync queued");
    expect(actions.connectGithubAction).toHaveBeenCalledWith({
      repository: CONNECTED.repository,
      branch: "main",
      pathPrefix: "docs",
      readers: CONNECTED.readers,
      token: TOKEN,
      revision: 3,
    });
  });
});

describe("the connected repository", () => {
  it("shows a sync's progress and result without a refresh", async () => {
    vi.useFakeTimers();
    const tick = (ms: number) => act(() => vi.advanceTimersByTimeAsync(ms));
    setup(QUEUED);
    await tick(0);
    expect(screen.getByText("First sync queued")).toBeInTheDocument();
    actions.loadGithubConnectorAction.mockResolvedValue(
      loaded({
        ...CONNECTED,
        lastSync: { status: "succeeded", errorCode: null, finishedAt: Date.now() },
        lastChange: { at: Date.now(), outcome: "ready", outdated: false, changes: [{ kind: "added", name: "docs/deploys.md" }] },
        draftOpen: true,
      }),
    );
    await tick(CONNECTOR_POLL_MS);
    expect(screen.getByText("A draft is ready to promote")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Open Sources" })).toHaveAttribute("href", "/admin/sources");
    expect(within(screen.getByRole("region", { name: "What changed" })).getByText("docs/deploys.md")).toBeInTheDocument();
    const reads = actions.loadGithubConnectorAction.mock.calls.length;
    await tick(CONNECTOR_POLL_MS * 3);
    expect(actions.loadGithubConnectorAction).toHaveBeenCalledTimes(reads);
  });

  it("changes only the readers in their row, against the revision on screen", async () => {
    actions.editGithubAction.mockResolvedValue(updated({ ...CONNECTED, readers: { kind: "everyone" }, revision: 4 }));
    setup(CONNECTED);
    fireEvent.click(await screen.findByRole("button", { name: "Edit readers" }));
    expect(screen.getByText("brightwell-synthetic/handbook, docs on main")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("radio", { name: "Everyone" }));
    fireEvent.click(screen.getByRole("button", { name: "Save readers" }));
    await waitFor(() => expect(screen.getByRole("button", { name: "Edit readers" })).toHaveFocus());
    expect(screen.getByText("Everyone")).toBeInTheDocument();
    expect(actions.editGithubAction).toHaveBeenCalledExactlyOnceWith({
      repository: CONNECTED.repository,
      branch: "main",
      pathPrefix: "docs",
      readers: { kind: "everyone" },
      revision: 3,
    });
  });

  it.each([
    ["Edit readers", "Save readers", actions.editGithubAction],
    ["Edit repository", "Save repository", actions.editGithubAction],
    ["Replace token", "Save token", actions.replaceGithubTokenAction],
  ])("sends the revision a form was opened on, even after a newer one is read (%s)", async (open, save, action) => {
    vi.useFakeTimers();
    const tick = (ms: number) => act(() => vi.advanceTimersByTimeAsync(ms));
    const newer: GithubConnectorStatus = { ...CONNECTED, branch: "release", revision: 5 };
    action.mockResolvedValue({ ok: true, data: { outcome: "stale", connector: newer } });
    setup(QUEUED);
    await tick(0);
    fireEvent.click(screen.getByRole("button", { name: open }));
    if (open === "Replace token") type("Fine-grained token", TOKEN);
    actions.loadGithubConnectorAction.mockResolvedValue(loaded(newer));
    await tick(CONNECTOR_POLL_MS);
    fireEvent.click(screen.getByRole("button", { name: save }));
    await tick(0);
    expect(action).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ revision: 3 }));
    expect(screen.getByText("Someone changed this connector first. Check it and try again.")).toBeInTheDocument();
  });

  it("says saved readers aren't live yet, with Sync now next", async () => {
    actions.editGithubAction.mockResolvedValue(updated({ ...SYNCED, readers: { kind: "everyone" }, revision: 4, unsynced: true }));
    setup(SYNCED);
    fireEvent.click(await screen.findByRole("button", { name: "Edit readers" }));
    fireEvent.click(screen.getByRole("radio", { name: "Everyone" }));
    fireEvent.click(screen.getByRole("button", { name: "Save readers" }));
    expect(await screen.findByText("Changes not synced yet")).toBeInTheDocument();
    expect(screen.queryByText(/Up to date/)).toBeNull();
    expect(screen.getByRole("button", { name: "Sync now" })).toBeEnabled();
  });

  it("keeps the form open with Brain's reason when an edit is refused", async () => {
    actions.editGithubAction.mockResolvedValue(refusal("Wait for the running sync to finish."));
    setup(CONNECTED);
    fireEvent.click(await screen.findByRole("button", { name: "Edit repository" }));
    type("Branch", "release");
    fireEvent.click(screen.getByRole("button", { name: "Save repository" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("Wait for the running sync to finish.");
    expect(screen.getByLabelText("Branch")).toHaveValue("release");
    expect(actions.editGithubAction).toHaveBeenCalledWith(expect.objectContaining({ branch: "release", revision: 3 }));
  });

  it("opens on the token field when GitHub refused the old one, and forgets the new one once it's saved", async () => {
    actions.replaceGithubTokenAction.mockResolvedValue(updated(QUEUED));
    actions.loadGithubConnectorAction.mockResolvedValue(loaded({ ...CONNECTED, status: "needs_token" }));
    function Opened() {
      const live = useGithub(true);
      return live.data ? <GithubConnector live={live} onBack={() => {}} /> : null;
    }
    render(<Opened />);
    const field = await screen.findByLabelText("Fine-grained token");
    await waitFor(() => expect(field).toHaveFocus());
    expect(field).toHaveValue("");
    fireEvent.change(field, { target: { value: TOKEN } });
    fireEvent.click(screen.getByRole("button", { name: "Save and sync" }));
    expect(await screen.findByText("First sync queued")).toBeInTheDocument();
    expect(actions.replaceGithubTokenAction).toHaveBeenCalledExactlyOnceWith({ token: TOKEN, revision: 3 });
    expect(screen.queryByLabelText("Fine-grained token")).toBeNull();
  });

  it("asks before disconnecting, then offers the way back", async () => {
    actions.disconnectGithubAction.mockResolvedValue(updated({ ...CONNECTED, status: "revoked", hasToken: false, revision: 4 }));
    setup(CONNECTED);
    fireEvent.click(await screen.findByRole("button", { name: "Disconnect" }));
    const confirm = await screen.findByRole("alertdialog", { name: "Disconnect GitHub?" });
    expect(confirm).toHaveTextContent("keeps working until you delete it on GitHub");
    expect(actions.disconnectGithubAction).not.toHaveBeenCalled();
    fireEvent.click(within(confirm).getByRole("button", { name: "Disconnect" }));
    await waitFor(() => expect(screen.queryByRole("alertdialog")).toBeNull());
    expect(screen.getByText("Disconnected")).toBeInTheDocument();
    expect(connectButton()).toBeInTheDocument();
  });

  it("closes the confirm when Disconnect fails, so its error shows", async () => {
    actions.disconnectGithubAction.mockResolvedValue(refusal("Couldn't save the GitHub connector.", true));
    setup(CONNECTED);
    fireEvent.click(await screen.findByRole("button", { name: "Disconnect" }));
    fireEvent.click(within(await screen.findByRole("alertdialog")).getByRole("button", { name: "Disconnect" }));
    await waitFor(() => expect(screen.queryByRole("alertdialog")).toBeNull());
    expect(screen.getByRole("alert")).toHaveTextContent("Couldn't save the GitHub connector.");
    expect(screen.getByRole("button", { name: "Disconnect" })).toBeInTheDocument();
  });

  it("shows whose change won when someone else changed it first", async () => {
    actions.editGithubAction.mockResolvedValue({ ok: true, data: { outcome: "stale", connector: { ...CONNECTED, branch: "release", revision: 5 } } });
    setup(CONNECTED);
    fireEvent.click(await screen.findByRole("button", { name: "Edit repository" }));
    fireEvent.click(screen.getByRole("button", { name: "Save repository" }));
    expect(await screen.findByText("Someone changed this connector first. Check it and try again.")).toBeInTheDocument();
    expect(screen.getByText("brightwell-synthetic/handbook, docs on release")).toBeInTheDocument();
  });
});
