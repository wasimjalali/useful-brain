import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

import type { GroupRowView, InvitedRowView, PersonRowView } from "@/lib/contracts/admin-manage-view";

import { InviteDialog } from "./invite-dialog";
import { PeopleView } from "./people-view";

/** Opens a row's More menu (the base dropdown opens on pointer down). */
function openMore(name: string) {
  fireEvent.pointerDown(screen.getByRole("button", { name: `More for ${name}` }), { button: 0, ctrlKey: false });
}

const base = { roles: ["standard"], departments: [], removed: false, self: false };
const people: PersonRowView[] = [
  { ...base, id: "p1", name: "Priya Shah", email: "priya.shah@brightwell.example", role: "Member", department: "Support", readableCount: 31, lastActiveLabel: "Today, 09:31" },
  { ...base, id: "p2", name: "Jordan Ellis", email: "jordan.ellis@brightwell.example", role: "Admin", department: "Operations", readableCount: 62, lastActiveLabel: "Now" },
];
const invites: InvitedRowView[] = [
  { id: "i1", email: "new.hire@brightwell.example", role: "Manager", department: "Finance", expiresLabel: "Expires 15 Oct 2026", expiresSoon: false, createdBy: "Jordan Ellis" },
];

function rowActions() {
  return {
    onViewAs: vi.fn(),
    onRoleChange: vi.fn(),
    onEditAccess: vi.fn(),
    onResetLink: vi.fn(),
    onRemove: vi.fn(),
    onReenable: vi.fn(),
    onErase: vi.fn(),
    onRevokeInvite: vi.fn(),
    onRenewInvite: vi.fn(),
    pending: new Set<string>(),
  };
}
const groups: GroupRowView[] = [
  { id: "g1", name: "Engineering", type: "Department", people: 31, addsDocuments: "+10 documents", rule: "department = engineering" },
];

function view(over: Partial<Parameters<typeof PeopleView>[0]> = {}) {
  const props = {
    headline: "147 people can sign in",
    note: "1 admin",
    tab: "people" as const,
    filter: "all" as const,
    adminCount: 1,
    onFilterChange: vi.fn(),
    peopleCount: 148,
    groupCount: 9,
    query: "",
    people,
    invites: [] as InvitedRowView[],
    groups,
    readableTotal: 62,
    actions: rowActions(),
    onTabChange: vi.fn(),
    onQueryChange: vi.fn(),
    onInvite: vi.fn(),
    ...over,
  };
  render(<PeopleView {...props} />);
  return props;
}

describe("PeopleView", () => {
  it("header, subtitle and Invite people", () => {
    const p = view();
    expect(screen.getByRole("heading", { name: "People" })).toBeInTheDocument();
    expect(screen.getByText("Admins manage people. Department and role decide what they can read. Counts and View as leave out private documents.")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Invite people" }));
    expect(p.onInvite).toHaveBeenCalledOnce();
  });

  it("tabs show counts and switch", () => {
    const p = view();
    expect(screen.getByRole("tab", { name: /People\s*148/ })).toHaveAttribute("aria-selected", "true");
    fireEvent.mouseDown(screen.getByRole("tab", { name: /Groups\s*9/ }));
    expect(p.onTabChange).toHaveBeenCalledWith("groups");
  });

  it("people rows: initials avatar, email, role, department and View as", () => {
    const p = view();
    expect(screen.getByText("PS")).toBeInTheDocument();
    expect(screen.getByText("priya.shah@brightwell.example")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "View as Priya Shah" }));
    expect(p.actions.onViewAs).toHaveBeenCalledWith(people[0]);
  });

  it("each row shows its role as text; its More menu changes the role, edits access and removes", () => {
    const p = view();
    const row = screen.getByRole("row", { name: /Priya Shah/ });
    expect(within(row).getByRole("cell", { name: "Member" })).toBeInTheDocument();
    expect(screen.queryByRole("combobox")).toBeNull();
    openMore("Priya Shah");
    expect(screen.getAllByRole("menuitem").map((item) => item.textContent)).toEqual(["Make admin", "Edit access", "Make reset link", "Remove"]);
    fireEvent.click(screen.getByRole("menuitem", { name: "Make admin" }));
    expect(p.actions.onRoleChange).toHaveBeenCalledWith(people[0], "Admin");
    openMore("Priya Shah");
    fireEvent.click(screen.getByRole("menuitem", { name: "Edit access" }));
    expect(p.actions.onEditAccess).toHaveBeenCalledWith(people[0]);
    openMore("Priya Shah");
    fireEvent.click(screen.getByRole("menuitem", { name: "Make reset link" }));
    expect(p.actions.onResetLink).toHaveBeenCalledWith(people[0]);
    openMore("Priya Shah");
    fireEvent.click(screen.getByRole("menuitem", { name: "Remove" }));
    expect(p.actions.onRemove).toHaveBeenCalledWith(people[0]);
    // The dialog it opens gives focus back to the row's More button.
    expect(document.activeElement).toBe(screen.getByRole("button", { name: "More for Priya Shah" }));
  });

  it("an admin's menu offers to remove the admin role", () => {
    const p = view();
    openMore("Jordan Ellis");
    fireEvent.click(screen.getByRole("menuitem", { name: "Remove admin role" }));
    expect(p.actions.onRoleChange).toHaveBeenCalledWith(people[1], "Member");
  });

  it("your own row has no role change, reset link or Remove", () => {
    view({ people: [{ ...people[1]!, self: true }] });
    expect(screen.getByText("You")).toBeInTheDocument();
    openMore("Jordan Ellis");
    expect(screen.getAllByRole("menuitem").map((item) => item.textContent)).toEqual(["Edit access"]);
  });

  it("a removed row is marked and offers only Re-enable and Erase data", () => {
    const p = view({ people: [{ ...people[0]!, removed: true }] });
    expect(screen.getByText("Removed")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "View as Priya Shah" })).toBeNull();
    openMore("Priya Shah");
    expect(screen.getAllByRole("menuitem").map((item) => item.textContent)).toEqual(["Erase data"]);
    fireEvent.click(screen.getByRole("menuitem", { name: "Erase data" }));
    expect(p.actions.onErase).toHaveBeenCalledWith({ ...people[0], removed: true });
    fireEvent.click(screen.getByRole("button", { name: "Re-enable Priya Shah" }));
    expect(p.actions.onReenable).toHaveBeenCalledWith({ ...people[0], removed: true });
  });

  it("an open invite shows its role, department, sender and expiry with New link and Revoke, above the people", () => {
    const p = view({ invites });
    const waiting = screen.getByRole("region", { name: "Waiting to join" });
    expect(waiting.compareDocumentPosition(screen.getByRole("table")) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(screen.getByText("new.hire@brightwell.example")).toBeInTheDocument();
    expect(screen.getByText("Finance · Manager · invited by Jordan Ellis")).toBeInTheDocument();
    expect(screen.getByText("Expires 15 Oct 2026")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "New link for new.hire@brightwell.example" }));
    expect(p.actions.onRenewInvite).toHaveBeenCalledWith(invites[0]);
    fireEvent.click(screen.getByRole("button", { name: "Revoke invite for new.hire@brightwell.example" }));
    expect(p.actions.onRevokeInvite).toHaveBeenCalledWith(invites[0]);
  });

  it("a row with a change in flight waits", () => {
    const actions = { ...rowActions(), pending: new Set(["p1"]) };
    view({ actions });
    expect(screen.getByRole("button", { name: "More for Priya Shah" })).toBeDisabled();
  });

  it("says how many of the live documents each person can read", () => {
    view();
    expect(screen.getByRole("cell", { name: "31 of 62" })).toBeInTheDocument();
  });

  it("keeps the count when no document is live", () => {
    view({ readableTotal: undefined });
    expect(screen.getByRole("cell", { name: "31" })).toBeInTheDocument();
  });

  it("search placeholder follows the tab", () => {
    view();
    expect(screen.getByPlaceholderText("Search name, email or department")).toBeInTheDocument();
  });

  it("groups tab renders the groups table with a mono rule", () => {
    view({ tab: "groups" });
    expect(screen.getByPlaceholderText("Search groups")).toBeInTheDocument();
    expect(screen.getByText("department = engineering")).toBeInTheDocument();
    expect(screen.getByText("+10 documents")).toBeInTheDocument();
    expect(screen.queryByText("Priya Shah")).not.toBeInTheDocument();
  });
});

function invite(state: Parameters<typeof InviteDialog>[0]["state"]) {
  const props = {
    state,
    departments: [
      { label: "Support", value: "support" },
      { label: "Engineering", value: "engineering" },
    ],
    roles: [
      { label: "Standard", value: "standard" },
      { label: "Manager", value: "manager" },
    ],
    onSubmit: vi.fn(),
    onClose: vi.fn(),
  };
  render(<InviteDialog {...props} />);
  return props;
}

describe("InviteDialog", () => {
  it("does not submit an empty or malformed email", () => {
    const p = invite({ status: "form" });
    fireEvent.click(screen.getByRole("button", { name: "Create invite" }));
    expect(p.onSubmit).not.toHaveBeenCalled();
    expect(screen.getByText("Enter a valid email address")).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText("Email"), { target: { value: "nope" } });
    fireEvent.click(screen.getByRole("button", { name: "Create invite" }));
    expect(p.onSubmit).not.toHaveBeenCalled();
  });

  it("offers only the roles it's given, so an admin can't be invited", async () => {
    invite({ status: "form" });
    fireEvent.click(screen.getByRole("combobox", { name: "Role" }));
    await waitFor(() => expect(screen.getByRole("listbox")).toBeInTheDocument());
    expect(screen.getAllByRole("option").map((option) => option.textContent)).toEqual(["Standard", "Manager"]);
  });

  it("submits trimmed email with role and department", async () => {
    const p = invite({ status: "form" });
    fireEvent.change(screen.getByLabelText("Email"), { target: { value: "  new.hire@brightwell.example " } });
    fireEvent.click(screen.getByRole("combobox", { name: "Role" }));
    await waitFor(() => expect(document.activeElement).toBe(screen.getByRole("option", { name: "Standard" })));
    fireEvent.keyDown(document.activeElement as HTMLElement, { key: "ArrowDown" });
    await waitFor(() => expect(document.activeElement).toBe(screen.getByRole("option", { name: "Manager" })));
    fireEvent.keyDown(document.activeElement as HTMLElement, { key: "Enter" });
    fireEvent.click(screen.getByRole("button", { name: "Create invite" }));
    expect(p.onSubmit).toHaveBeenCalledWith({ email: "new.hire@brightwell.example", role: "manager", department: "support" });
  });

  it("shows a server error and a field error", () => {
    invite({ status: "form", error: "Couldn't create the invite.", fieldErrors: { email: "That email already has an account" } });
    expect(screen.getByRole("alert")).toHaveTextContent("Couldn't create the invite.");
    expect(screen.getByText("That email already has an account")).toBeInTheDocument();
  });

  it("disables the submit while submitting", () => {
    invite({ status: "submitting" });
    expect(screen.getByRole("button", { name: "Create invite" })).toBeDisabled();
  });

  it("result state: read-only link, expiry and Copy", async () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, "clipboard", { value: { writeText }, configurable: true });
    invite({ status: "done", link: "https://x.example/invite/abc", note: "Works once, for 7 days." });
    const field = screen.getByLabelText("Invite link") as HTMLInputElement;
    expect(field).toHaveAttribute("readonly");
    expect(field.value).toBe("https://x.example/invite/abc");
    expect(screen.getByText("Works once, for 7 days.")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Copy" }));
    expect(writeText).toHaveBeenCalledWith("https://x.example/invite/abc");
    expect(await screen.findByText("Copied")).toBeInTheDocument();
  });

  it("surfaces a clipboard failure instead of claiming it copied", async () => {
    Object.defineProperty(navigator, "clipboard", { value: { writeText: vi.fn().mockRejectedValue(new Error("no")) }, configurable: true });
    invite({ status: "done", link: "https://x.example/i", note: "Works once, for 7 days." });
    fireEvent.click(screen.getByRole("button", { name: "Copy" }));
    expect(await screen.findByText("Couldn't copy. Select the link and copy it.")).toBeInTheDocument();
    expect(screen.queryByText("Copied")).not.toBeInTheDocument();
  });
});
