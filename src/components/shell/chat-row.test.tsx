import { act, fireEvent, render, screen } from "@testing-library/react";
import { expect, it, vi } from "vitest";

import { SidebarProvider } from "@/components/ui/sidebar";

import { ChatRow } from "./chat-row";
import { loadChatMenu } from "./lazy-chat-menu";

vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn(), prefetch: vi.fn() }) }));

/** The menu's code: each import waits here until a test lets it through or fails it. */
const code = vi.hoisted(() => ({ settle: [] as Array<(error?: Error) => void> }));
vi.mock("./chat-menu", async (original) => {
  await new Promise<void>((resolve, reject) => code.settle.push((error) => (error ? reject(error) : resolve())));
  return original();
});

function renderRow() {
  const onMenuFailed = vi.fn();
  render(
    <SidebarProvider cookieName={null} keyboardShortcut={null} mobileBreakpoint={null}>
      <ChatRow
        active={false}
        answering={false}
        conversation={{ id: "c1", title: "Leave", createdAt: 0, updatedAt: 0 }}
        onDelete={vi.fn()}
        onMenuFailed={onMenuFailed}
        onNavigate={vi.fn()}
        onRename={vi.fn()}
      />
    </SidebarProvider>,
  );
  return { more: screen.getByRole("button", { name: "More for Leave" }), onMenuFailed };
}

// In order: the menu's code arrives once per file, in the second test.
it("a menu whose code can't be fetched says so, and closes", async () => {
  const error = vi.spyOn(console, "error").mockImplementation(() => {});
  const { more, onMenuFailed } = renderRow();
  fireEvent.click(more);
  expect(more).toHaveAttribute("aria-expanded", "true");
  await vi.waitFor(() => expect(code.settle).toHaveLength(1));
  await act(async () => code.settle[0](new Error("offline")));
  await vi.waitFor(() => expect(onMenuFailed).toHaveBeenCalledOnce());
  expect(more).toHaveAttribute("aria-expanded", "false");
  error.mockRestore();
});

it("a menu opened with a key before its code is here starts on Rename when it arrives, and its button closes it", async () => {
  const { more } = renderRow();
  // Focus alone fetches the code.
  act(() => more.focus());
  await vi.waitFor(() => expect(code.settle).toHaveLength(2));
  fireEvent.click(more, { detail: 0 });
  expect(screen.queryByRole("menu")).toBeNull();
  await act(async () => {
    code.settle[1]();
    await loadChatMenu();
  });
  expect(screen.getByRole("menu", { name: "More for Leave" })).toBeInTheDocument();
  expect(screen.getByRole("menuitem", { name: "Rename" })).toHaveFocus();
  fireEvent.pointerDown(more);
  fireEvent.click(more, { detail: 1 });
  expect(screen.queryByRole("menu")).toBeNull();
  // Radix gives focus back a moment after its menu closes.
  await vi.waitFor(() => expect(more).toHaveFocus());
});

it("with its code here, every key that opens it starts on Rename, and a pointer doesn't", async () => {
  const { more } = renderRow();
  const rename = () => screen.getByRole("menuitem", { name: "Rename" });
  const close = async () => {
    fireEvent.keyDown(screen.getByRole("menu"), { key: "Escape" });
    await vi.waitFor(() => expect(more).toHaveFocus());
  };
  act(() => more.focus());
  for (const open of [
    () => fireEvent.click(more, { detail: 0 }),
    () => fireEvent.keyDown(more, { key: "ArrowDown" }),
    () => fireEvent.click(more, { detail: 0 }),
  ]) {
    open();
    expect(rename()).toHaveFocus();
    await close();
  }
  fireEvent.pointerMove(more);
  fireEvent.click(more, { detail: 1 });
  expect(rename()).not.toHaveFocus();
  expect(screen.getByRole("menu")).toHaveFocus();
});

it("a rename finished before the closed menu gives focus back keeps focus on the row's link", async () => {
  const { more } = renderRow();
  act(() => more.focus());
  fireEvent.click(more, { detail: 0 });
  // Radix gives focus back in a timer once its menu is gone. A quick rename can be done by then.
  vi.useFakeTimers();
  try {
    fireEvent.click(screen.getByRole("menuitem", { name: "Rename" }));
    const field = screen.getByRole("textbox", { name: "Rename Leave" });
    expect(field).toHaveFocus();
    fireEvent.change(field, { target: { value: "Parental leave" } });
    fireEvent.keyDown(field, { key: "Enter" });
    expect(screen.getByRole("link", { name: "Leave" })).toHaveFocus();
    expect(vi.getTimerCount()).toBeGreaterThan(0);
    act(() => vi.runAllTimers());
    expect(screen.getByRole("link", { name: "Leave" })).toHaveFocus();
  } finally {
    vi.useRealTimers();
  }
});
