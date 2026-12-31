import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { DriveFolderOption, DriveFolderStatus } from "@/lib/contracts/drive-connector";

const actions = vi.hoisted(() => ({
  loadDriveConnectorAction: vi.fn(),
  connectDriveAction: vi.fn(),
  setDriveReadersAction: vi.fn(),
  setDriveAutoPublishAction: vi.fn(),
  syncDriveAction: vi.fn(),
  changeDriveFolderAction: vi.fn(),
  loadSharedDriveFoldersAction: vi.fn(),
  loadNestedDriveFoldersAction: vi.fn(),
  checkDriveLinkAction: vi.fn(),
}));
const nav = vi.hoisted(() => ({ refresh: vi.fn() }));
vi.mock("@/app/settings-actions", () => actions);
vi.mock("next/navigation", () => ({ useRouter: () => nav, usePathname: () => "/admin/sources" }));

import { DriveConnector, useDrive } from "./drive-connector";
import { CONNECTOR_POLL_MS } from "./use-connector";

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
  unsynced: false,
  failingSince: null,
  unpublishedSince: null,
  rereadsWaiting: 0,
  nextCheckAt: null,
  lastSync: { status: "succeeded", startedAt: AT, finishedAt: AT, error: null },
  lastChange: { at: AT, changes: [{ kind: "changed", name: "Leave policy" }], outcome: "published", outdated: false, autoPublished: true },
  issues: [],
};
const RUNNING: DriveFolderStatus = { ...HR, lastSync: { status: "running", startedAt: AT, finishedAt: null, error: null } };

const loaded = (folders: DriveFolderStatus[], shareAddress: string | null = ADDRESS) => ({ ok: true, data: { shareAddress, folders } });
const updated = (folder: DriveFolderStatus) => ({ ok: true, data: { outcome: "updated", folder } });
const refusal = (message: string, retryable = false) => ({ ok: false, error: { code: "INTERNAL_ERROR", message, retryable } });

function Panel({ onBack }: { onBack: () => void }) {
  return <DriveConnector live={useDrive(true)} onBack={onBack} />;
}

function setup() {
  const onBack = vi.fn();
  return { onBack, view: render(<Panel onBack={onBack} />) };
}

const PAYROLL = { name: "Payroll", url: "https://drive.google.com/drive/folders/payroll", sharedBy: "Jordan Ellis" };
const HANDBOOK = { name: "Handbook", url: "https://drive.google.com/drive/folders/handbook", sharedBy: null };
const shared = (folders: DriveFolderOption[], more = false) => ({ ok: true, data: { folders, more } });
const folderField = () => screen.findByRole("textbox", { name: "Folder" });

/** Opens the panel on one folder's own view. */
async function openFolder(folder: DriveFolderStatus) {
  actions.loadDriveConnectorAction.mockResolvedValue(loaded([folder]));
  const rendered = setup();
  fireEvent.click(await screen.findByRole("button", { name: `Manage ${folder.name}` }));
  return rendered;
}

beforeEach(() => {
  for (const action of Object.values(actions)) action.mockReset();
  actions.loadSharedDriveFoldersAction.mockResolvedValue(shared([]));
  actions.loadNestedDriveFoldersAction.mockResolvedValue({ ok: true, data: { inside: {} } });
  nav.refresh.mockReset();
});
afterEach(() => vi.useRealTimers());

/** The form's wait before it reads a link (LINK_SETTLE_MS in drive-connect-form.tsx). */
const LINK_SETTLE_MS = 250;

it.each([
  [1, "1 file can't be read again until after midnight UTC."],
  [2, "2 files can't be read again until after midnight UTC."],
])("says how many files wait for the day's check runs: %i", async (rereadsWaiting, line) => {
  await openFolder({ ...HR, rereadsWaiting });
  expect(await screen.findByText(line)).toBeInTheDocument();
});

describe("connecting a folder", () => {
  it("lists the folders shared with the address, and connects the picked one only once readers are picked", async () => {
    actions.loadDriveConnectorAction.mockResolvedValue(loaded([]));
    actions.loadSharedDriveFoldersAction.mockResolvedValue(shared([PAYROLL, HANDBOOK]));
    actions.connectDriveAction.mockResolvedValue(
      updated({ ...HR, documents: 0, lastChange: null, lastSync: { ...RUNNING.lastSync!, status: "queued" } }),
    );
    setup();
    const payroll = await screen.findByRole("radio", { name: /Payroll/ });
    expect(screen.getByText("Shared by Jordan Ellis")).toBeInTheDocument();
    expect(screen.getByText(ADDRESS)).toBeInTheDocument();
    // Nothing is picked for the admin: neither one of several folders nor any reader.
    expect(payroll).not.toBeChecked();
    for (const name of ["Everyone", "Departments", "Roles"]) {
      expect(screen.getByRole("radio", { name })).toHaveAttribute("aria-checked", "false");
    }
    const connect = screen.getByRole("button", { name: "Connect and sync" });
    fireEvent.click(payroll);
    expect(connect).toBeDisabled();
    fireEvent.click(screen.getByRole("radio", { name: "Departments" }));
    expect(connect).toBeDisabled();
    fireEvent.click(screen.getByRole("button", { name: "HR" }));
    fireEvent.click(connect);
    expect(await screen.findByText("First sync queued")).toBeInTheDocument();
    expect(actions.connectDriveAction).toHaveBeenCalledExactlyOnceWith({
      link: PAYROLL.url,
      readers: { kind: "departments", names: ["hr"] },
    });
    expect(screen.getByRole("heading", { name: "HR policies" })).toHaveFocus();
  });

  it("picks the only shared folder, still without readers, and narrows a longer list as you type", async () => {
    actions.loadDriveConnectorAction.mockResolvedValue(loaded([]));
    actions.loadSharedDriveFoldersAction.mockResolvedValueOnce(shared([HANDBOOK])).mockResolvedValue(shared([PAYROLL, HANDBOOK]));
    setup();
    expect(await screen.findByRole("radio", { name: "Handbook" })).toBeChecked();
    expect(screen.getByRole("button", { name: "Connect and sync" })).toBeDisabled();
    // Back from sharing another one in Google Drive: it's there without asking, and the pick stays.
    fireEvent.focus(window);
    expect(await screen.findByRole("radio", { name: /Payroll/ })).not.toBeChecked();
    expect(screen.getByRole("radio", { name: "Handbook" })).toBeChecked();
    fireEvent.change(await folderField(), { target: { value: "pay" } });
    fireEvent.click(screen.getByRole("radio", { name: /Payroll/ }));
    expect(screen.queryByRole("radio", { name: "Handbook" })).toBeNull();
  });

  it("reads a pasted link at once and picks its folder", async () => {
    actions.loadDriveConnectorAction.mockResolvedValue(loaded([]));
    actions.loadSharedDriveFoldersAction.mockResolvedValue(refusal("Google Drive didn't answer. Try again.", true));
    actions.checkDriveLinkAction.mockResolvedValue({ ok: true, data: { folder: { ...HANDBOOK, sharedBy: null } } });
    actions.connectDriveAction.mockResolvedValue(updated(RUNNING));
    setup();
    expect(await screen.findByRole("alert")).toHaveTextContent("Google Drive didn't answer. Try again.");
    fireEvent.change(await folderField(), { target: { value: `${HANDBOOK.url}?usp=sharing` } });
    expect(await screen.findByRole("radio", { name: /Handbook/ })).toBeChecked();
    expect(actions.checkDriveLinkAction).toHaveBeenCalledExactlyOnceWith({ link: `${HANDBOOK.url}?usp=sharing` });
    fireEvent.click(screen.getByRole("radio", { name: "Everyone" }));
    fireEvent.click(screen.getByRole("button", { name: "Connect and sync" }));
    await screen.findByText("Syncing", { selector: "[role=status] span" });
    expect(actions.connectDriveAction).toHaveBeenCalledWith({ link: HANDBOOK.url, readers: { kind: "everyone" } });
  });

  it("says why a pasted link can't be used, and connects nothing picked before it", async () => {
    actions.loadDriveConnectorAction.mockResolvedValue(loaded([]));
    actions.loadSharedDriveFoldersAction.mockResolvedValue(shared([HANDBOOK]));
    actions.checkDriveLinkAction.mockResolvedValue(refusal("That link opens a file. Paste the link of a folder."));
    setup();
    await screen.findByRole("radio", { name: "Handbook" });
    fireEvent.click(screen.getByRole("radio", { name: "Everyone" }));
    expect(screen.getByRole("button", { name: "Connect and sync" })).toBeEnabled();
    fireEvent.change(await folderField(), { target: { value: "https://docs.google.com/document/d/leave/edit" } });
    expect(await screen.findByText("That link opens a file. Paste the link of a folder.")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Connect and sync" })).toBeDisabled();
  });

  it("reads a link again that failed, on Retry and when the admin comes back from sharing it", async () => {
    actions.loadDriveConnectorAction.mockResolvedValue(loaded([]));
    const notShared = refusal("Useful Brain can't open this folder. Share it with the address in step 1, then try again.");
    actions.checkDriveLinkAction
      .mockResolvedValueOnce(notShared)
      .mockResolvedValueOnce(notShared)
      .mockResolvedValue({ ok: true, data: { folder: HANDBOOK } });
    // Fake time: a real wait can see Retry before the form has started listening for the admin coming back.
    vi.useFakeTimers();
    setup();
    const settle = () => act(() => vi.advanceTimersByTimeAsync(LINK_SETTLE_MS));
    await settle();
    const field = screen.getByRole("textbox", { name: "Folder" });
    fireEvent.change(field, { target: { value: HANDBOOK.url } });
    await settle();
    fireEvent.click(screen.getByRole("button", { name: "Retry" }));
    expect(field).toHaveFocus();
    expect(screen.getByText("Reading the folder")).toBeInTheDocument();
    await settle();
    expect(screen.getByRole("button", { name: "Retry" })).toBeInTheDocument();
    expect(actions.checkDriveLinkAction).toHaveBeenCalledTimes(2);
    fireEvent.focus(window);
    await settle();
    expect(screen.getByRole("radio", { name: /Handbook/ })).toBeChecked();
    expect(screen.queryByText(/can't open this folder/)).toBeNull();
    // Read once it works, a link isn't asked about again.
    fireEvent.focus(window);
    await settle();
    expect(actions.loadSharedDriveFoldersAction).toHaveBeenCalledTimes(3);
    expect(actions.checkDriveLinkAction).toHaveBeenCalledTimes(3);
  });

  it("keeps what was picked when Brain refuses to connect, and says why by the button", async () => {
    actions.loadDriveConnectorAction.mockResolvedValue(loaded([]));
    actions.loadSharedDriveFoldersAction.mockResolvedValue(shared([HANDBOOK]));
    actions.connectDriveAction.mockResolvedValue(refusal("You can connect up to 20 folders. Disconnect one first."));
    setup();
    fireEvent.click(await screen.findByRole("radio", { name: "Handbook" }));
    fireEvent.click(screen.getByRole("radio", { name: "Everyone" }));
    fireEvent.click(screen.getByRole("button", { name: "Connect and sync" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("You can connect up to 20 folders.");
    expect(screen.getByRole("radio", { name: "Handbook" })).toBeChecked();
    expect(screen.getByRole("radio", { name: "Everyone" })).toHaveAttribute("aria-checked", "true");
  });

  it("says the operator has to add the key, with no form", async () => {
    actions.loadDriveConnectorAction.mockResolvedValue(loaded([], null));
    setup();
    expect(await screen.findByText("Google Drive isn't set up yet. The operator needs to add its key.")).toBeInTheDocument();
    expect(screen.queryByRole("textbox")).toBeNull();
    expect(actions.loadSharedDriveFoldersAction).not.toHaveBeenCalled();
  });

  it("lists a disconnected folder apart and connects it again with its link and readers", async () => {
    actions.loadDriveConnectorAction.mockResolvedValue(loaded([{ ...HR, state: "disconnected" }]));
    actions.connectDriveAction.mockResolvedValue(updated(RUNNING));
    setup();
    fireEvent.click(await screen.findByRole("button", { name: "Connect again, HR policies" }));
    expect(screen.queryByRole("textbox")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Connect and sync" }));
    await screen.findByText("Syncing", { selector: "[role=status] span" });
    expect(actions.connectDriveAction).toHaveBeenCalledWith({ link: HR.url, readers: HR.readers });
  });

  it("says when a disconnected folder sits inside a connected one, and only then", async () => {
    const inner: DriveFolderStatus = { ...HR, id: "inner", name: "Payroll", state: "disconnected", documents: 0 };
    const apart: DriveFolderStatus = { ...inner, id: "apart", name: "Old onboarding" };
    actions.loadDriveConnectorAction.mockResolvedValue(loaded([HR, inner, apart]));
    actions.loadNestedDriveFoldersAction.mockResolvedValue({ ok: true, data: { inside: { inner: "HR policies" } } });
    setup();
    const note = await screen.findByText(
      "It sits inside HR policies, which leaves its files out. Connect it again to bring them back.",
    );
    expect(note.closest("[role=listitem]")).toHaveTextContent("Payroll");
    expect(screen.getAllByText(/It sits inside/)).toHaveLength(1);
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
    const error = "Useful Brain can't open this folder any more. Share it with the share address again. Nothing was removed.";
    await openFolder({ ...HR, failingSince: AT, lastSync: { status: "failed", startedAt: AT, finishedAt: AT, error } });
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

  it("reads the page behind Settings again after a change, and once a sync has settled", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    try {
      actions.syncDriveAction.mockResolvedValueOnce(updated(RUNNING));
      await openFolder(HR);
      expect(nav.refresh).not.toHaveBeenCalled();
      fireEvent.click(screen.getByRole("button", { name: "Sync now" }));
      await screen.findByRole("button", { name: "Syncing" });
      expect(nav.refresh).toHaveBeenCalledTimes(1);
      actions.loadDriveConnectorAction.mockResolvedValueOnce(loaded([RUNNING])).mockResolvedValueOnce(loaded([HR]));
      await act(() => vi.advanceTimersByTimeAsync(CONNECTOR_POLL_MS));
      expect(nav.refresh).toHaveBeenCalledTimes(1);
      await act(() => vi.advanceTimersByTimeAsync(CONNECTOR_POLL_MS));
      expect(nav.refresh).toHaveBeenCalledTimes(2);
    } finally {
      vi.useRealTimers();
    }
  });

  it("pauses, then has Resume as the next step, with focus on the folder each time", async () => {
    actions.changeDriveFolderAction.mockResolvedValueOnce(updated({ ...HR, state: "paused" })).mockResolvedValueOnce(updated(HR));
    await openFolder(HR);
    const pause = screen.getByRole("button", { name: "Pause" });
    pause.focus();
    fireEvent.click(pause);
    const resume = await screen.findByRole("button", { name: "Resume" });
    await waitFor(() => expect(screen.getByRole("heading", { name: "HR policies" })).toHaveFocus());
    expect(screen.queryByRole("button", { name: "Sync now" })).toBeNull();
    fireEvent.click(resume);
    await screen.findByRole("button", { name: "Pause" });
    expect(actions.changeDriveFolderAction.mock.calls).toEqual([["hr", "pause"], ["hr", "resume"]]);
  });

  it("edits the readers in their own row, against the revision it opened on, and goes back to Edit", async () => {
    actions.setDriveReadersAction.mockResolvedValue(updated({ ...HR, readers: { kind: "everyone" }, revision: 4 }));
    await openFolder(HR);
    fireEvent.click(screen.getByRole("button", { name: "Edit readers" }));
    expect(screen.getByRole("radio", { name: "Departments" })).toHaveFocus();
    expect(screen.getByRole("radio", { name: "Departments" })).toHaveAttribute("aria-checked", "true");
    expect(screen.getByText("Last sync")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("radio", { name: "Everyone" }));
    fireEvent.click(screen.getByRole("button", { name: "Save readers" }));
    await waitFor(() => expect(screen.getByRole("button", { name: "Edit readers" })).toHaveFocus());
    expect(screen.getByText("Everyone")).toBeInTheDocument();
    expect(actions.setDriveReadersAction).toHaveBeenCalledWith("hr", { readers: { kind: "everyone" }, revision: 3 });
  });
});

it("adds another folder from the only folder's own view, and goes back to it", async () => {
  await openFolder(HR);
  const add = screen.getByRole("button", { name: "Add a folder" });
  fireEvent.click(add);
  expect(screen.getByRole("heading", { name: "Add a folder" })).toHaveFocus();
  fireEvent.click(screen.getByRole("button", { name: "Back to HR policies" }));
  expect(screen.getByRole("heading", { name: "HR policies" })).toBeInTheDocument();
  expect(screen.getByRole("button", { name: "Add a folder" })).toHaveFocus();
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
      screen.getByText("Stops syncing. The 12 documents already synced stay live until you delete them in Sources."),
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
    await tick(CONNECTOR_POLL_MS);
    expect(load).toHaveBeenCalledTimes(2);
    await tick(CONNECTOR_POLL_MS * 3);
    expect(load).toHaveBeenCalledTimes(2);
    answer(loaded([RUNNING]));
    await tick(0);
    load.mockResolvedValueOnce(loaded([HR]));
    await tick(CONNECTOR_POLL_MS);
    expect(load).toHaveBeenCalledTimes(3);
    expect(screen.getByText(/^Up to date/)).toBeInTheDocument();
    await tick(CONNECTOR_POLL_MS * 3);
    expect(load).toHaveBeenCalledTimes(3);
  });

  it("stops when the panel closes", async () => {
    vi.useFakeTimers();
    load.mockResolvedValue(loaded([RUNNING]));
    const { view } = setup();
    await tick(0);
    view.unmount();
    await tick(CONNECTOR_POLL_MS * 2);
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
    await tick(CONNECTOR_POLL_MS);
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
