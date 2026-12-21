import { act, createEvent, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("next/link", () => ({
  default: ({ prefetch, ...props }: { prefetch: boolean } & React.ComponentProps<"a">) => <a data-prefetch={String(prefetch)} {...props} />,
}));

import { NavLink, PREFETCH_REST_MS } from "./nav-link";

const onNavigate = vi.fn();
const link = () => screen.getByRole("link", { name: "Library" });

beforeEach(() => {
  vi.useFakeTimers();
  onNavigate.mockClear();
  render(<NavLink href="/library" onNavigate={onNavigate}>Library</NavLink>);
});
afterEach(() => vi.useRealTimers());

describe("NavLink", () => {
  it("prefetches only once the pointer or focus rests on it, or at once when pressed", () => {
    expect(link()).toHaveAttribute("data-prefetch", "false");
    fireEvent.pointerEnter(link());
    act(() => void vi.advanceTimersByTime(PREFETCH_REST_MS - 1));
    fireEvent.pointerLeave(link());
    act(() => void vi.advanceTimersByTime(PREFETCH_REST_MS));
    expect(link()).toHaveAttribute("data-prefetch", "false");
    fireEvent.focus(link());
    act(() => void vi.advanceTimersByTime(PREFETCH_REST_MS));
    expect(link()).toHaveAttribute("data-prefetch", "true");
    fireEvent.blur(link());
    fireEvent.pointerDown(link());
    expect(link()).toHaveAttribute("data-prefetch", "true");
  });

  it("hands a plain click over and leaves a modified one (a new tab) to the browser", () => {
    const plain = createEvent.click(link());
    fireEvent(link(), plain);
    expect(plain.defaultPrevented).toBe(true);
    expect(onNavigate).toHaveBeenCalledExactlyOnceWith("/library");
    for (const modifier of ["metaKey", "ctrlKey", "shiftKey", "altKey"]) {
      const event = createEvent.click(link(), { [modifier]: true });
      fireEvent(link(), event);
      expect(event.defaultPrevented).toBe(false);
    }
    expect(onNavigate).toHaveBeenCalledOnce();
  });
});
