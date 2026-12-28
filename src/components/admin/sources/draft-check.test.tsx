import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import type { ConflictCheck, DraftCheckResponse, ToFixConflict } from "@/lib/contracts/to-fix";
import { actionFailure, actionSuccess, AppError } from "@/lib/rag/app-errors";

import { DraftCheck, DRAFT_CHECK_POLL_MS, type DraftCheckActions } from "./draft-check";

const side = (title: string, inDraft: boolean): ToFixConflict["a"] => ({
  document: { id: title, title, fileName: "x.md", synced: false, inDraft }, effectiveDate: null, section: "Laptops", text: "After 3 years.", start: 0, end: 5,
});
const conflict: ToFixConflict = {
  kind: "conflict", id: "cf-1", difference: "Laptops after 3 or 4 years", a: side("Handbook", false), b: side("New Budget", true), people: 0, foundAt: 1,
};
const state = (status: ConflictCheck["status"] | null, conflicts: ToFixConflict[] = [], partial = false) =>
  actionSuccess<DraftCheckResponse>({ check: status && { status, at: 1, partial }, conflicts });
const failed = () => actionFailure(new AppError("VALIDATION_FAILED", "No.", false), { code: "INTERNAL_ERROR", message: "", retryable: true });
const actions = (over: Partial<DraftCheckActions> = {}): DraftCheckActions => ({
  loadDraftCheck: vi.fn(async () => state("done")),
  startCheck: vi.fn(async () => actionSuccess({ check: { status: "running" as const, at: 1, partial: false } })),
  notAConflict: vi.fn(async () => actionSuccess({ ok: true as const })),
  suggestFix: vi.fn(async () =>
    actionSuccess({
      document: { id: "Handbook", title: "Handbook", fileName: "x.md" }, version: "v1", route: "edit" as const, section: "Laptops", before: "After 3 years.", at: 0, after: "After 4 years.", sources: [], tooWide: [],
    }),
  ),
  addFix: vi.fn(async () => actionSuccess({ ok: true as const, generationId: "g-1", documentId: "Handbook" })),
  replaceDocument: vi.fn(async () => failed()),
  putFile: vi.fn(async () => ({ ok: true as const })),
  ...over,
});
const show = (a: DraftCheckActions, onDraftChanged = vi.fn()) => {
  render(<DraftCheck actions={a} draftId="g-1" onDraftChanged={onDraftChanged} />);
  return onDraftChanged;
};

afterEach(() => vi.useRealTimers());

describe("DraftCheck", () => {
  it("starts the check itself once, waits for it and shows what disagrees", async () => {
    vi.useFakeTimers();
    const a = actions({
      loadDraftCheck: vi.fn().mockResolvedValueOnce(state(null)).mockResolvedValueOnce(state("running")).mockResolvedValue(state("done", [conflict])),
    });
    show(a);
    await act(async () => {});
    expect(a.startCheck).toHaveBeenCalledExactlyOnceWith("g-1");
    expect(screen.getByRole("status", { name: "" })).toHaveTextContent("Comparing the new documents with the rest. You can promote without waiting.");
    await act(() => vi.advanceTimersByTimeAsync(2 * DRAFT_CHECK_POLL_MS));
    expect(screen.getByText("1 passage in this draft may disagree with other documents. You can still promote it.")).toBeInTheDocument();
    expect(screen.getByRole("list", { name: "Passages that may disagree" })).toHaveTextContent("Laptops after 3 or 4 yearsHandbook and New Budget");
    await act(() => vi.advanceTimersByTimeAsync(5 * DRAFT_CHECK_POLL_MS));
    expect(a.loadDraftCheck).toHaveBeenCalledTimes(3);
    expect(a.startCheck).toHaveBeenCalledOnce();
  });

  it("says when nothing disagrees, and when some of it couldn't be compared", async () => {
    show(actions({ loadDraftCheck: vi.fn(async () => state("done", [], true)) }));
    expect(await screen.findByText("The new documents don't disagree with the rest. Some passages couldn't be compared.")).toBeInTheDocument();
  });

  it("doesn't start again by itself after a failed check, only when asked", async () => {
    const a = actions({ loadDraftCheck: vi.fn(async () => state("failed")) });
    show(a);
    fireEvent.click(await screen.findByRole("button", { name: "Try again" }));
    await waitFor(() => expect(a.startCheck).toHaveBeenCalledOnce());
    expect(await screen.findByText(/Comparing the new documents/)).toBeInTheDocument();
  });

  it("puts a pair aside, and fixes only the document that's already live", async () => {
    const a = actions({ loadDraftCheck: vi.fn(async () => state("done", [conflict])) });
    const changed = show(a);
    fireEvent.click(await screen.findByRole("button", { name: "Compare: Laptops after 3 or 4 years" }));
    const dialog = screen.getByRole("dialog", { name: "These documents disagree" });
    expect(within(dialog).queryByRole("button", { name: "Fix this one: New Budget" })).toBeNull();
    expect(within(dialog).getByText("In the open draft")).toBeInTheDocument();
    fireEvent.click(within(dialog).getByRole("button", { name: "Fix this one: Handbook" }));
    await screen.findByRole("textbox", { name: "New" });
    fireEvent.click(screen.getByRole("button", { name: "Add to draft" }));
    await waitFor(() => expect(changed).toHaveBeenCalledOnce());

    fireEvent.click(screen.getByRole("button", { name: "Compare: Laptops after 3 or 4 years" }));
    fireEvent.click(screen.getByRole("button", { name: "Not a conflict" }));
    expect(await screen.findByText("The new documents don't disagree with the rest.")).toBeInTheDocument();
    expect(a.notAConflict).toHaveBeenCalledExactlyOnceWith("cf-1");
  });

  it("drops every disagreement between the same two passages once one of them is put aside", async () => {
    const twin = { ...conflict, id: "cf-1-b", difference: "Approved by finance or facilities" };
    const other = { ...conflict, id: "cf-2", difference: "Travel booked by staff or an agent", a: side("Travel", false) };
    show(actions({ loadDraftCheck: vi.fn(async () => state("done", [conflict, twin, other])) }));
    fireEvent.click(await screen.findByRole("button", { name: "Compare: Laptops after 3 or 4 years" }));
    fireEvent.click(screen.getByRole("button", { name: "Not a conflict" }));
    await waitFor(() => expect(screen.getAllByRole("button", { name: /^Compare: / })).toHaveLength(1));
    expect(screen.getByRole("button", { name: "Compare: Travel booked by staff or an agent" })).toBeInTheDocument();
  });
});
