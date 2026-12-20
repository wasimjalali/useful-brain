import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import type { UploadReaders } from "@/lib/contracts/sources";

import { ReadersDialog } from "./readers-dialog";

afterEach(cleanup);

function open(initial: UploadReaders) {
  const onSave = vi.fn();
  render(
    <ReadersDialog busy={false} error={null} initial={initial} onClose={vi.fn()} onSave={onSave} peopleCount={9} title="Board Pack" />,
  );
  return { onSave, dialog: screen.getByRole("dialog", { name: "Change readers of Board Pack" }) };
}

describe("ReadersDialog", () => {
  it("shows executive and IT admin readers as picked chips and keeps them on save", () => {
    const { onSave, dialog } = open({ kind: "roles", names: ["executive", "it_admin"] });
    expect(within(dialog).getByRole("radio", { name: "Roles" })).toBeChecked();
    expect(within(dialog).getByRole("button", { name: "Executives" })).toHaveAttribute("aria-pressed", "true");
    expect(within(dialog).getByRole("button", { name: "IT admins" })).toHaveAttribute("aria-pressed", "true");
    expect(within(dialog).getByRole("button", { name: "Save readers" })).toBeDisabled();

    fireEvent.click(within(dialog).getByRole("button", { name: "Directors" }));
    fireEvent.click(within(dialog).getByRole("button", { name: "Save readers" }));

    expect(onSave).toHaveBeenCalledOnce();
    const saved = onSave.mock.calls[0]![0] as UploadReaders;
    expect(saved.kind).toBe("roles");
    expect(saved.kind === "roles" ? [...saved.names].sort() : []).toEqual(["director", "executive", "it_admin"]);
  });

  it("can limit a document to IT admins alone", () => {
    const { onSave, dialog } = open({ kind: "everyone" });
    fireEvent.click(within(dialog).getByRole("radio", { name: "Roles" }));
    fireEvent.click(within(dialog).getByRole("button", { name: "IT admins" }));
    fireEvent.click(within(dialog).getByRole("button", { name: "Save readers" }));
    expect(onSave).toHaveBeenCalledExactlyOnceWith({ kind: "roles", names: ["it_admin"] });
  });
});
