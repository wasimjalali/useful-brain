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
    loading: false,
    onQueryChange: vi.fn(),
    onDepartmentChange: vi.fn(),
    onOpen: vi.fn(),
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

  it("renders 12 skeleton rows while loading", () => {
    setup({ loading: true, rows: [] });
    expect(document.querySelectorAll("[data-skeleton-row]").length).toBe(12);
    expect(screen.queryByText("Employee Handbook")).toBeNull();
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
