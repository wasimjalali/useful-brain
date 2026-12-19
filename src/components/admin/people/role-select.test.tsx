import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

import { Select, SelectTrigger } from "@/components/ui/select";

import { RoleSelect, ROLE_TRIGGER_CLASS } from "./role-select";

function mount(disabled = false) {
  const onChange = vi.fn();
  render(<RoleSelect disabled={disabled} name="Priya Shah" onChange={onChange} value="Admin" />);
  return onChange;
}

// Hidden too: an open list hides the rest of the page from the accessibility tree.
const trigger = () => screen.getByRole("combobox", { hidden: true, name: "Role for Priya Shah" });

/**
 * Waits for the open list's focus on `option`. From a focused control, focus must never sit on the page body on the
 * way; a mouse press opens it from wherever focus was.
 */
async function expectOpenOn(option: string, fromFocus = true) {
  const seen = [document.activeElement];
  await waitFor(() => {
    seen.push(document.activeElement);
    expect(document.activeElement).toBe(screen.getByRole("option", { name: option }));
  });
  if (fromFocus) expect(seen).not.toContain(document.body);
}

describe("RoleSelect", () => {
  it("rests as a closed combobox showing the role, with no select mounted", () => {
    mount();
    expect(trigger()).toHaveTextContent("Admin");
    expect(trigger()).toHaveAttribute("aria-expanded", "false");
    expect(document.querySelector("[data-slot=select-trigger], select")).toBeNull();
    expect(screen.queryByRole("listbox")).toBeNull();
  });

  it("rests drawn with the base select trigger's own classes", () => {
    mount();
    render(
      <Select>
        <SelectTrigger aria-label="Base" className={ROLE_TRIGGER_CLASS} size="sm" />
      </Select>,
    );
    const base = screen.getByRole("combobox", { name: "Base" });
    expect(trigger().className).toBe(base.className);
    expect(trigger()).toHaveAttribute("data-size", base.getAttribute("data-size"));
  });

  // A letter opens the list on the role it starts, like Radix's typeahead in an open list, and changes nothing.
  it.each([
    ["Enter", "Admin"],
    [" ", "Admin"],
    ["ArrowDown", "Admin"],
    ["ArrowUp", "Admin"],
    ["m", "Member"],
    ["M", "Member"],
    ["a", "Admin"],
  ])("opens from the keyboard with %j on %s, with focus kept off the page body", async (key, option) => {
    const onChange = mount();
    trigger().focus();
    fireEvent.keyDown(trigger(), { key });
    await expectOpenOn(option);
    expect(onChange).not.toHaveBeenCalled();
    expect(trigger()).toHaveTextContent("Admin");
  });

  it("opens on a letter once the select is mounted too, instead of changing the role while closed", async () => {
    const onChange = mount();
    trigger().focus();
    fireEvent.keyDown(trigger(), { key: "Enter" });
    await expectOpenOn("Admin");
    fireEvent.keyDown(document.activeElement as HTMLElement, { key: "Escape" });
    await waitFor(() => expect(document.activeElement).toBe(trigger()));
    expect(trigger()).toHaveAttribute("data-slot", "select-trigger");

    fireEvent.keyDown(trigger(), { key: "m" });
    await expectOpenOn("Member");
    expect(onChange).not.toHaveBeenCalled();
    expect(trigger()).toHaveTextContent("Admin");
  });

  it("opens on a mouse press, picks a role and hands focus back to the select", async () => {
    const onChange = mount();
    fireEvent.pointerDown(trigger(), { button: 0, ctrlKey: false, pointerType: "mouse" });
    await expectOpenOn("Admin", false);
    fireEvent.keyDown(document.activeElement as HTMLElement, { key: "ArrowDown" });
    await expectOpenOn("Member");
    fireEvent.keyDown(document.activeElement as HTMLElement, { key: "Enter" });
    expect(onChange).toHaveBeenCalledWith("Member");
    await waitFor(() => expect(document.activeElement).toBe(trigger()));
    expect(trigger()).toHaveAttribute("data-slot", "select-trigger");
  });

  it("doesn't open while disabled", () => {
    mount(true);
    expect(trigger()).toBeDisabled();
    fireEvent.keyDown(trigger(), { key: "Enter" });
    fireEvent.keyDown(trigger(), { key: "m" });
    fireEvent.click(trigger());
    expect(screen.queryByRole("listbox")).toBeNull();
  });
});
