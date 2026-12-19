import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

import { RoleSelect } from "./role-select";

function mount(disabled = false) {
  const onChange = vi.fn();
  render(<RoleSelect disabled={disabled} name="Priya Shah" onChange={onChange} value="Admin" />);
  return onChange;
}

const trigger = () => screen.getByRole("combobox", { name: "Role for Priya Shah" });

async function expectOpenOn(option: string) {
  await waitFor(() => expect(document.activeElement).toBe(screen.getByRole("option", { name: option })));
}

describe("RoleSelect", () => {
  it("rests as a closed combobox showing the role, with no select mounted", () => {
    mount();
    expect(trigger()).toHaveTextContent("Admin");
    expect(trigger()).toHaveAttribute("aria-expanded", "false");
    expect(document.querySelector("[data-slot=select-trigger], select")).toBeNull();
    expect(screen.queryByRole("listbox")).toBeNull();
  });

  it.each(["Enter", " ", "ArrowDown", "ArrowUp"])("opens from the keyboard with %j on the current role", async (key) => {
    mount();
    trigger().focus();
    fireEvent.keyDown(trigger(), { key });
    await expectOpenOn("Admin");
  });

  it("opens on a mouse press, picks a role and hands focus back to the select", async () => {
    const onChange = mount();
    fireEvent.pointerDown(trigger(), { button: 0, ctrlKey: false, pointerType: "mouse" });
    await expectOpenOn("Admin");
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
    fireEvent.click(trigger());
    expect(screen.queryByRole("listbox")).toBeNull();
  });
});
