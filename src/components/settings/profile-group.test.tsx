import { act, fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

import { SESSION_ENDED } from "@/components/auth/sign-in-again";

import { touchTall } from "@/ui/button";

import { ProfileGroup, type ChangePassword } from "./profile-group";

const account = {
  name: "Maya Chen",
  email: "maya.chen@brightwell.example",
  role: "Member",
  department: "Engineering",
  readableDocuments: 34,
};
const CURRENT = "correct horse battery";
const NEXT = "a different long password";

function mount(onChangePassword?: ChangePassword) {
  render(<ProfileGroup account={account} onChangePassword={onChangePassword} onSignOut={vi.fn()} />);
}

async function save(current = CURRENT, next = NEXT) {
  fireEvent.change(screen.getByLabelText("Current password"), { target: { value: current } });
  fireEvent.change(screen.getByLabelText("New password"), { target: { value: next } });
  await act(async () => {
    fireEvent.click(screen.getByRole("button", { name: "Save password" }));
  });
}

const open = () => fireEvent.click(screen.getByRole("button", { name: "Change password" }));

describe("changing your password in Settings", () => {
  it("opens in place, saves both passwords and says the other devices are signed out", async () => {
    const change = vi.fn<ChangePassword>().mockResolvedValue(null);
    mount(change);
    expect(screen.getByText("Changing it signs you out on your other devices.")).toBeInTheDocument();
    // There before it has anything to say, so a screen reader hears it fill.
    const spoken = screen.getByRole("status");
    expect(spoken).toBeEmptyDOMElement();
    open();
    expect(screen.getByLabelText("Current password")).toHaveFocus();
    expect(screen.getByText(/^Any apps you connected stay connected\. You can disconnect them under Your connected apps/)).toBeInTheDocument();
    for (const name of ["Cancel", "Save password"]) {
      expect(screen.getByRole("button", { name }), name).toHaveClass(...touchTall.split(" "));
    }
    expect(screen.getByRole("button", { name: "Save password" })).toBeDisabled();
    await save();
    expect(change).toHaveBeenCalledWith({ currentPassword: CURRENT, newPassword: NEXT });
    expect(spoken).toHaveTextContent("Password changed. Your other devices are signed out.");
    expect(screen.getByRole("button", { name: "Change password" })).toHaveClass(...touchTall.split(" "));
    expect(screen.queryByLabelText("Current password")).toBeNull();
    expect(screen.getByRole("button", { name: "Change password" })).toHaveFocus();
  });

  it("a wrong current password says so, keeps the form and goes back to that field", async () => {
    mount(vi.fn<ChangePassword>().mockResolvedValue("That isn't your current password."));
    open();
    await save("wrong");
    expect(screen.getByRole("alert")).toHaveTextContent("That isn't your current password.");
    expect(screen.getByLabelText("Current password")).toHaveFocus();
    expect(screen.getByLabelText("New password")).toHaveValue(NEXT);
  });

  it("offers Sign in when the session ended", async () => {
    mount(vi.fn<ChangePassword>().mockResolvedValue(SESSION_ENDED));
    open();
    await save();
    expect(screen.getByRole("button", { name: "Sign in" })).toBeInTheDocument();
  });

  it("refuses a short new password without asking the server", async () => {
    const change = vi.fn<ChangePassword>();
    mount(change);
    open();
    await save(CURRENT, "short");
    expect(screen.getByLabelText("New password")).toHaveAccessibleDescription("Use at least 12 characters.");
    expect(change).not.toHaveBeenCalled();
  });

  it("Cancel forgets what was typed", async () => {
    mount(vi.fn<ChangePassword>());
    open();
    fireEvent.change(screen.getByLabelText("Current password"), { target: { value: CURRENT } });
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    expect(screen.getByRole("button", { name: "Change password" })).toHaveFocus();
    open();
    expect(screen.getByLabelText("Current password")).toHaveValue("");
  });

  it("has no Password row for an account without one", () => {
    mount();
    expect(screen.queryByText("Password")).toBeNull();
  });
});
