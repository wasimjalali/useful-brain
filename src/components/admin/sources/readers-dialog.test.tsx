import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import type { DocumentDates } from "@/lib/contracts/library";
import type { UploadReaders } from "@/lib/contracts/sources";

import { ReadersDialog } from "./readers-dialog";

afterEach(cleanup);

const NO_DATES: DocumentDates = { effectiveDate: null, reviewBy: null };

function open(initial: UploadReaders, initialDates = NO_DATES) {
  const onSave = vi.fn();
  render(
    <ReadersDialog
      busy={false}
      error={null}
      initial={initial}
      initialDates={initialDates}
      onClose={vi.fn()}
      onSave={onSave}
      peopleCount={9}
      title="Board Pack"
    />,
  );
  return { onSave, dialog: screen.getByRole("dialog", { name: "Edit readers and dates of Board Pack" }) };
}

describe("ReadersDialog", () => {
  it("shows executive and IT admin readers as picked chips and keeps them on save", () => {
    const { onSave, dialog } = open({ kind: "roles", names: ["executive", "it_admin"] });
    expect(within(dialog).getByRole("radio", { name: "Roles" })).toBeChecked();
    expect(within(dialog).getByRole("button", { name: "Executives" })).toHaveAttribute("aria-pressed", "true");
    expect(within(dialog).getByRole("button", { name: "IT admins" })).toHaveAttribute("aria-pressed", "true");
    expect(within(dialog).getByRole("button", { name: "Save changes" })).toBeDisabled();

    fireEvent.click(within(dialog).getByRole("button", { name: "Directors" }));
    fireEvent.click(within(dialog).getByRole("button", { name: "Save changes" }));

    expect(onSave).toHaveBeenCalledOnce();
    const saved = onSave.mock.calls[0]![0] as UploadReaders;
    expect(saved.kind).toBe("roles");
    expect(saved.kind === "roles" ? [...saved.names].sort() : []).toEqual(["director", "executive", "it_admin"]);
  });

  it("can limit a document to IT admins alone", () => {
    const { onSave, dialog } = open({ kind: "everyone" });
    fireEvent.click(within(dialog).getByRole("radio", { name: "Roles" }));
    fireEvent.click(within(dialog).getByRole("button", { name: "IT admins" }));
    fireEvent.click(within(dialog).getByRole("button", { name: "Save changes" }));
    expect(onSave).toHaveBeenCalledExactlyOnceWith({ kind: "roles", names: ["it_admin"] }, undefined);
  });

  it("starts from the document's dates, and saves a changed one with the readers it has", () => {
    const { onSave, dialog } = open({ kind: "everyone" }, { effectiveDate: "2025-01-01", reviewBy: "2026-01-01" });
    const save = within(dialog).getByRole("button", { name: "Save changes" });
    expect(within(dialog).getByLabelText("Effective")).toHaveValue("2025-01-01");
    const reviewBy = within(dialog).getByLabelText("Review by");
    fireEvent.change(reviewBy, { target: { value: "2027-01-01" } });
    expect(save).toBeEnabled();
    fireEvent.change(reviewBy, { target: { value: "2026-01-01" } });
    expect(save).toBeDisabled();
    fireEvent.change(reviewBy, { target: { value: "" } });
    fireEvent.click(save);
    expect(onSave).toHaveBeenCalledExactlyOnceWith({ kind: "everyone" }, { effectiveDate: "2025-01-01", reviewBy: null });
  });
});
