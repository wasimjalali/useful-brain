import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const loadShellData = vi.hoisted(() => vi.fn());
vi.mock("@/app/shell-data", () => ({ loadShellData }));
vi.mock("@/components/shell/app-shell", () => ({ AppShell: () => null }));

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
