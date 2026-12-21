// @vitest-environment jsdom
import { act, cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { GlobalShortcuts } from "./shortcuts";

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

function setup(field?: React.ReactNode, onUndo = () => false) {
  const onSearch = vi.fn();
  const onNewChat = vi.fn();
  render(
    <>
      {field}
      <GlobalShortcuts onNewChat={onNewChat} onSearch={onSearch} onUndo={onUndo} />
    </>,
  );
  return { onSearch, onNewChat };
}

function press(init: KeyboardEventInit, target: Element = document.body) {
  const event = new KeyboardEvent("keydown", { bubbles: true, cancelable: true, ...init });
  act(() => {
    target.dispatchEvent(event);
  });
  return event;
}

describe("GlobalShortcuts", () => {
  it("opens search with Ctrl+K from any text field, while Ctrl+N keeps the field's own binding", () => {
    const { onSearch, onNewChat } = setup(<input aria-label="Other field" />);
    const field = screen.getByLabelText("Other field");
    expect(press({ key: "k", ctrlKey: true }, field).defaultPrevented).toBe(true);
    expect(onSearch).toHaveBeenCalledOnce();
    expect(press({ key: "n", ctrlKey: true }, field).defaultPrevented).toBe(false);
    expect(onNewChat).not.toHaveBeenCalled();
  });

  it("finds the key by its place on a non-Latin layout", () => {
    const { onSearch, onNewChat } = setup();
    press({ key: "л", code: "KeyK", ctrlKey: true });
    press({ key: "т", code: "KeyN", ctrlKey: true });
    expect(onSearch).toHaveBeenCalledOnce();
    expect(onNewChat).toHaveBeenCalledOnce();
    // A Latin letter is taken as typed, wherever it sits (a Dvorak K is on another key).
    press({ key: "t", code: "KeyK", ctrlKey: true });
    expect(onSearch).toHaveBeenCalledOnce();
  });

  // Deleting the open chat lands on a new one with its empty composer focused.
  it("undoes from the composer while it's empty, and leaves Ctrl+Z to it once there's text", () => {
    const onUndo = vi.fn(() => true);
    setup(<textarea aria-label="Question" data-composer="true" />, onUndo);
    const field = screen.getByLabelText<HTMLTextAreaElement>("Question");
    expect(press({ key: "z", ctrlKey: true }, field).defaultPrevented).toBe(true);
    expect(onUndo).toHaveBeenCalledOnce();
    field.value = "Half a question";
    expect(press({ key: "z", ctrlKey: true }, field).defaultPrevented).toBe(false);
    expect(onUndo).toHaveBeenCalledOnce();
  });

  it("acts once for a held key", () => {
    const { onSearch } = setup();
    press({ key: "k", ctrlKey: true });
    expect(press({ key: "k", ctrlKey: true, repeat: true }).defaultPrevented).toBe(true);
    expect(onSearch).toHaveBeenCalledOnce();
  });

  it("uses ⌘ on a Mac and leaves Ctrl+K to the field there", () => {
    vi.stubGlobal("navigator", { ...navigator, platform: "MacIntel" });
    const { onSearch } = setup();
    expect(press({ key: "k", ctrlKey: true }).defaultPrevented).toBe(false);
    press({ key: "k", metaKey: true });
    expect(onSearch).toHaveBeenCalledOnce();
  });
});
