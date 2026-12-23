import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

import type { GithubConnectorStatus } from "@/lib/contracts/github-connector";

const actions = vi.hoisted(() => ({
  loadGithubConnectorAction: vi.fn(),
  connectGithubAction: vi.fn(),
  editGithubAction: vi.fn(),
  replaceGithubTokenAction: vi.fn(),
  disconnectGithubAction: vi.fn(),
  syncGithubAction: vi.fn(),
}));
vi.mock("@/app/settings-actions", () => actions);

import { GithubConnector } from "./github-connector";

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
};

function setup() {
  const props = { onBack: vi.fn(), onStatus: vi.fn() };
  const view = render(<GithubConnector {...props} />);
  return { ...props, view };
}

function type(label: string, value: string) {
  fireEvent.change(screen.getByLabelText(label), { target: { value } });
}

beforeEach(() => {
  for (const action of Object.values(actions)) action.mockReset();
});

describe("GithubConnector", () => {
  it("connects with engineering preselected and clears the token after", async () => {
    actions.loadGithubConnectorAction.mockResolvedValue({ ok: true, data: { connector: null } });
    actions.connectGithubAction.mockResolvedValue({ ok: true, data: { outcome: "updated", connector: CONNECTED } });
    const { onStatus } = setup();
    await screen.findByRole("button", { name: "Connect GitHub" });
    expect(screen.getByRole("button", { name: /Engineering/ })).toHaveAttribute("aria-pressed", "true");
    expect(screen.getByLabelText("Fine-grained token")).toHaveAttribute("type", "password");
    type("Repository", "brightwell-synthetic/handbook");
    type("Path prefix", "docs");
    type("Fine-grained token", TOKEN);
    fireEvent.click(screen.getByRole("button", { name: "Connect GitHub" }));
    await screen.findByText("Connected");
    expect(actions.connectGithubAction).toHaveBeenCalledWith({
      repository: "brightwell-synthetic/handbook",
      branch: "",
      pathPrefix: "docs",
      readers: { kind: "departments", names: ["engineering"] },
      token: TOKEN,
      revision: null,
    });
    expect(onStatus).toHaveBeenCalledWith("connected");
    expect(screen.getByText("Stored")).toBeInTheDocument();
    expect(document.body.textContent).not.toContain(TOKEN);
  });

  it("links to GitHub's own token page, read-only and for the repository's owner", async () => {
    actions.loadGithubConnectorAction.mockResolvedValue({ ok: true, data: { connector: null } });
    setup();
    const link = await screen.findByRole("link", { name: "Create a token on GitHub" });
    const page = "https://github.com/settings/personal-access-tokens/new?name=Useful+Brain+sync&contents=read";
    expect(link).toHaveAttribute("href", page);
    type("Repository", "brightwell-synthetic");
    expect(link).toHaveAttribute("href", page);
    type("Repository", "brightwell-synthetic/handbook");
    expect(link).toHaveAttribute("href", `${page}&target_name=brightwell-synthetic`);
    type("Repository", "a&b=c/handbook");
    expect(new URL(link.getAttribute("href")!).searchParams.get("target_name")).toBe("a&b=c");
    expect(link).toHaveAttribute("rel", "noopener noreferrer");
  });

  it("shows the status without the token, and Brain's edit lock copy on a refused edit", async () => {
    actions.loadGithubConnectorAction.mockResolvedValue({ ok: true, data: { connector: CONNECTED } });
    actions.editGithubAction.mockResolvedValue({
      ok: false,
      error: { code: "INTERNAL_ERROR", message: "Wait for the running sync to finish.", retryable: false },
    });
    setup();
    await screen.findByText("brightwell-synthetic/handbook");
    expect(screen.getByText("Engineering")).toBeInTheDocument();
    expect(screen.getByText("Never")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Edit" }));
    expect(screen.queryByLabelText("Fine-grained token")).toBeNull();
    type("Branch", "release");
    fireEvent.click(screen.getByRole("button", { name: "Save changes" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("Wait for the running sync to finish.");
    expect(actions.editGithubAction).toHaveBeenCalledWith(expect.objectContaining({ branch: "release", revision: 3 }));
  });

  it("asks before disconnecting, then shows the connector disconnected", async () => {
    actions.loadGithubConnectorAction.mockResolvedValue({ ok: true, data: { connector: CONNECTED } });
    actions.disconnectGithubAction.mockResolvedValue({
      ok: true,
      data: { outcome: "updated", connector: { ...CONNECTED, status: "revoked", hasToken: false, revision: 4 } },
    });
    const { onStatus } = setup();
    fireEvent.click(await screen.findByRole("button", { name: "Disconnect" }));
    const confirm = await screen.findByRole("alertdialog", { name: "Disconnect GitHub?" });
    expect(confirm).toHaveTextContent("keeps working until you delete it on GitHub");
    fireEvent.click(within(confirm).getByRole("button", { name: "Disconnect" }));
    await waitFor(() => expect(screen.queryByRole("alertdialog", { name: "Disconnect GitHub?" })).toBeNull());
    expect(screen.getByText("Disconnected")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Connect again" })).toBeInTheDocument();
    expect(onStatus).toHaveBeenCalledWith("not_connected");
  });

  it("closes the confirm when Disconnect fails, so its error shows", async () => {
    actions.loadGithubConnectorAction.mockResolvedValue({ ok: true, data: { connector: CONNECTED } });
    actions.disconnectGithubAction.mockResolvedValue({
      ok: false,
      error: { code: "INTERNAL_ERROR", message: "Couldn't save the GitHub connector.", retryable: true },
    });
    setup();
    fireEvent.click(await screen.findByRole("button", { name: "Disconnect" }));
    const confirm = await screen.findByRole("alertdialog", { name: "Disconnect GitHub?" });
    fireEvent.click(within(confirm).getByRole("button", { name: "Disconnect" }));
    await waitFor(() => expect(screen.queryByRole("alertdialog", { name: "Disconnect GitHub?" })).toBeNull());
    expect(screen.getByRole("alert")).toHaveTextContent("Couldn't save the GitHub connector.");
    expect(screen.getByText("Connected")).toBeInTheDocument();
  });

  it("starts a sync, replays the same key after a failed answer and waits while one is queued", async () => {
    actions.loadGithubConnectorAction.mockResolvedValue({ ok: true, data: { connector: CONNECTED } });
    actions.syncGithubAction
      .mockResolvedValueOnce({ ok: false, error: { code: "INTERNAL_ERROR", message: "Couldn't start the sync.", retryable: true } })
      .mockResolvedValueOnce({
        ok: true,
        data: { outcome: "updated", connector: { ...CONNECTED, lastSync: { status: "queued", errorCode: null, finishedAt: null } } },
      });
    setup();
    fireEvent.click(await screen.findByRole("button", { name: "Sync now" }));
    await screen.findByText("Couldn't start the sync.");
    fireEvent.click(screen.getByRole("button", { name: "Sync now" }));
    await screen.findByText("Sync started. Changed files show up in Sources as a draft to review.");
    const [[first], [second]] = actions.syncGithubAction.mock.calls as [{ idempotencyKey: string }][];
    expect(first.idempotencyKey).toMatch(/^[0-9a-f-]{36}$/);
    expect(second).toEqual(first);
    expect(screen.getByText("Queued")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Syncing" })).toBeDisabled();
  });

  it.each([
    ["TOKEN_REJECTED", "GitHub rejected the token."],
    ["TOKEN_UNREADABLE", "The stored token couldn't be read."],
    ["INTERNAL", "Something went wrong during the sync."],
    ["SOMETHING_NEW", "SOMETHING_NEW"],
  ])("says why the last sync failed (%s)", async (errorCode, reason) => {
    const lastSync = { status: "failed", errorCode, finishedAt: null };
    actions.loadGithubConnectorAction.mockResolvedValue({ ok: true, data: { connector: { ...CONNECTED, lastSync } } });
    setup();
    expect(await screen.findByText("Failed")).toBeInTheDocument();
    expect(screen.getByText(reason)).toBeInTheDocument();
  });

  it("offers Sync now only to a connected repository and shows Brain's refusal", async () => {
    actions.loadGithubConnectorAction.mockResolvedValue({ ok: true, data: { connector: { ...CONNECTED, status: "needs_token" } } });
    const first = setup();
    await screen.findByText("Needs a new token");
    expect(screen.queryByRole("button", { name: "Sync now" })).toBeNull();
    first.view.unmount();

    actions.loadGithubConnectorAction.mockResolvedValue({ ok: true, data: { connector: CONNECTED } });
    actions.syncGithubAction.mockResolvedValue({
      ok: false,
      error: { code: "INTERNAL_ERROR", message: "Promote or discard the current draft first.", retryable: false },
    });
    setup();
    fireEvent.click(await screen.findByRole("button", { name: "Sync now" }));
    await screen.findByText("Promote or discard the current draft first.");
    expect(screen.getByRole("button", { name: "Sync now" })).toBeEnabled();
  });
});
