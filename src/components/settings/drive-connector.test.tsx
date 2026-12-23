import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { DriveFolderStatus } from "@/lib/contracts/drive-connector";

const actions = vi.hoisted(() => ({
  loadDriveConnectorAction: vi.fn(),
  connectDriveAction: vi.fn(),
  setDriveReadersAction: vi.fn(),
  setDriveAutoPublishAction: vi.fn(),
  syncDriveAction: vi.fn(),
  changeDriveFolderAction: vi.fn(),
}));
const nav = vi.hoisted(() => ({ refresh: vi.fn() }));
vi.mock("@/app/settings-actions", () => actions);
vi.mock("next/navigation", () => ({ useRouter: () => nav, usePathname: () => "/admin/sources" }));

import { DRIVE_POLL_MS, DriveConnector } from "./drive-connector";

const ADDRESS = "drive-sync@brightwell-synthetic.iam.gserviceaccount.com";
const AT = Date.UTC(2026, 11, 9, 9, 30);
const HR: DriveFolderStatus = {
  id: "hr",
  name: "HR policies",
  url: "https://drive.google.com/drive/folders/hr",
  state: "connected",
  readers: { kind: "departments", names: ["hr"] },
  autoPublish: { on: false, by: null, stopped: false, held: false },
  revision: 3,
  documents: 12,
  waiting: false,
  nextCheckAt: null,
  lastSync: { status: "succeeded", startedAt: AT, finishedAt: AT, error: null },
  lastChange: { at: AT, changes: [{ kind: "changed", name: "Leave policy" }], outcome: "published", autoPublished: true },
  issues: [],
};
const RUNNING: DriveFolderStatus = { ...HR, lastSync: { status: "running", startedAt: AT, finishedAt: null, error: null } };

const loaded = (folders: DriveFolderStatus[], shareAddress: string | null = ADDRESS) => ({ ok: true, data: { shareAddress, folders } });
const updated = (folder: DriveFolderStatus) => ({ ok: true, data: { outcome: "updated", folder } });
const refusal = (message: string, retryable = false) => ({ ok: false, error: { code: "INTERNAL_ERROR", message, retryable } });

function setup() {
  const props = { onBack: vi.fn(), onStatus: vi.fn() };
  return { ...props, view: render(<DriveConnector {...props} />) };
}

/** Opens the panel on one folder's own view. */
async function openFolder(folder: DriveFolderStatus) {
  actions.loadDriveConnectorAction.mockResolvedValue(loaded([folder]));
  const rendered = setup();
  fireEvent.click(await screen.findByRole("button", { name: `Manage ${folder.name}` }));
  return rendered;
}

beforeEach(() => {
  for (const action of Object.values(actions)) action.mockReset();
  nav.refresh.mockReset();
});
afterEach(() => vi.useRealTimers());

describe("connecting a folder", () => {
  it("shows the form at once with no folders, and connects only once readers are picked", async () => {
    actions.loadDriveConnectorAction.mockResolvedValue(loaded([]));
    actions.connectDriveAction.mockResolvedValue(updated({ ...HR, documents: 0, lastChange: null, lastSync: { ...RUNNING.lastSync!, status: "queued" } }));
    const { onStatus } = setup();
    fireEvent.change(await screen.findByLabelText("Folder link"), { target: { value: HR.url } });
    expect(screen.getByText(ADDRESS)).toBeInTheDocument();
    for (const radio of screen.getAllByRole("radio")) expect(radio).toHaveAttribute("aria-checked", "false");
    const connect = screen.getByRole("button", { name: "Connect and sync" });
    expect(connect).toBeDisabled();
    fireEvent.click(screen.getByRole("radio", { name: "Departments" }));
    expect(connect).toBeDisabled();
    fireEvent.click(screen.getByRole("button", { name: "HR" }));
    fireEvent.click(connect);
    expect(await screen.findByText("First sync queued")).toBeInTheDocument();
    expect(actions.connectDriveAction).toHaveBeenCalledExactlyOnceWith({
      link: HR.url,
      readers: { kind: "departments", names: ["hr"] },
    });
    expect(screen.getByRole("heading", { name: "HR policies" })).toHaveFocus();
    expect(onStatus).toHaveBeenLastCalledWith("connected");
  });

  it("keeps what was typed when Brain refuses the link", async () => {
    actions.loadDriveConnectorAction.mockResolvedValue(loaded([]));
    actions.connectDriveAction.mockResolvedValue(refusal("That link opens a file. Paste the link of a folder."));
    setup();
    fireEvent.change(await screen.findByLabelText("Folder link"), { target: { value: HR.url } });
    fireEvent.click(screen.getByRole("radio", { name: "Everyone" }));
    fireEvent.click(screen.getByRole("button", { name: "Connect and sync" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("That link opens a file. Paste the link of a folder.");
    expect(screen.getByLabelText("Folder link")).toHaveValue(HR.url);
    expect(screen.getByRole("radio", { name: "Everyone" })).toHaveAttribute("aria-checked", "true");
  });

  it("says the operator has to add the key, with no form", async () => {
    actions.loadDriveConnectorAction.mockResolvedValue(loaded([], null));
    setup();
    expect(await screen.findByText("Google Drive isn't set up yet. The operator needs to add its key.")).toBeInTheDocument();
    expect(screen.queryByLabelText("Folder link")).toBeNull();
  });

  it("lists a disconnected folder apart and connects it again with its link and readers", async () => {
    actions.loadDriveConnectorAction.mockResolvedValue(loaded([{ ...HR, state: "disconnected" }]));
    actions.connectDriveAction.mockResolvedValue(updated(RUNNING));
    const { onStatus } = setup();
    fireEvent.click(await screen.findByRole("button", { name: "Connect again, HR policies" }));
    expect(onStatus).toHaveBeenLastCalledWith("not_connected");
    expect(screen.queryByLabelText("Folder link")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Connect and sync" }));
    expect(await screen.findByText("Syncing", { selector: "span" })).toBeInTheDocument();
    expect(actions.connectDriveAction).toHaveBeenCalledWith({ link: HR.url, readers: HR.readers });
  });
});

describe("one folder", () => {
  it("shows what changed, folds a long list and links each file that didn't sync", async () => {
    const changes = Array.from({ length: 7 }, (_, index) => ({ kind: "added" as const, name: `Policy ${index + 1}` }));
    await openFolder({
      ...HR,
      lastChange: { ...HR.lastChange!, changes },
      issues: [
        { name: "Recording.mp4", url: "https://drive.google.com/file/d/rec/view", reason: "This file type isn't synced." },
        { name: "Odd link", url: "javascript:alert(1)", reason: "This is a shortcut." },
      ],
    });
    const changed = screen.getByRole("region", { name: "What changed" });
    expect(changed).toHaveTextContent(/7 added.*Published by itself/);
    expect(within(changed).queryByText("Policy 6")).toBeNull();
    fireEvent.click(within(changed).getByRole("button", { name: "Show all 7 files" }));
    expect(within(changed).getByText("Policy 7")).toBeInTheDocument();
    expect(screen.getByText("2 files didn't sync")).toBeInTheDocument();
    const link = screen.getByRole("link", { name: "Open Recording.mp4 in Google Drive" });
    expect(link).toHaveAttribute("target", "_blank");
    expect(link).toHaveAttribute("rel", "noopener noreferrer");
    expect(screen.getByText("Odd link")).toBeInTheDocument();
    expect(screen.queryByRole("link", { name: /Odd link/ })).toBeNull();
  });

  it("links a ready draft to Sources and reads that page again when it's already behind Settings", async () => {
    await openFolder({ ...HR, lastChange: { ...HR.lastChange!, outcome: "ready", autoPublished: false } });
    expect(screen.getByText("A draft is ready to promote")).toBeInTheDocument();
    const link = screen.getByRole("link", { name: "Open Sources" });
    expect(link).toHaveAttribute("href", "/admin/sources");
    link.addEventListener("click", (event) => event.preventDefault());
    fireEvent.click(link);
    expect(nav.refresh).toHaveBeenCalledOnce();
  });

  it("shows the address again when a sync failed, since the reason can ask to share it", async () => {
    const error = "Useful Brain can't open this folder any more. Share it with the address above again. Nothing was removed.";
    await openFolder({ ...HR, lastSync: { status: "failed", startedAt: AT, finishedAt: AT, error } });
    expect(screen.getAllByText(error)).toHaveLength(1);
    expect(screen.getByText(ADDRESS)).toBeInTheDocument();
  });

  it("replays the same sync key after a failed answer, then waits while the sync runs", async () => {
    actions.syncDriveAction.mockResolvedValueOnce(refusal("Google Drive didn't answer. Try again.", true)).mockResolvedValueOnce(updated(RUNNING));
    await openFolder(HR);
    fireEvent.click(screen.getByRole("button", { name: "Sync now" }));
    await screen.findByText("Google Drive didn't answer. Try again.");
    fireEvent.click(screen.getByRole("button", { name: "Sync now" }));
    expect(await screen.findByRole("button", { name: "Syncing" })).toBeDisabled();
    const [first, second] = actions.syncDriveAction.mock.calls;
    expect(first).toEqual(["hr", { idempotencyKey: expect.stringMatching(/^[0-9a-f-]{36}$/) }]);
    expect(second).toEqual(first);
  });

  it("pauses and resumes on one button that keeps focus", async () => {
    actions.changeDriveFolderAction.mockResolvedValueOnce(updated({ ...HR, state: "paused" })).mockResolvedValueOnce(updated(HR));
    await openFolder(HR);
    const pause = screen.getByRole("button", { name: "Pause" });
    pause.focus();
    fireEvent.click(pause);
    const resume = await screen.findByRole("button", { name: "Resume" });
    await waitFor(() => expect(resume).toHaveFocus());
    expect(screen.queryByRole("button", { name: "Sync now" })).toBeNull();
    fireEvent.click(resume);
    await screen.findByRole("button", { name: "Pause" });
    expect(actions.changeDriveFolderAction.mock.calls).toEqual([["hr", "pause"], ["hr", "resume"]]);
  });

  it("saves readers against the revision the form opened on and goes back to Edit", async () => {
    actions.setDriveReadersAction.mockResolvedValue(updated({ ...HR, readers: { kind: "everyone" }, revision: 4 }));
    await openFolder(HR);
    fireEvent.click(screen.getByRole("button", { name: "Edit readers" }));
    fireEvent.click(screen.getByRole("radio", { name: "Everyone" }));
    fireEvent.click(screen.getByRole("button", { name: "Save readers" }));
    await waitFor(() => expect(screen.getByRole("button", { name: "Edit readers" })).toHaveFocus());
    expect(screen.getByText("Everyone")).toBeInTheDocument();
    expect(actions.setDriveReadersAction).toHaveBeenCalledWith("hr", { readers: { kind: "everyone" }, revision: 3 });
  });
});

describe("publish when checks pass", () => {
  it("is off by default, and a stale revision changes nothing but shows who was first", async () => {
    const theirs = { ...HR, revision: 4, autoPublish: { on: true, by: "Priya Shah", stopped: false, held: false } };
    actions.setDriveAutoPublishAction.mockResolvedValue({ ok: true, data: { outcome: "stale", folder: theirs } });
    await openFolder(HR);
    const toggle = screen.getByRole("switch", { name: "Publish when checks pass" });
    expect(toggle).not.toBeChecked();
    fireEvent.click(toggle);
    expect(await screen.findByText("Someone changed this folder first. Check it and try again.")).toBeInTheDocument();
    expect(actions.setDriveAutoPublishAction).toHaveBeenCalledExactlyOnceWith("hr", { on: true, revision: 3 });
    expect(toggle).toBeChecked();
    expect(screen.getByText(/Turned on by Priya Shah\./)).toBeInTheDocument();
  });

  it("says publishing is paused when its admin left, and turns on again under the current one", async () => {
    actions.setDriveAutoPublishAction.mockResolvedValue(updated({ ...HR, autoPublish: { on: true, by: "Jordan Ellis", stopped: false, held: false } }));
    await openFolder({ ...HR, autoPublish: { on: true, by: "Priya Shah", stopped: true, held: false } });
    expect(screen.getByRole("alert")).toHaveTextContent(
      "Publishing is paused because Priya Shah isn't an admin any more. Turning it on again puts it under your name.",
    );
    fireEvent.click(screen.getByRole("button", { name: "Turn on again" }));
    expect(await screen.findByText(/Turned on by Jordan Ellis\./)).toBeInTheDocument();
    expect(actions.setDriveAutoPublishAction).toHaveBeenCalledWith("hr", { on: true, revision: 3 });
  });
});

describe("disconnecting", () => {
  it("says what stays live beside the button, disconnects in one click and offers the way back", async () => {
    actions.changeDriveFolderAction.mockResolvedValue(updated({ ...HR, state: "disconnected" }));
    await openFolder(HR);
    expect(
      screen.getByText("Disconnect stops syncing. The 12 documents already synced stay live until you delete them in Sources."),
    ).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Disconnect" }));
    expect(await screen.findByText("12 documents still live, not updating.")).toBeInTheDocument();
    expect(actions.changeDriveFolderAction).toHaveBeenCalledExactlyOnceWith("hr", "disconnect");
    await waitFor(() => expect(screen.getByRole("heading", { name: "HR policies" })).toHaveFocus());
    expect(screen.getByRole("link", { name: "Open Sources" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Disconnect" })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Connect again" }));
    expect(await screen.findByRole("button", { name: "Connect and sync" })).toBeEnabled();
  });
});

describe("reading again while a sync runs", () => {
  const load = actions.loadDriveConnectorAction;
  const tick = (ms: number) => act(() => vi.advanceTimersByTimeAsync(ms));

  it("reads every 5 seconds, never two at once, and stops when the sync settles", async () => {
    vi.useFakeTimers();
    load.mockResolvedValueOnce(loaded([RUNNING]));
    setup();
    await tick(0);
    let answer: (value: unknown) => void = () => {};
    load.mockReturnValueOnce(new Promise((resolve) => (answer = resolve)));
    await tick(DRIVE_POLL_MS);
    expect(load).toHaveBeenCalledTimes(2);
    await tick(DRIVE_POLL_MS * 3);
    expect(load).toHaveBeenCalledTimes(2);
    answer(loaded([RUNNING]));
    await tick(0);
    load.mockResolvedValueOnce(loaded([HR]));
    await tick(DRIVE_POLL_MS);
    expect(load).toHaveBeenCalledTimes(3);
    expect(screen.getByText("Up to date")).toBeInTheDocument();
    await tick(DRIVE_POLL_MS * 3);
    expect(load).toHaveBeenCalledTimes(3);
  });

  it("stops when the panel closes", async () => {
    vi.useFakeTimers();
    load.mockResolvedValue(loaded([RUNNING]));
    const { view } = setup();
    await tick(0);
    view.unmount();
    await tick(DRIVE_POLL_MS * 2);
    expect(load).toHaveBeenCalledTimes(1);
  });

  it("drops a read that started before a change, so the old state never comes back", async () => {
    vi.useFakeTimers();
    load.mockResolvedValueOnce(loaded([RUNNING]));
    setup();
    await tick(0);
    fireEvent.click(screen.getByRole("button", { name: "Manage HR policies" }));
    let answer: (value: unknown) => void = () => {};
    load.mockReturnValueOnce(new Promise((resolve) => (answer = resolve)));
    await tick(DRIVE_POLL_MS);
    actions.changeDriveFolderAction.mockResolvedValue(updated({ ...RUNNING, state: "paused" }));
    fireEvent.click(screen.getByRole("button", { name: "Pause" }));
    await tick(0);
    answer(loaded([RUNNING]));
    await tick(0);
    expect(screen.getByRole("button", { name: "Resume" })).toBeInTheDocument();
  });
});

it("offers Retry when the folders couldn't load", async () => {
  actions.loadDriveConnectorAction
    .mockResolvedValueOnce(refusal("Couldn't load Google Drive. Try again.", true))
    .mockResolvedValueOnce(loaded([HR]));
  setup();
  fireEvent.click(await screen.findByRole("button", { name: "Retry" }));
  expect(await screen.findByRole("button", { name: "Manage HR policies" })).toBeInTheDocument();
});

it("confirms a copy only when the address reached the clipboard", async () => {
  vi.spyOn(console, "error").mockImplementation(() => {});
  const writeText = vi.fn().mockRejectedValueOnce(new Error("denied")).mockResolvedValueOnce(undefined);
  Object.assign(navigator, { clipboard: { writeText } });
  actions.loadDriveConnectorAction.mockResolvedValue(loaded([]));
  setup();
  fireEvent.click(await screen.findByRole("button", { name: "Copy share address" }));
  expect(await screen.findByRole("alert")).toHaveTextContent("Couldn't copy the address.");
  fireEvent.click(screen.getByRole("button", { name: "Copy share address" }));
  expect(await screen.findByRole("button", { name: "Copied" })).toBeInTheDocument();
  expect(writeText).toHaveBeenLastCalledWith(ADDRESS);
});
