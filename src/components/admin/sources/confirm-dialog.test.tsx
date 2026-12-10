import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

import { ConfirmDialog } from "./confirm-dialog";

function setup(busy = false) {
  const onConfirm = vi.fn();
  const onCancel = vi.fn();
  render(
    <ConfirmDialog
      body="Readers switch to this draft right away."
      busy={busy}
      confirmLabel="Promote"
      onCancel={onCancel}
      onConfirm={onConfirm}
      title="Promote draft"
    />,
  );
  return { onConfirm, onCancel };
}

describe("ConfirmDialog", () => {
  it("is an alert dialog named by its title and described by its body", () => {
    setup();
    const dialog = screen.getByRole("alertdialog", { name: "Promote draft" });
    expect(dialog).toHaveAccessibleDescription("Readers switch to this draft right away.");
    expect(dialog).toHaveStyle({ width: "440px" });
  });

  it("puts focus on Cancel, the safe action, when it opens", () => {
    setup();
    expect(screen.getByRole("button", { name: "Cancel" })).toHaveFocus();
  });

  it("cancels on Escape and on Cancel, never on a click outside", () => {
    const { onCancel, onConfirm } = setup();
    fireEvent.click(document.querySelector('[data-slot="alert-dialog-overlay"]') as HTMLElement);
    expect(onCancel).not.toHaveBeenCalled();
    fireEvent.keyDown(screen.getByRole("alertdialog"), { key: "Escape" });
    expect(onCancel).toHaveBeenCalledTimes(1);
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    expect(onCancel).toHaveBeenCalledTimes(2);
    expect(onConfirm).not.toHaveBeenCalled();
  });

  it("confirms without closing itself", () => {
    const { onCancel, onConfirm } = setup();
    fireEvent.click(screen.getByRole("button", { name: "Promote" }));
    expect(onConfirm).toHaveBeenCalledTimes(1);
    expect(onCancel).not.toHaveBeenCalled();
  });

  it("disables Promote while the step runs", () => {
    setup(true);
    expect(screen.getByRole("button", { name: "Promote" })).toBeDisabled();
  });
});
