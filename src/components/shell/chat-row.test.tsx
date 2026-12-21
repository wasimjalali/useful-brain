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

it("a menu opened before its code is here opens when it arrives, and its button closes it", async () => {
  const { more } = renderRow();
  // Focus alone fetches the code.
  act(() => more.focus());
  await vi.waitFor(() => expect(code.settle).toHaveLength(2));
  fireEvent.click(more);
  expect(screen.queryByRole("menu")).toBeNull();
  await act(async () => {
    code.settle[1]();
    await loadChatMenu();
  });
  expect(screen.getByRole("menu", { name: "More for Leave" })).toBeInTheDocument();
  fireEvent.pointerDown(more);
  fireEvent.click(more);
  expect(screen.queryByRole("menu")).toBeNull();
  // Radix gives focus back a moment after its menu closes.
  await vi.waitFor(() => expect(more).toHaveFocus());
});
