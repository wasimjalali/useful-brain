import { render } from "@testing-library/react";
import type { ReactElement, ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const loadShellData = vi.hoisted(() => vi.fn());
vi.mock("@/app/shell-data", () => ({ loadShellData }));
vi.mock("@/components/shell/app-shell", () => ({ AppShell: () => null }));

vi.mock("next/navigation", () => ({ useSearchParams: () => new URLSearchParams() }));

import { answeringChats, resetAnswering } from "@/components/chat/answering-store";

import AppLayout from "./layout";

/** Whether the layout has let the first bytes go. */
function firstBytes() {
  const state = { sent: false };
  void AppLayout({ children: null }).then(() => {
    state.sent = true;
  });
  return state;
}

describe("the shell's first bytes", () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it("wait for the shell's data, so a fast load paints no skeleton", async () => {
    const data = Promise.withResolvers();
    loadShellData.mockReturnValue(data.promise);
    const first = firstBytes();
    await vi.advanceTimersByTimeAsync(100);
    expect(first.sent).toBe(false);
    data.resolve({});
    await vi.advanceTimersByTimeAsync(0);
    expect(first.sent).toBe(true);
  });

  it("go out with the skeleton when the data is slow", async () => {
    loadShellData.mockReturnValue(new Promise(() => {}));
    const first = firstBytes();
    await vi.advanceTimersByTimeAsync(300);
    expect(first.sent).toBe(true);
  });
});

it("a page load names the tab, and puts the answering dot on the chats that are still answering", async () => {
  vi.stubGlobal("fetch", vi.fn(() => new Promise(() => {})));
  loadShellData.mockResolvedValue({
    workspace: { productName: "Brightwell Brain" },
    conversations: [
      { id: "c-1", title: "Refund window", createdAt: 1, updatedAt: 2, runningRequestId: "r-1" },
      { id: "c-2", title: "Parental leave", createdAt: 1, updatedAt: 1 },
    ],
  });
  const layout = (await AppLayout({ children: null })) as ReactElement<{
    children: ReactElement<object, (props: object) => Promise<ReactNode>>;
  }>;
  const shell = layout.props.children;
  render(await shell.type(shell.props));
  expect([...answeringChats()]).toEqual(["c-1"]);
  // The shell carries the tab's name itself, so it's there while Next's own title is on its way.
  expect(document.title).toBe("Brightwell Brain");
  resetAnswering();
  vi.unstubAllGlobals();
});
