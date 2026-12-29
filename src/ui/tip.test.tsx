import { act, fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";

import { focusAs } from "@/test/focus";

import { IconButton } from "./button";
import { Tip } from "./tip";

function iconButton() {
  render(
    <Tip text="More">
      <IconButton aria-label="More">
        <span />
      </IconButton>
    </Tip>,
  );
  return screen.getByRole("button", { name: "More" });
}

describe("Tip on focus", () => {
  // First in this file, so no key or pointer has been seen yet.
  it("opens for a keyboard user whose very first key is Escape", () => {
    const button = iconButton();
    button.matches = ((selector: string) => selector === ":focus-visible") as typeof button.matches;
    fireEvent.keyDown(document.body, { key: "Escape" });
    act(() => button.focus());
    expect(screen.getByRole("tooltip")).toHaveTextContent("More");
  });

  it("opens on an icon button's keyboard focus and closes when it leaves", () => {
    const button = iconButton();
    focusAs("keyboard", button);
    expect(screen.getByRole("tooltip")).toHaveTextContent("More");
    expect(button).toHaveAccessibleDescription("More");
    act(() => button.blur());
    expect(screen.queryByRole("tooltip")).toBeNull();
  });

  // What a menu does after a mouse pick: it hands focus back to its button.
  it("stays shut when focus isn't the keyboard's", () => {
    const button = iconButton();
    focusAs("mouse", button);
    expect(button).toHaveFocus();
    expect(screen.queryByRole("tooltip")).toBeNull();
  });

  // Chrome can call that handed-back focus visible: the menu button cancelled the mouse's own focus.
  it("stays shut after a pointer press, even when the browser calls the focus visible", () => {
    const button = iconButton();
    focusAs("keyboard", button);
    act(() => button.blur());
    fireEvent.pointerDown(document.body);
    act(() => button.focus());
    expect(button).toHaveFocus();
    expect(screen.queryByRole("tooltip")).toBeNull();
  });
});
