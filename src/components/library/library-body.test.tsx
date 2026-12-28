// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { LibraryBody } from "./library-body";

afterEach(cleanup);

const rows = [
  { id: "d1", title: "Employee Handbook", readers: "Everyone", effective: "1 Mar 2026" },
  { id: "d2", title: "On-Call Rotation", readers: "Engineering", effective: "Not set" },
];
const chips = [
  { label: "All", count: 2 },
  { label: "Engineering", count: 1 },
  { label: "HR", count: 1 },
  { label: "Legal", count: 0 },
];

function setup(over: Partial<React.ComponentProps<typeof LibraryBody>> = {}) {
  const props = {
    rows,
    chips,
    department: "All",
    query: "",
    sort: { key: "title" as const, direction: "asc" as const },
    onQueryChange: vi.fn(),
    onDepartmentChange: vi.fn(),
    onOpen: vi.fn(),
    onSortChange: vi.fn(),
    openId: null,
    onRequest: vi.fn(),
    ...over,
  };
  render(<LibraryBody {...props} />);
  return props;
}

describe("LibraryBody", () => {
  it("hides chips with zero count", () => {
    setup();
    expect(screen.queryByRole("radio", { name: /Legal/ })).toBeNull();
    expect(screen.getByRole("radio", { name: /Engineering/ }).getAttribute("aria-checked")).toBe("false");
    expect(screen.getByRole("radio", { name: /^All/ }).getAttribute("aria-checked")).toBe("true");
  });

  it("changes department and opens a document from its row", () => {
    const p = setup();
    fireEvent.click(screen.getByRole("radio", { name: /HR/ }));
    expect(p.onDepartmentChange).toHaveBeenCalledWith("HR");
    fireEvent.click(screen.getByRole("button", { name: "On-Call Rotation" }));
    expect(p.onOpen).toHaveBeenCalledWith("d2");
  });

  it("shows one line per document: title, who can read and the effective date", () => {
    setup({ openId: "d1" });
    const table = screen.getByRole("table", { name: "Documents" });
    expect(within(table).getAllByRole("columnheader").map((cell) => cell.textContent)).toEqual([
      "Document",
      "Who can read",
      "Effective",
    ]);
    // Proportional columns, so a title keeps its room when the reader narrows the page.
    expect(table.style.getPropertyValue("--table-cols")).toBe("minmax(0,1.5fr) minmax(0,1fr) 96px");
    const cells = within(within(table).getAllByRole("row")[1]).getAllByRole("cell");
    expect(cells.map((cell) => cell.textContent)).toEqual(["Employee Handbook", "Everyone", "1 Mar 2026"]);
    // The open document's row is marked, and only it.
    expect(screen.getByRole("button", { name: "Employee Handbook" })).toHaveAttribute("aria-current", "true");
    expect(screen.getByRole("button", { name: "On-Call Rotation" })).not.toHaveAttribute("aria-current");
  });

  it("makes the Document and Effective headers sort buttons, marking only the active one", () => {
    setup();
    const table = screen.getByRole("table", { name: "Documents" });
    const documentHead = within(table).getByRole("columnheader", { name: "Document" });
    const effectiveHead = within(table).getByRole("columnheader", { name: "Effective" });
    const documentButton = within(documentHead).getByRole("button", { name: "Document" });
    const effectiveButton = within(effectiveHead).getByRole("button", { name: "Effective" });
    expect(documentButton).toHaveAttribute("type", "button");
    expect(effectiveButton).toHaveAttribute("type", "button");
    expect(documentButton.className).toContain("hover:bg-fill");
    expect(documentButton.className).toContain("active:bg-fill-hover");
    expect(documentButton.lastElementChild).toHaveAttribute("aria-hidden", "true");
    expect(effectiveButton.firstElementChild).toHaveAttribute("aria-hidden", "true");
    expect(effectiveButton.lastChild?.textContent).toBe("Effective");
    expect(documentHead).toHaveAttribute("aria-sort", "ascending");
    expect(effectiveHead).toHaveAttribute("aria-sort", "none");
    expect(documentHead.querySelector("svg")).not.toBeNull();
    expect(effectiveHead.querySelector("svg")).toBeNull();
  });

  it("moves the arrow and aria-sort to the sorted column", () => {
    setup({ sort: { key: "effective", direction: "desc" } });
    const table = screen.getByRole("table", { name: "Documents" });
    const documentHead = within(table).getByRole("columnheader", { name: "Document" });
    const effectiveHead = within(table).getByRole("columnheader", { name: "Effective" });
    expect(documentHead).toHaveAttribute("aria-sort", "none");
    expect(effectiveHead).toHaveAttribute("aria-sort", "descending");
    expect(documentHead.querySelector("svg")).toBeNull();
    expect(effectiveHead.querySelector("svg")).not.toBeNull();
  });

  it("asks for the next order when a header is clicked", () => {
    const p = setup();
    fireEvent.click(screen.getByRole("button", { name: "Document" }));
    expect(p.onSortChange).toHaveBeenCalledWith({ key: "title", direction: "desc" });
    fireEvent.click(screen.getByRole("button", { name: "Effective" }));
    expect(p.onSortChange).toHaveBeenLastCalledWith({ key: "effective", direction: "desc" });

    cleanup();
    const descending = setup({ sort: { key: "effective", direction: "desc" } });
    fireEvent.click(screen.getByRole("button", { name: "Effective" }));
    expect(descending.onSortChange).toHaveBeenCalledWith({ key: "effective", direction: "asc" });
  });

  it("shows the no-match state with both actions", () => {
    const p = setup({ rows: [], query: "2027 holiday", chips: [{ label: "All", count: 0 }] });
    expect(screen.getByText("Nothing you can read matches “2027 holiday”")).toBeTruthy();
    expect(screen.getByText("It may not exist yet, or it may be restricted to another team.")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Request this document" }));
    expect(p.onRequest).toHaveBeenCalledWith("2027 holiday");
    // the field's own clear icon plus the ghost button
    fireEvent.click(screen.getAllByRole("button", { name: "Clear search" }).at(-1)!);
    expect(p.onQueryChange).toHaveBeenCalledWith("");
    expect(p.onDepartmentChange).toHaveBeenCalledWith("All");
  });
});
