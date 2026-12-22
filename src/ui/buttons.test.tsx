import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { useState } from "react";
import { describe, expect, it, vi } from "vitest";

import { Button, ButtonLink, IconButton } from "./button";
import { CitationChip } from "./citation-chip";
import { FilterChip } from "./chip";
import { FilterChips } from "./filter-chip";
import { XIcon } from "@/components/icons";

describe("ButtonLink", () => {
  it("is a link that looks like a button", () => {
    render(<ButtonLink href="/admin/sources">Add document</ButtonLink>);
    const link = screen.getByRole("link", { name: "Add document" });
    expect(link).toHaveAttribute("href", "/admin/sources");
    expect(link).toHaveAttribute("data-variant", "soft");
    expect(link).not.toHaveAttribute("type");
  });
});

describe("Button", () => {
  it.each([
    ["primary", "default"],
    ["secondary", "soft"],
    ["ghost", "ghost"],
  ] as const)("renders the %s variant on the base %s button", (variant, base) => {
    render(<Button variant={variant} size={36}>Approve and run</Button>);
    const button = screen.getByRole("button", { name: "Approve and run" });
    expect(button).toHaveAttribute("data-slot", "button");
    expect(button).toHaveAttribute("data-variant", base);
    expect(button).toHaveClass("h-9");
    expect(button).toHaveAttribute("type", "button");
  });

  it("does not fire when disabled", () => {
    const onClick = vi.fn();
    render(<Button disabled onClick={onClick}>Retry</Button>);
    fireEvent.click(screen.getByRole("button", { name: "Retry" }));
    expect(onClick).not.toHaveBeenCalled();
    expect(screen.getByRole("button", { name: "Retry" })).toBeDisabled();
  });

  it("keeps the label next to an icon", () => {
    render(<Button variant="secondary" icon={<XIcon data-testid="icon" />}>Retry</Button>);
    expect(screen.getByRole("button", { name: "Retry" })).toContainElement(screen.getByTestId("icon"));
  });
});

describe("IconButton", () => {
  it("is named by its aria-label and passes its pressed state through", () => {
    render(<IconButton aria-label="Copy answer" aria-pressed><XIcon /></IconButton>);
    const button = screen.getByRole("button", { name: "Copy answer" });
    expect(button).toHaveAttribute("data-size", "icon");
    expect(button).toHaveAttribute("aria-pressed", "true");
  });
});

describe("FilterChip", () => {
  it("exposes pressed state and the count", () => {
    const onClick = vi.fn();
    render(<FilterChip pressed count={12} onClick={onClick}>Engineering</FilterChip>);
    const chip = screen.getByRole("button", { name: /Engineering/ });
    expect(chip).toHaveAttribute("aria-pressed", "true");
    expect(chip).toHaveTextContent("12");
    fireEvent.click(chip);
    expect(onClick).toHaveBeenCalledTimes(1);
  });

  it("is the base toggle, pressed only when the caller says so", () => {
    const { rerender } = render(<FilterChip pressed>HR</FilterChip>);
    const chip = screen.getByRole("button", { name: "HR" });
    expect(chip).toHaveAttribute("data-slot", "toggle");
    fireEvent.click(chip);
    expect(chip).toHaveAttribute("data-state", "on");
    rerender(<FilterChip pressed={false}>HR</FilterChip>);
    expect(chip).toHaveAttribute("data-state", "off");
  });

  it("is not pressed by default", () => {
    render(<FilterChip>HR</FilterChip>);
    expect(screen.getByRole("button", { name: "HR" })).toHaveAttribute("aria-pressed", "false");
  });
});

describe("CitationChip", () => {
  it("is a button named Citation n", () => {
    render(<CitationChip n={1} />);
    expect(screen.getByRole("button", { name: "Citation 1" })).toHaveTextContent("1");
  });

  it("marks the active state and reports hover and click", () => {
    const onHover = vi.fn();
    const onClick = vi.fn();
    render(<CitationChip n={2} active onHover={onHover} onClick={onClick} />);
    const chip = screen.getByRole("button", { name: "Citation 2" });
    expect(chip).toHaveAttribute("data-active", "true");
    fireEvent.mouseEnter(chip);
    expect(onHover).toHaveBeenCalledWith(true);
    fireEvent.mouseLeave(chip);
    expect(onHover).toHaveBeenCalledWith(false);
    fireEvent.click(chip);
    expect(onClick).toHaveBeenCalledTimes(1);
  });
});

describe("FilterChips", () => {
  const options = [
    { value: "all", label: "All", count: 3 },
    { value: "hr", label: "HR", count: 2 },
  ];

  it("is one radio group whose picked chip stays picked when clicked again", () => {
    const onChange = vi.fn();
    render(<FilterChips label="Filter by department" onChange={onChange} options={options} value="all" />);
    expect(screen.getByRole("radiogroup", { name: "Filter by department" })).toHaveAttribute("data-slot", "toggle-group");
    const all = screen.getByRole("radio", { name: /All/ });
    expect(all).toHaveAttribute("aria-checked", "true");
    expect(all).toHaveTextContent("3");
    fireEvent.click(all);
    expect(onChange).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("radio", { name: /HR/ }));
    expect(onChange).toHaveBeenCalledWith("hr");
  });

  it("arrow keys move to the next chip and pick it, as radios do", async () => {
    function Chips({ onChange }: { onChange: (value: string) => void }) {
      const [value, setValue] = useState("all");
      return (
        <FilterChips
          label="Filter by department"
          onChange={(next) => {
            setValue(next);
            onChange(next);
          }}
          options={options}
          value={value}
        />
      );
    }
    const onChange = vi.fn();
    render(<Chips onChange={onChange} />);
    const all = screen.getByRole("radio", { name: /All/ });
    all.focus();
    fireEvent.keyDown(all, { key: "ArrowRight" });
    const hr = screen.getByRole("radio", { name: /HR/ });
    await waitFor(() => expect(hr).toHaveFocus());
    expect(onChange).toHaveBeenCalledExactlyOnceWith("hr");
    expect(hr).toHaveAttribute("aria-checked", "true");
  });
});
