import { act, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

import { readTheme } from "@/lib/theme";

import { AccountRow } from "./account-row";
import { loadAccountMenu } from "./lazy-account-menu";

vi.mock("./lazy-overlays", () => ({ prefetchSettings: vi.fn() }));

/** The menu's code: each import waits here until a test lets it through or fails it. */
const code = vi.hoisted(() => ({ settle: [] as Array<(error?: Error) => void> }));
vi.mock("./account-menu", async (original) => {
  await new Promise<void>((resolve, reject) => code.settle.push((error) => (error ? reject(error) : resolve())));
  return original();
});

beforeEach(() => {
  window.localStorage.clear();
  window.matchMedia = (() => ({ matches: false, addEventListener: () => {}, removeEventListener: () => {} })) as unknown as typeof window.matchMedia;
});
afterEach(() => void Reflect.deleteProperty(window, "matchMedia"));

function renderRow(props: Partial<Parameters<typeof AccountRow>[0]> = {}) {
  const handlers = {
    onConnectedApps: vi.fn(),
    onMenuFailed: vi.fn(),
    onNavigate: vi.fn(),
    onSettings: vi.fn(),
    onSignOutFailed: vi.fn(),
  };
  render(
    <AccountRow
      beforeSignOut={async () => {}}
      canInvite={false}
      connectedApps={null}
      email="maya.chen@brightwell.example"
      name="Maya Chen"
      newOutcome={false}
      role="Support"
      {...handlers}
      {...props}
    />,
  );
  return { ...handlers, row: screen.getByRole("button", { name: "Account menu, Maya Chen Support" }) };
}

const items = () => [...screen.getByRole("menu").querySelectorAll("[role^=menuitem]")].map((item) => item.getAttribute("aria-label") ?? item.textContent?.trim());

// In order: the menu's code arrives once per file, in the second test.
it("a menu whose code can't be fetched says so, and closes", async () => {
  vi.spyOn(console, "error").mockImplementation(() => {});
  vi.spyOn(console, "warn").mockImplementation(() => {});
  const { row, onMenuFailed } = renderRow();
  // Fetched before anyone touches the row, so a first tap finds it here.
  await vi.waitFor(() => expect(code.settle).toHaveLength(1));
  fireEvent.click(row);
  expect(row).toHaveAttribute("aria-expanded", "true");
  await act(async () => code.settle[0](new Error("offline")));
  // The press asked too, and gets a try of its own.
  await vi.waitFor(() => expect(code.settle).toHaveLength(2));
  await act(async () => code.settle[1](new Error("offline")));
  await vi.waitFor(() => expect(onMenuFailed).toHaveBeenCalledOnce());
  expect(row).toHaveAttribute("aria-expanded", "false");
  vi.restoreAllMocks();
});

it("opened with a key before its code is here, it starts on Settings when it arrives, and Escape gives the row focus back", async () => {
  const { row } = renderRow();
  await vi.waitFor(() => expect(code.settle).toHaveLength(3));
  act(() => row.focus());
  fireEvent.click(row, { detail: 0 });
  expect(screen.queryByRole("menu")).toBeNull();
  await act(async () => {
    code.settle[2]();
    await loadAccountMenu();
  });
  expect(screen.getByRole("menu", { name: "Account menu, Maya Chen Support" })).toBeInTheDocument();
  expect(screen.getByRole("menuitem", { name: "Settings" })).toHaveFocus();
  fireEvent.keyDown(screen.getByRole("menu"), { key: "Escape" });
  await vi.waitFor(() => expect(row).toHaveFocus());
});

it("holds only what works for the person: no apps while that's off, invites only where they can be sent", () => {
  const { row } = renderRow();
  fireEvent.click(row, { detail: 1 });
  expect(items()).toEqual(["Settings", "Your requests", "Light", "Dark", "System", "Sign out"]);
  expect(screen.getByRole("menu")).toHaveAccessibleDescription("maya.chen@brightwell.example");
});

it("names the one connected app, counts more, and marks a new answer", () => {
  const { row } = renderRow({ canInvite: true, connectedApps: ["Claude"], newOutcome: true });
  fireEvent.click(row, { detail: 1 });
  expect(screen.getByRole("menuitem", { name: "Connected apps Claude" })).toBeInTheDocument();
  expect(screen.getByRole("menuitem", { name: "Your requests New outcome" })).toBeInTheDocument();
  expect(screen.getByRole("menuitem", { name: "Invite people" })).toBeInTheDocument();
});

it.each([
  [["Claude", "ChatGPT"], "Connected apps 2 apps"],
  [[], "Connected apps"],
])("with %j connected, the item reads %s", (connectedApps, name) => {
  const { row } = renderRow({ connectedApps });
  fireEvent.click(row, { detail: 1 });
  expect(screen.getByRole("menuitem", { name })).toBeInTheDocument();
});

it("picks a theme with a click or a key, says which is picked and stays open; the arrows move between them", () => {
  const { row } = renderRow();
  fireEvent.click(row, { detail: 1 });
  const theme = (name: string) => within(screen.getByRole("group", { name: "Theme" })).getByRole("menuitemradio", { name });
  expect(theme("System")).toHaveAttribute("aria-checked", "true");
  fireEvent.click(theme("Dark"));
  expect(readTheme()).toBe("dark");
  expect(document.documentElement).toHaveClass("dark");
  expect(theme("Dark")).toHaveAttribute("aria-checked", "true");
  expect(theme("System")).toHaveAttribute("aria-checked", "false");
  act(() => theme("Dark").focus());
  fireEvent.keyDown(theme("Dark"), { key: "ArrowLeft" });
  expect(theme("Light")).toHaveFocus();
  // Moving there picks nothing yet.
  expect(readTheme()).toBe("dark");
  fireEvent.keyDown(theme("Light"), { key: " " });
  expect(readTheme()).toBe("light");
  fireEvent.keyDown(theme("Light"), { key: "ArrowLeft" });
  expect(theme("System")).toHaveFocus();
  fireEvent.keyDown(theme("System"), { key: "Enter" });
  expect(readTheme()).toBe("system");
  expect(screen.getByRole("menu")).toBeInTheDocument();
});

it("a pick gives the row focus before anything opens, so a window gives it back there", () => {
  const { row, onSettings } = renderRow();
  onSettings.mockImplementation(() => expect(row).toHaveFocus());
  fireEvent.click(row, { detail: 0 });
  fireEvent.keyDown(screen.getByRole("menuitem", { name: "Settings" }), { key: "Enter" });
  expect(onSettings).toHaveBeenCalledOnce();
  expect(row).toHaveFocus();
});

it("its row closes it again", async () => {
  const { row } = renderRow();
  fireEvent.click(row, { detail: 1 });
  // Radix listens for a press outside only from the next tick.
  await act(() => new Promise((resolve) => setTimeout(resolve, 0)));
  fireEvent.pointerDown(row, { button: 0 });
  expect(screen.getByRole("menu")).toBeInTheDocument();
  fireEvent.click(row, { detail: 1 });
  expect(screen.queryByRole("menu")).toBeNull();
});

it("closing leaves the focus with what a click elsewhere chose", async () => {
  const { row } = renderRow();
  const field = document.body.appendChild(document.createElement("input"));
  fireEvent.click(row, { detail: 1 });
  act(() => field.focus());
  await vi.waitFor(() => expect(screen.queryByRole("menu")).toBeNull());
  // Radix gives the focus back in a timer after its menu is gone.
  await act(() => new Promise((resolve) => setTimeout(resolve, 10)));
  expect(field).toHaveFocus();
  field.remove();
});
