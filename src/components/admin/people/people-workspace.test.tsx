import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { viewedPerson } from "@/lib/chat/viewed-person";
import type { GroupsResponse, OpenInvitesResponse, PeopleResponse } from "@/lib/contracts/people";

import { PeopleWorkspace, type PeopleActions } from "./people-workspace";

const navigate = vi.fn();
const refresh = vi.fn();
const showToast = vi.fn();
let address = "";
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh }), useSearchParams: () => new URLSearchParams(address) }));
vi.mock("@/components/shell/shell-context", () => ({ useShell: () => ({ navigate, showToast }) }));

const people: PeopleResponse = {
  matched: 3,
  total: 3,
  enabledTotal: 2,
  adminTotal: 1,
  activeDocuments: 62,
  people: [
    { id: "p1", name: "Priya Shah", email: "priya@brightwell.example", role: "member", roles: ["standard"], departments: ["support"], readableDocuments: 31, lastActive: null, removedAt: null, self: false },
    { id: "p/2", name: "Jordan Ellis", email: "jordan@brightwell.example", role: "admin", roles: [], departments: ["operations"], readableDocuments: 62, lastActive: null, removedAt: null, self: false },
    { id: "p3", name: "Sam Ortiz", email: "sam@brightwell.example", role: "member", roles: ["director"], departments: ["finance"], readableDocuments: 40, lastActive: null, removedAt: 1, self: false },
  ],
};
const groups: GroupsResponse = {
  groups: [{ id: "g1", name: "engineering", type: "department", people: 3, addsDocuments: 10, rule: "department = engineering" }],
};
const invites: OpenInvitesResponse = {
  invites: [
    { id: "i1", email: "new.hire@brightwell.example", role: "manager", department: "finance", expiresAt: Date.UTC(2026, 9, 15), createdAt: 1, createdBy: "Jordan Ellis" },
  ],
};

const ok = { ok: true as const, changed: true };

function actionsWith(over: Partial<PeopleActions> = {}): PeopleActions {
  return {
    createInvite: vi.fn(),
    setRole: vi.fn().mockResolvedValue(ok),
    setAccess: vi.fn().mockResolvedValue(ok),
    removePerson: vi.fn().mockResolvedValue(ok),
    reenablePerson: vi.fn().mockResolvedValue(ok),
    erasePerson: vi.fn().mockResolvedValue({ ...ok, finished: true }),
    revokeInvite: vi.fn().mockResolvedValue(ok),
    renewInvite: vi.fn(),
    createResetLink: vi.fn(),
    ...over,
  };
}

function mount(createInvite = vi.fn()) {
  render(<PeopleWorkspace actions={actionsWith({ createInvite })} groups={groups} invites={invites} people={people} />);
  return createInvite;
}

function mountWith(over: Partial<PeopleActions> = {}) {
  const actions = actionsWith(over);
  render(<PeopleWorkspace actions={actions} groups={groups} invites={invites} people={people} />);
  return actions;
}

function openMore(name: string) {
  fireEvent.pointerDown(screen.getByRole("button", { name: `More for ${name}` }), { button: 0, ctrlKey: false });
}

/** Changes a role from the row's More menu ("Make admin" or "Remove admin role"). */
function pickRole(name: string, to: "Admin" | "Member") {
  openMore(name);
  fireEvent.click(screen.getByRole("menuitem", { name: to === "Admin" ? "Make admin" : "Remove admin role" }));
}

beforeEach(() => {
  address = "";
  navigate.mockClear();
  refresh.mockClear();
});

describe("PeopleWorkspace", () => {
  it("opens the invite window when the address asks, and closing it takes that out of the address", () => {
    address = "invite=1";
    window.history.replaceState(null, "", "/admin/people?invite=1");
    const { rerender } = render(<PeopleWorkspace actions={actionsWith()} groups={groups} invites={invites} people={people} />);
    expect(screen.getByRole("dialog", { name: "Invite people" })).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    expect(`${window.location.pathname}${window.location.search}`).toBe("/admin/people");
    // What Next does with the address the page wrote.
    address = "";
    rerender(<PeopleWorkspace actions={actionsWith()} groups={groups} invites={invites} people={people} />);
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("starts empty after Back took away a window that had made an invite", async () => {
    address = "invite=1";
    const actions = actionsWith({ createInvite: vi.fn().mockResolvedValue({ ok: true, data: { url: "/invite/one", expiresAt: 1 } }) });
    const page = () => <PeopleWorkspace actions={actions} groups={groups} invites={invites} people={people} />;
    const { rerender } = render(page());
    fireEvent.change(screen.getByLabelText("Email"), { target: { value: "new@brightwell.example" } });
    fireEvent.click(screen.getByRole("button", { name: "Create invite" }));
    expect(await screen.findByLabelText("Invite link")).toBeInTheDocument();
    address = "";
    rerender(page());
    expect(screen.queryByRole("dialog")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Invite people" }));
    expect(screen.queryByLabelText("Invite link")).toBeNull();
    expect(screen.getByLabelText("Email")).toHaveValue("");
  });

  it("shows the loaded matches by name, email or department at once", () => {
    mount();
    fireEvent.change(screen.getByPlaceholderText("Search name, email or department"), { target: { value: "jordan" } });
    expect(screen.queryByText("Priya Shah")).not.toBeInTheDocument();
    expect(screen.getByText("Jordan Ellis")).toBeInTheDocument();
  });

  it("counts people on the tab and lists open invites on their own", () => {
    mount();
    expect(screen.getByRole("tab", { name: /People\s*3/ })).toBeInTheDocument();
    expect(within(screen.getByRole("region", { name: "Waiting to join" })).getByText("new.hire@brightwell.example")).toBeInTheDocument();
  });

  it.each([
    ["role change", async () => pickRole("Priya Shah", "Admin"), "setRole"],
    ["re-enable", async () => fireEvent.click(screen.getByRole("button", { name: "Re-enable Sam Ortiz" })), "reenablePerson"],
  ] as const)("a %s whose action call rejects says so above the table and frees the row", async (_name, act_, key) => {
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    const actions = mountWith({ [key]: vi.fn().mockRejectedValue(new Error("network down")) });
    await act_();
    await waitFor(() => expect(actions[key]).toHaveBeenCalled());
    expect(await screen.findByRole("alert")).toHaveTextContent("Couldn't save the change. Try again.");
    expect(refresh).not.toHaveBeenCalled();
  });

  it("a rejected access save keeps the dialog open with the error", async () => {
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    mountWith({ setAccess: vi.fn().mockRejectedValue(new Error("network down")) });
    openMore("Priya Shah");
    fireEvent.click(screen.getByRole("menuitem", { name: "Edit access" }));
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Save access" }));
    });
    expect(screen.getByRole("alert")).toHaveTextContent("Couldn't save the change. Try again.");
    expect(screen.getByRole("button", { name: "Save access" })).toBeEnabled();
  });

  it("a late failed save never reopens an access dialog that was cancelled", async () => {
    let fail: (value: unknown) => void = () => {};
    mountWith({ setAccess: vi.fn().mockReturnValue(new Promise((r) => { fail = r; })) });
    openMore("Priya Shah");
    fireEvent.click(screen.getByRole("menuitem", { name: "Edit access" }));
    fireEvent.click(screen.getByRole("button", { name: "Save access" }));
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    expect(screen.queryByRole("button", { name: "Save access" })).toBeNull();
    await act(async () => {
      fail({ ok: false, error: { code: "CONFLICT", message: "This person was removed. Re-enable them first.", reason: "removed" } });
    });
    expect(screen.queryByRole("button", { name: "Save access" })).toBeNull();
    expect(screen.queryByText("This person was removed. Re-enable them first.")).toBeNull();
  });

  it("making someone an admin needs no confirmation and reloads the page data", async () => {
    const actions = mountWith();
    pickRole("Priya Shah", "Admin");
    await waitFor(() => expect(actions.setRole).toHaveBeenCalledWith("p1", "admin"));
    await waitFor(() => expect(refresh).toHaveBeenCalled());
  });

  it("removing someone's admin role asks first", async () => {
    const actions = mountWith();
    pickRole("Jordan Ellis", "Member");
    expect(actions.setRole).not.toHaveBeenCalled();
    expect(screen.getByRole("alertdialog", { name: "Remove Jordan's admin role?" })).toHaveTextContent(
      "What they can read stays the same. Open invites and reset links they made close too.",
    );
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Remove admin" }));
    });
    expect(actions.setRole).toHaveBeenCalledWith("p/2", "member");
    expect(screen.queryByRole("alertdialog")).toBeNull();
  });

  it("Remove asks first, says chats and activity stay, then removes", async () => {
    const actions = mountWith();
    openMore("Priya Shah");
    fireEvent.click(screen.getByRole("menuitem", { name: "Remove" }));
    const dialog = screen.getByRole("alertdialog", { name: "Remove Priya Shah?" });
    expect(dialog).toHaveTextContent("Priya loses access. Past chats and activity stay. Open invites and reset links they made close too.");
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    expect(actions.removePerson).not.toHaveBeenCalled();
    openMore("Priya Shah");
    fireEvent.click(screen.getByRole("menuitem", { name: "Remove" }));
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Remove" }));
    });
    expect(actions.removePerson).toHaveBeenCalledWith("p1");
  });

  it("a refused change says why above the table", async () => {
    mountWith({
      removePerson: vi.fn().mockResolvedValue({
        ok: false,
        error: { code: "CONFLICT", message: "Keep at least one admin. Make someone else an admin first.", reason: "last_admin" },
      }),
    });
    openMore("Priya Shah");
    fireEvent.click(screen.getByRole("menuitem", { name: "Remove" }));
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Remove" }));
    });
    expect(screen.getByRole("alert")).toHaveTextContent("Keep at least one admin. Make someone else an admin first.");
    expect(refresh).not.toHaveBeenCalled();
  });

  it("Re-enable runs at once for a removed person", async () => {
    const actions = mountWith();
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Re-enable Sam Ortiz" }));
    });
    expect(actions.reenablePerson).toHaveBeenCalledWith("p3");
  });

  it.each([
    [true, "Data erased."],
    [false, "Name and sign-in erased. Their last chats go in the next minutes."],
  ])("Erase data asks first, says what goes and what stays, then erases (all at once: %s)", async (finished, says) => {
    const actions = mountWith({ erasePerson: vi.fn().mockResolvedValue({ ...ok, finished }) });
    openMore("Sam Ortiz");
    fireEvent.click(screen.getByRole("menuitem", { name: "Erase data" }));
    const dialog = screen.getByRole("alertdialog", { name: "Erase Sam Ortiz's data?" });
    expect(dialog).toHaveTextContent("This can't be undone.");
    expect(dialog).toHaveTextContent("Private documents they own stay closed to everyone.");
    expect(dialog).toHaveTextContent("only their full name and email are cut from the text");
    expect(dialog).toHaveTextContent("sam@brightwell.example");
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    expect(actions.erasePerson).not.toHaveBeenCalled();
    openMore("Sam Ortiz");
    fireEvent.click(screen.getByRole("menuitem", { name: "Erase data" }));
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Erase data" }));
    });
    expect(actions.erasePerson).toHaveBeenCalledWith("p3");
    expect(showToast).toHaveBeenLastCalledWith(expect.objectContaining({ text: says }));
    expect(refresh).toHaveBeenCalled();
    expect(screen.queryByRole("alertdialog")).toBeNull();
  });

  it("Edit access starts from their departments and roles and saves the new lists", async () => {
    const actions = mountWith();
    openMore("Priya Shah");
    fireEvent.click(screen.getByRole("menuitem", { name: "Edit access" }));
    const departments = screen.getByRole("group", { name: "Departments" });
    expect(within(departments).getByRole("button", { name: "Support" })).toHaveAttribute("aria-pressed", "true");
    fireEvent.click(within(departments).getByRole("button", { name: "HR" }));
    fireEvent.click(within(screen.getByRole("group", { name: "Roles" })).getByRole("button", { name: "Director" }));
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Save access" }));
    });
    expect(actions.setAccess).toHaveBeenCalledWith("p1", { roles: ["standard", "director"], departments: ["support", "hr"] });
    expect(screen.queryByRole("button", { name: "Save access" })).toBeNull();
  });

  it("a refused access edit keeps the dialog open with the reason", async () => {
    mountWith({ setAccess: vi.fn().mockResolvedValue({ ok: false, error: { code: "CONFLICT", message: "This person was removed. Re-enable them first.", reason: "removed" } }) });
    openMore("Priya Shah");
    fireEvent.click(screen.getByRole("menuitem", { name: "Edit access" }));
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Save access" }));
    });
    expect(screen.getByRole("alert")).toHaveTextContent("This person was removed. Re-enable them first.");
    expect(screen.getByRole("button", { name: "Save access" })).toBeInTheDocument();
  });

  it("Revoke asks first, then revokes the invite", async () => {
    const actions = mountWith();
    fireEvent.click(screen.getByRole("button", { name: "Revoke invite for new.hire@brightwell.example" }));
    expect(screen.getByRole("alertdialog", { name: "Revoke the invite for new.hire@brightwell.example?" })).toHaveTextContent("The link stops working.");
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Revoke invite" }));
    });
    expect(actions.revokeInvite).toHaveBeenCalledWith("i1");
  });

  it("New link shows the fresh link once and says the old one stopped working", async () => {
    mountWith({ renewInvite: vi.fn().mockResolvedValue({ ok: true, data: { url: "/invite/fresh", expiresAt: Date.UTC(2026, 9, 22) } }) });
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "New link for new.hire@brightwell.example" }));
    });
    expect(screen.getByRole("dialog", { name: "New invite link" })).toBeInTheDocument();
    expect((screen.getByLabelText("Invite link") as HTMLInputElement).value).toBe(`${window.location.origin}/invite/fresh`);
    expect(screen.getByText("Works once, for 7 days. The old link no longer works.")).toBeInTheDocument();
  });

  it("Make reset link shows the link once, says what it does and changes nothing else", async () => {
    const actions = mountWith({
      createResetLink: vi.fn().mockResolvedValue({ ok: true, data: { url: "/reset/fresh", expiresAt: Date.UTC(2026, 9, 22) } }),
    });
    openMore("Priya Shah");
    await act(async () => {
      fireEvent.click(screen.getByRole("menuitem", { name: "Make reset link" }));
    });
    expect(actions.createResetLink).toHaveBeenCalledWith("p1");
    const dialog = screen.getByRole("dialog", { name: "Reset link for Priya Shah" });
    expect((within(dialog).getByLabelText("Reset link") as HTMLInputElement).value).toBe(`${window.location.origin}/reset/fresh`);
    expect(dialog).toHaveTextContent(
      "Works once, for 24 hours. Send it only to Priya: whoever has it can set the password and sign in as them. Their password stays the same until it's used.",
    );
    fireEvent.click(within(dialog).getByRole("button", { name: "Done" }));
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("a refused reset link says why above the table and shows no link", async () => {
    mountWith({ createResetLink: vi.fn().mockResolvedValue({ ok: false, error: { code: "FORBIDDEN", message: "Changes are turned off in this demo." } }) });
    openMore("Priya Shah");
    await act(async () => {
      fireEvent.click(screen.getByRole("menuitem", { name: "Make reset link" }));
    });
    expect(screen.getByRole("alert")).toHaveTextContent("Changes are turned off in this demo.");
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("shows counts and switches to groups", () => {
    mount();
    fireEvent.mouseDown(screen.getByRole("tab", { name: /Groups\s*1/ }));
    expect(screen.getByText("department = engineering")).toBeInTheDocument();
    expect(screen.getByText("Engineering")).toBeInTheDocument();
  });

  it("View as navigates to chat with the encoded principal id", () => {
    mount();
    fireEvent.click(screen.getByRole("button", { name: "View as Jordan Ellis" }));
    expect(navigate).toHaveBeenCalledWith("/chat?viewAs=p%2F2");
    expect(viewedPerson("p/2")).toMatchObject({ id: "p/2", displayName: "Jordan Ellis" });
  });

  it("invite success shows an absolute link and expiry", async () => {
    const create = vi.fn().mockResolvedValue({ ok: true, data: { url: "/invite/abc", expiresAt: Date.UTC(2026, 9, 15) } });
    mount(create);
    fireEvent.click(screen.getByRole("button", { name: "Invite people" }));
    fireEvent.change(screen.getByLabelText("Email"), { target: { value: "new@brightwell.example" } });
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Create invite" }));
    });
    expect(create).toHaveBeenCalledWith({ email: "new@brightwell.example", role: "standard", department: "engineering" });
    await waitFor(() => expect(refresh).toHaveBeenCalled());
    const field = (await screen.findByLabelText("Invite link")) as HTMLInputElement;
    expect(field.value).toBe(`${window.location.origin}/invite/abc`);
    expect(within(screen.getByRole("dialog")).getByText("Works once, for 7 days.")).toBeInTheDocument();
  });

  it.each([
    ["invalid_email", "Enter a valid email address"],
    ["account_exists", "That email already has an account"],
    ["invite_open", "An invite is already open for that email"],
  ])("invite reason %s becomes a field error", async (reason, shown) => {
    const create = vi.fn().mockResolvedValue({
      ok: false,
      error: { code: "VALIDATION_FAILED", message: "generic", retryable: false, reason },
    });
    mount(create);
    fireEvent.click(screen.getByRole("button", { name: "Invite people" }));
    fireEvent.change(screen.getByLabelText("Email"), { target: { value: "new@brightwell.example" } });
    fireEvent.click(screen.getByRole("button", { name: "Create invite" }));
    await waitFor(() => expect(screen.getByText(shown)).toBeInTheDocument());
  });

  it("offers Sign in when the session ended, in the window and on the page", async () => {
    const signedOut = { ok: false as const, error: { code: "AUTH_REQUIRED" as const, message: "Sign in to continue.", retryable: false } };
    mountWith({ createInvite: vi.fn().mockResolvedValue(signedOut) });
    fireEvent.click(screen.getByRole("button", { name: "Invite people" }));
    fireEvent.change(screen.getByLabelText("Email"), { target: { value: "new@brightwell.example" } });
    fireEvent.click(screen.getByRole("button", { name: "Create invite" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("Your session has ended. Sign in to continue.");
    expect(screen.getByRole("button", { name: "Sign in" })).toBeInTheDocument();
    cleanup();
    mountWith({ setRole: vi.fn().mockResolvedValue(signedOut) });
    pickRole("Priya Shah", "Admin");
    expect(await screen.findByRole("button", { name: "Sign in" })).toBeInTheDocument();
  });

  it("a failure with no reason is a generic form alert, whatever the message says", async () => {
    const create = vi.fn().mockResolvedValue({
      ok: false,
      error: { code: "VALIDATION_FAILED", message: "That email is already registered.", retryable: false },
    });
    mount(create);
    fireEvent.click(screen.getByRole("button", { name: "Invite people" }));
    fireEvent.change(screen.getByLabelText("Email"), { target: { value: "new@brightwell.example" } });
    fireEvent.click(screen.getByRole("button", { name: "Create invite" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("Couldn't create the invite.");
  });

  it("an invite whose action call rejects goes to its failure state", async () => {
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    const create = vi.fn().mockRejectedValue(new Error("network down"));
    mount(create);
    fireEvent.click(screen.getByRole("button", { name: "Invite people" }));
    fireEvent.change(screen.getByLabelText("Email"), { target: { value: "new@brightwell.example" } });
    fireEvent.click(screen.getByRole("button", { name: "Create invite" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("Couldn't create the invite.");
    expect(screen.getByRole("button", { name: "Create invite" })).toBeEnabled();
  });

  it("a refused invite says why, as the demo's read-only message does", async () => {
    const create = vi.fn().mockResolvedValue({
      ok: false,
      error: { code: "FORBIDDEN", message: "Changes are turned off in this demo.", retryable: false },
    });
    mount(create);
    fireEvent.click(screen.getByRole("button", { name: "Invite people" }));
    fireEvent.change(screen.getByLabelText("Email"), { target: { value: "new@brightwell.example" } });
    fireEvent.click(screen.getByRole("button", { name: "Create invite" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("Changes are turned off in this demo.");
  });

  it("offers every read role but never Admin, and sends Standard by default", async () => {
    const create = vi.fn().mockResolvedValue({ ok: true, data: { url: "/invite/abc", expiresAt: Date.UTC(2026, 9, 15) } });
    mount(create);
    fireEvent.click(screen.getByRole("button", { name: "Invite people" }));
    fireEvent.click(screen.getByRole("combobox", { name: "Role" }));
    await waitFor(() => expect(screen.getByRole("listbox")).toBeInTheDocument());
    const roles = screen.getAllByRole("option").map((option) => option.textContent);
    expect(roles).toContain("Finance manager");
    expect(roles).not.toContain("Admin");
    fireEvent.keyDown(document.activeElement as HTMLElement, { key: "Escape" });
    fireEvent.change(screen.getByLabelText("Email"), { target: { value: "new@brightwell.example" } });
    fireEvent.click(screen.getByRole("button", { name: "Create invite" }));
    await waitFor(() => expect(create).toHaveBeenCalledWith(expect.objectContaining({ role: "standard" })));
  });

  it("lists every department in the invite dialog", async () => {
    mount();
    fireEvent.click(screen.getByRole("button", { name: "Invite people" }));
    fireEvent.click(screen.getByRole("combobox", { name: "Department" }));
    await waitFor(() => expect(screen.getByRole("listbox")).toBeInTheDocument());
    expect(screen.getAllByRole("option")).toHaveLength(8);
  });

  it("ignores an invite response that arrives after the dialog was closed", async () => {
    let resolve: (value: unknown) => void = () => {};
    const create = vi.fn().mockReturnValue(new Promise((r) => { resolve = r; }));
    mount(create);
    fireEvent.click(screen.getByRole("button", { name: "Invite people" }));
    fireEvent.change(screen.getByLabelText("Email"), { target: { value: "new@brightwell.example" } });
    fireEvent.click(screen.getByRole("button", { name: "Create invite" }));
    fireEvent.click(screen.getByRole("button", { name: "Close" }));
    await act(async () => {
      resolve({ ok: true, data: { url: "/invite/old", expiresAt: Date.UTC(2026, 9, 15) } });
    });
    fireEvent.click(screen.getByRole("button", { name: "Invite people" }));
    expect(screen.queryByLabelText("Invite link")).not.toBeInTheDocument();
    expect(screen.getByLabelText("Email")).toBeInTheDocument();
  });
});
