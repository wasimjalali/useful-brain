import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { useState } from "react";
import { describe, expect, it, vi } from "vitest";

import { hover } from "@/test/hover";

import { CitationChip } from "./citation-chip";
import { Field, PasswordField, RowInput, SearchField } from "./field";
import { Segmented } from "./segmented";
import {
  PlainTableCell,
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeaderRow,
  TableRow,
  TableRowActions,
} from "./table";

const options = [
  { value: "cited", label: "Cited" },
  { value: "retrieved", label: "Retrieved" },
];

function Radios({ onChange }: { onChange?: (v: string) => void }) {
  const [value, setValue] = useState("cited");
  return (
    <Segmented
      label="Evidence view"
      mode="radiogroup"
      onChange={(v) => {
        setValue(v);
        onChange?.(v);
      }}
      options={options}
      value={value}
    />
  );
}

describe("Segmented", () => {
  it("radiogroup mode uses radio roles with aria-checked", () => {
    render(<Radios />);
    expect(screen.getByRole("radiogroup", { name: "Evidence view" })).toBeInTheDocument();
    expect(screen.getByRole("radio", { name: "Cited" })).toHaveAttribute("aria-checked", "true");
    expect(screen.getByRole("radio", { name: "Retrieved" })).toHaveAttribute("aria-checked", "false");
  });

  it("picks on click and keeps the choice when the picked option is clicked again", () => {
    const onChange = vi.fn();
    render(<Radios onChange={onChange} />);
    fireEvent.click(screen.getByRole("radio", { name: "Retrieved" }));
    expect(onChange).toHaveBeenLastCalledWith("retrieved");
    expect(screen.getByRole("radio", { name: "Retrieved" })).toHaveAttribute("aria-checked", "true");
    fireEvent.click(screen.getByRole("radio", { name: "Retrieved" }));
    expect(onChange).toHaveBeenCalledTimes(1);
    expect(screen.getByRole("radio", { name: "Retrieved" })).toHaveAttribute("aria-checked", "true");
  });

  it("arrow keys move to the next option and pick it, as radios do", async () => {
    const onChange = vi.fn();
    render(<Radios onChange={onChange} />);
    const cited = screen.getByRole("radio", { name: "Cited" });
    cited.focus();
    expect(onChange).not.toHaveBeenCalled();
    fireEvent.keyDown(cited, { key: "ArrowRight" });
    const retrieved = screen.getByRole("radio", { name: "Retrieved" });
    await waitFor(() => expect(retrieved).toHaveFocus());
    expect(onChange).toHaveBeenCalledExactlyOnceWith("retrieved");
    expect(retrieved).toHaveAttribute("aria-checked", "true");
  });

  it("picks nothing when Tab lands on an empty choice, and still picks on an arrow", async () => {
    const onChange = vi.fn();
    render(<Segmented label="Evidence view" onChange={onChange} options={options} value="" />);
    const cited = screen.getByRole("radio", { name: "Cited" });
    // Tab focuses the group, which hands the focus to its first option.
    act(() => screen.getByRole("radiogroup", { name: "Evidence view" }).focus());
    expect(cited).toHaveFocus();
    expect(onChange).not.toHaveBeenCalled();
    fireEvent.keyDown(cited, { key: "ArrowRight" });
    await waitFor(() => expect(onChange).toHaveBeenCalledExactlyOnceWith("retrieved"));
  });

  it("tablist mode uses tab roles with aria-selected", () => {
    render(<Segmented label="Evidence" mode="tablist" onChange={() => {}} options={options} value="retrieved" />);
    expect(screen.getByRole("tablist", { name: "Evidence" })).toBeInTheDocument();
    expect(screen.getByRole("tab", { name: "Retrieved" })).toHaveAttribute("aria-selected", "true");
    expect(screen.getByRole("tab", { name: "Cited" })).toHaveAttribute("aria-selected", "false");
  });

  it("tablist mode picks with the pointer and with arrow keys", async () => {
    function Tabs() {
      const [value, setValue] = useState("cited");
      return <Segmented label="Evidence" mode="tablist" onChange={setValue} options={options} value={value} />;
    }
    render(<Tabs />);
    const cited = screen.getByRole("tab", { name: "Cited" });
    const retrieved = screen.getByRole("tab", { name: "Retrieved" });
    fireEvent.mouseDown(retrieved);
    expect(retrieved).toHaveAttribute("aria-selected", "true");
    retrieved.focus();
    fireEvent.keyDown(retrieved, { key: "ArrowLeft" });
    await waitFor(() => expect(cited).toHaveFocus());
    expect(cited).toHaveAttribute("aria-selected", "true");
  });

  it("never wraps or shrinks an option, in either mode", () => {
    // flex-none is shrink-0 too (tailwind-merge keeps the later of the two).
    const fixed = (element: HTMLElement) => {
      expect(element).toHaveClass("whitespace-nowrap");
      expect(element.classList.contains("shrink-0") || element.classList.contains("flex-none")).toBe(true);
    };
    const { unmount } = render(<Segmented label="Period" onChange={() => {}} options={options} value="cited" />);
    for (const radio of within(screen.getByRole("radiogroup", { name: "Period" })).getAllByRole("radio")) fixed(radio);
    expect(screen.getByRole("radiogroup", { name: "Period" })).toHaveClass("shrink-0");
    unmount();
    render(<Segmented label="Evidence" mode="tablist" onChange={() => {}} options={options} value="cited" />);
    for (const tab of screen.getAllByRole("tab")) fixed(tab);
    expect(screen.getByRole("tablist")).toHaveClass("shrink-0");
  });

  it("tabs don't point at a panel the caller doesn't render", () => {
    render(<Segmented label="Evidence" mode="tablist" onChange={() => {}} options={options} value="cited" />);
    for (const tab of screen.getAllByRole("tab")) expect(tab).not.toHaveAttribute("aria-controls");
  });
});

describe("Segmented extras", () => {
  const withDisabled = [
    { value: "a", label: "A", disabled: true },
    { value: "b", label: "B" },
    { value: "c", label: "C" },
    { value: "d", label: "D", disabled: true },
  ];

  it("arrow keys skip disabled options and wrap", async () => {
    render(<Segmented label="x" onChange={() => {}} options={withDisabled} value="b" />);
    const b = screen.getByRole("radio", { name: "B" });
    b.focus();
    fireEvent.keyDown(b, { key: "ArrowRight" });
    await waitFor(() => expect(screen.getByRole("radio", { name: "C" })).toHaveFocus());
    fireEvent.keyDown(screen.getByRole("radio", { name: "C" }), { key: "ArrowRight" });
    await waitFor(() => expect(b).toHaveFocus());
  });

  it("a disabled option can't be picked", () => {
    const onChange = vi.fn();
    render(<Segmented label="x" onChange={onChange} options={withDisabled} value="b" />);
    expect(screen.getByRole("radio", { name: "A" })).toBeDisabled();
    fireEvent.click(screen.getByRole("radio", { name: "A" }));
    expect(onChange).not.toHaveBeenCalled();
  });
});

describe("CitationChip caller handlers", () => {
  it("chains caller focus and mouse handlers with onHover", () => {
    const onFocus = vi.fn();
    const onMouseEnter = vi.fn();
    const onHover = vi.fn();
    render(<CitationChip n={1} onFocus={onFocus} onHover={onHover} onMouseEnter={onMouseEnter} />);
    const chip = screen.getByRole("button", { name: "Citation 1" });
    fireEvent.focus(chip);
    fireEvent.mouseEnter(chip);
    expect(onFocus).toHaveBeenCalledTimes(1);
    expect(onMouseEnter).toHaveBeenCalledTimes(1);
    expect(onHover).toHaveBeenCalledWith(true);
  });
});

describe("Field describedby", () => {
  it("merges a caller aria-describedby with the error id", () => {
    render(<Field aria-describedby="hint" error="Bad" label="Name" />);
    const input = screen.getByLabelText("Name");
    const ids = input.getAttribute("aria-describedby")?.split(" ");
    expect(ids?.[0]).toBe("hint");
    expect(ids).toHaveLength(2);
  });
});

describe("Field", () => {
  it("links the label to the input", () => {
    render(<Field label="Email" />);
    expect(screen.getByLabelText("Email")).toBeInTheDocument();
  });

  it("links the error message with aria-describedby and marks invalid", () => {
    render(<Field label="Email" error="Use your Brightwell email." />);
    const input = screen.getByLabelText("Email");
    expect(input).toHaveAttribute("aria-invalid", "true");
    const message = screen.getByText("Use your Brightwell email.");
    expect(input.getAttribute("aria-describedby")).toBe(message.id);
  });

  it("disables the input", () => {
    render(<Field label="Email" disabled />);
    expect(screen.getByLabelText("Email")).toBeDisabled();
  });
});

describe("RowInput", () => {
  it("is named by its label with no visible label, and links a left-aligned error", () => {
    const { rerender } = render(<RowInput label="Company name" onChange={() => {}} value="Acme" />);
    const input = screen.getByRole("textbox", { name: "Company name" });
    expect(screen.queryByText("Company name")).toBeNull();
    expect(input).not.toHaveAttribute("aria-invalid");
    rerender(<RowInput error="Company name is required." label="Company name" onChange={() => {}} value="" />);
    expect(input).toHaveAttribute("aria-invalid", "true");
    expect(input).toHaveAccessibleDescription("Company name is required.");
    expect(input.closest("[data-slot=input-group]")).toHaveAttribute("data-invalid", "true");
    expect(screen.getByText("Company name is required.").parentElement).toHaveClass("text-left");
  });
});

describe("PasswordField", () => {
  it("reveals and hides the password, and the toggle's name says what a press does", () => {
    render(<PasswordField label="Password" />);
    const input = screen.getByLabelText("Password");
    const toggle = screen.getByRole("button", { name: "Show password" });
    expect(input).toHaveAttribute("type", "password");
    expect(toggle).toHaveAttribute("aria-pressed", "false");
    fireEvent.click(toggle);
    expect(input).toHaveAttribute("type", "text");
    expect(toggle).toHaveAccessibleName("Hide password");
    expect(toggle).toHaveAttribute("aria-pressed", "true");
    fireEvent.click(toggle);
    expect(input).toHaveAttribute("type", "password");
    expect(toggle).toHaveAccessibleName("Show password");
  });
});

describe("SearchField", () => {
  it("shows a clear button only when there is a value", () => {
    const onChange = vi.fn();
    const { rerender } = render(<SearchField label="Search titles" onChange={onChange} value="" />);
    expect(screen.queryByRole("button", { name: "Clear search" })).toBeNull();
    rerender(<SearchField label="Search titles" onChange={onChange} value="leave" />);
    fireEvent.click(screen.getByRole("button", { name: "Clear search" }));
    expect(onChange).toHaveBeenCalledWith("");
  });
});

describe("TableCell", () => {
  it("exposes the full text via a tooltip, with an explicit override", async () => {
    render(
      <Table columns="1fr" label="t">
        <TableRow>
          <TableCell>Long text</TableCell>
          <TableCell title="Full">short</TableCell>
        </TableRow>
      </Table>,
    );
    // No tooltip is mounted until the pointer comes in: a long table carries no tooltip state per cell.
    expect(document.querySelector("[data-slot=tooltip-trigger]")).toBeNull();
    hover(() => screen.getByRole("cell", { name: "Long text" }));
    expect(await screen.findByRole("tooltip")).toHaveTextContent("Long text");
    fireEvent.keyDown(document, { key: "Escape" });
    await waitFor(() => expect(screen.queryByRole("tooltip")).toBeNull());
    hover(() => screen.getByRole("cell", { name: "short" }));
    expect(await screen.findByRole("tooltip")).toHaveTextContent("Full");
  });

  it("waits the full delay on every hint, not just the first, as the pointer moves down a column", () => {
    vi.useFakeTimers();
    try {
      render(
        <Table columns="1fr" label="t">
          <TableRow>
            <TableCell>First</TableCell>
          </TableRow>
          <TableRow>
            <TableCell>Second</TableCell>
          </TableRow>
        </Table>,
      );
      hover(() => screen.getByRole("cell", { name: "First" }));
      act(() => vi.advanceTimersByTime(500));
      expect(screen.getByRole("tooltip")).toHaveTextContent("First");
      hover(() => screen.getByRole("cell", { name: "Second" }));
      act(() => vi.advanceTimersByTime(499));
      expect(screen.getByRole("tooltip")).toHaveTextContent("First");
      act(() => vi.advanceTimersByTime(1));
      expect(screen.getByRole("tooltip")).toHaveTextContent("Second");
    } finally {
      vi.useRealTimers();
    }
  });

  it("keeps a cell's own pointer-enter handler, with its event", () => {
    const onPointerEnter = vi.fn();
    render(
      <Table columns="1fr" label="t">
        <TableRow>
          <TableCell onPointerEnter={onPointerEnter}>Text</TableCell>
        </TableRow>
      </Table>,
    );
    fireEvent.pointerEnter(screen.getByRole("cell", { name: "Text" }));
    expect(onPointerEnter).toHaveBeenCalledWith(expect.objectContaining({ type: "pointerenter" }));
  });
});

describe("Table", () => {
  it("renders table, header, rows and cells with roles", () => {
    render(
      <Table columns="1fr 100px" label="Documents">
        <TableHeaderRow>
          <TableHead>Document</TableHead>
          <TableHead>Department</TableHead>
        </TableHeaderRow>
        <TableRow>
          <TableCell>Parental Leave Policy</TableCell>
          <TableCell>HR</TableCell>
          <TableRowActions>
            <button type="button">Ask about this</button>
          </TableRowActions>
        </TableRow>
      </Table>,
    );
    expect(screen.getByRole("table", { name: "Documents" })).toBeInTheDocument();
    expect(screen.getAllByRole("row")).toHaveLength(2);
    expect(screen.getByRole("columnheader", { name: "Document" })).toBeInTheDocument();
    expect(screen.getByRole("cell", { name: "Parental Leave Policy" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Ask about this" })).toBeInTheDocument();
  });

  it("states every role as an attribute, so Safari keeps the table semantics of grid-laid rows", () => {
    render(
      <Table columns="1fr 100px" label="Documents">
        <TableHeaderRow>
          <TableHead>Document</TableHead>
        </TableHeaderRow>
        <TableBody>
          <TableRow>
            <TableCell>Parental Leave Policy</TableCell>
            <PlainTableCell>HR</PlainTableCell>
            <TableRowActions>
              <button type="button">Ask about this</button>
            </TableRowActions>
          </TableRow>
        </TableBody>
      </Table>,
    );
    const roleOf = (selector: string) => [...document.querySelectorAll(selector)].map((element) => element.getAttribute("role"));
    expect(roleOf("table")).toEqual(["table"]);
    expect(roleOf("thead, tbody")).toEqual(["rowgroup", "rowgroup"]);
    expect(roleOf("tr")).toEqual(["row", "row"]);
    expect(roleOf("th")).toEqual(["columnheader"]);
    expect(roleOf("td")).toEqual(["cell", "cell", "cell"]);
  });
});
