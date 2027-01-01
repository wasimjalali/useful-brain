import { act, fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

import { SESSION_ENDED } from "@/components/auth/sign-in-again";

import { touchTall } from "@/ui/button";

import { AccountSection } from "./account-section";
import type { OwnSettings } from "./own-settings";
import type { ChangePassword } from "./password-form";

const account = {
  name: "Maya Chen",
  email: "maya.chen@brightwell.example",
  role: "Engineering",
  readableDocuments: 34,
};
const CURRENT = "correct horse battery";
const NEXT = "a different long password";

const app = { id: "cn-1", name: "Claude", host: "claude.ai", connectedAt: 1, lastUsedAt: 1 };
const OWN: OwnSettings = {
  status: "ready",
  now: 1,
  access: { url: "https://brain.brightwell.example/mcp", apps: [app] },
  questions: { asked: 24, limit: 200 },
};

function mount(onChangePassword?: ChangePassword, own = OWN) {
  render(<AccountSection account={account} onChangePassword={onChangePassword} onRetry={vi.fn()} own={own} />);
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
    // There before it has anything to say, so a screen reader hears it fill.
    const spoken = screen.getByRole("status");
    expect(spoken).toBeEmptyDOMElement();
    open();
    expect(screen.getByLabelText("Current password")).toHaveFocus();
    expect(screen.getByText("Changing it signs you out on your other devices. Any apps you connected stay connected until you disconnect them.")).toBeInTheDocument();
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

  it("isn't offered to an account without one", () => {
    mount();
    expect(screen.queryByRole("button", { name: "Change password" })).toBeNull();
  });
});

describe("what the person used and has", () => {
  const picture = () => document.querySelector(".ub-set-pic")!;

  it("says today's questions and the counts, which a screen reader hears too", () => {
    mount();
    expect(picture()).not.toHaveAttribute("aria-hidden");
    expect(picture()).toHaveTextContent("Questions you asked: 24 of 200 today");
    expect(picture()).toHaveTextContent("34 documents you can read");
    expect(picture()).toHaveTextContent("1 connected app");
    expect(document.querySelector("circle[stroke-dasharray]")).toHaveAttribute("stroke-dasharray", "12 100");
    expect(screen.getByText("MC")).toBeInTheDocument();
  });

  it("leaves the questions out where nothing limits them, and the apps out while they're off", () => {
    mount(undefined, { status: "ready", now: 1, access: null, questions: null });
    expect(picture()).toHaveTextContent(/^34 documents you can read$/);
  });

  it("draws nothing on the ring before the first question", () => {
    mount(undefined, { ...OWN, questions: { asked: 0, limit: 200 } });
    expect(picture()).toHaveTextContent("Questions you asked: 0 of 200 today");
    expect(document.querySelectorAll(".ub-set-ring circle")).toHaveLength(1);
  });

  it("keeps the account in reach when the counts can't be read, and Retry reads them again", () => {
    const onRetry = vi.fn();
    render(<AccountSection account={account} onChangePassword={vi.fn()} onRetry={onRetry} own={{ status: "error", message: "Couldn't load your connected apps. Try again." }} />);
    expect(picture()).toHaveTextContent("34 documents you can read");
    expect(picture()).not.toHaveTextContent(/connected|today/);
    expect(screen.getByRole("button", { name: "Change password" })).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Retry" }));
    expect(onRetry).toHaveBeenCalledOnce();
  });

  it("gives the email and the department a line each, whole in the page however long they are", () => {
    const email = "maximiliana.featherstonehaugh-montgomery@brightwell.example";
    render(<AccountSection account={{ ...account, email }} onRetry={vi.fn()} own={OWN} />);
    expect(screen.getByText(email)).toBeInTheDocument();
    expect(screen.getByText("Engineering")).toBeInTheDocument();
  });

  it("shows a name that equals the email once", () => {
    render(<AccountSection account={{ ...account, name: account.email }} onRetry={vi.fn()} own={OWN} />);
    expect(screen.getAllByText(account.email)).toHaveLength(1);
  });
});
