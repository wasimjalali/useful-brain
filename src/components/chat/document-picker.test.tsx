import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { createRef } from "react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

import { clearViewport, setViewport } from "@/components/shell/test-support";
import { forgetTitles, readDocuments } from "@/lib/dictation/title-list";

const fullLoad = vi.hoisted(() => vi.fn());
vi.mock("@/lib/full-load", () => ({ fullLoad }));

import { DocumentPicker } from "./document-picker";

const fetchList = vi.fn<() => Promise<Response>>();
const answer = (titles: string[]) => Response.json({ documents: titles.map((title) => ({ id: `id ${title}`, title })) });

function open() {
  const anchor = createRef<HTMLButtonElement>();
  const field = createRef<HTMLTextAreaElement>();
  const onPick = vi.fn();
  const onClose = vi.fn();
  const parts = (shown: boolean) => (
    <>
      <button ref={anchor}>plus</button>
      <textarea ref={field} />
      {shown ? <DocumentPicker anchor={anchor} field={field} onClose={onClose} onPick={onPick} /> : null}
    </>
  );
  const { rerender } = render(parts(true));
  onClose.mockImplementation(() => rerender(parts(false)));
  return { anchor, field, onPick, onClose };
}
const rows = () => screen.getAllByRole("option").map((row) => row.textContent);
const search = () => screen.getByRole("combobox");

beforeEach(() => {
  forgetTitles();
  fetchList.mockReset();
  vi.stubGlobal("fetch", fetchList);
});
afterEach(() => {
  clearViewport();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

it("lists titles A to Z once they're here, names the active one, and arrows and Enter pick", async () => {
  let arrive!: (response: Response) => void;
  fetchList.mockReturnValue(new Promise((resolve) => (arrive = resolve)));
  const { field, onPick } = open();
  expect(screen.getByRole("dialog", { name: "Ask about a document" })).toBeInTheDocument();
  expect(search()).toHaveAttribute("placeholder", "Search for a document to ask about");
  expect(screen.getByRole("status")).toHaveTextContent("Loading your documents");
  await act(async () => arrive(answer(["Travel Policy", "Expense Policy", "Leave Policy"])));
  expect(rows()).toEqual(["Expense Policy", "Leave Policy", "Travel Policy"]);
  expect(search()).toHaveAttribute("aria-activedescendant", screen.getByRole("option", { name: "Expense Policy" }).id);
  fireEvent.keyDown(search(), { key: "ArrowDown" });
  fireEvent.keyDown(search(), { key: "Enter" });
  expect(onPick).toHaveBeenCalledExactlyOnceWith({ id: "id Leave Policy", title: "Leave Policy" });
  await waitFor(() => expect(field.current).toHaveFocus());
});

it("Escape closes it with nothing picked, and focus goes back to the button", async () => {
  fetchList.mockResolvedValue(answer(["Travel Policy"]));
  const { anchor, onPick, onClose } = open();
  await screen.findByRole("option");
  fireEvent.keyDown(search(), { key: "Escape" });
  expect(onClose).toHaveBeenCalledOnce();
  await waitFor(() => expect(anchor.current).toHaveFocus());
  expect(onPick).not.toHaveBeenCalled();
});

it("a failed read offers Retry, whose Enter is its own, and focus goes back to the search", async () => {
  vi.spyOn(console, "error").mockImplementation(() => {});
  fetchList.mockResolvedValueOnce(new Response(null, { status: 503 }));
  open();
  const retry = await screen.findByRole("button", { name: "Retry" });
  expect(screen.getByRole("alert")).toHaveTextContent("Your documents couldn't be loaded.");
  // cmdk would cancel it to pick a row.
  expect(fireEvent.keyDown(retry, { key: "Enter" })).toBe(true);
  fetchList.mockResolvedValueOnce(answer(["Travel Policy"]));
  fireEvent.click(retry);
  expect(search()).toHaveFocus();
  expect(await screen.findByRole("option", { name: "Travel Policy" })).toBeInTheDocument();
});

it("a session that ended offers Sign in", async () => {
  vi.spyOn(console, "error").mockImplementation(() => {});
  fetchList.mockResolvedValueOnce(new Response(null, { status: 401 }));
  open();
  fireEvent.click(await screen.findByRole("button", { name: "Sign in" }));
  expect(fullLoad).toHaveBeenCalledOnce();
});

it("says so when there's nothing to read, and when no title matches", async () => {
  fetchList.mockResolvedValueOnce(answer([]));
  open();
  expect(await screen.findByText("There are no documents you can read yet.")).toBeInTheDocument();
});

it("searches every title but draws fifty, and starts at the first match again", async () => {
  fetchList.mockResolvedValue(answer(Array.from({ length: 60 }, (_, i) => `Policy ${i + 1}`)));
  open();
  await screen.findByRole("option", { name: "Policy 1" });
  expect(rows()).toHaveLength(50);
  const cut = "Showing 50 of 60. Type to find the rest.";
  expect(screen.getByRole("status")).toHaveTextContent(cut);
  expect(screen.getByText(cut, { ignore: "[role=status]" })).toBeVisible();
  fireEvent.keyDown(search(), { key: "ArrowDown" });
  fireEvent.change(search(), { target: { value: "policy 6" } });
  expect(rows()).toEqual(["Policy 6", "Policy 60"]);
  expect(screen.getByRole("status")).toHaveTextContent("2 documents");
  expect(screen.getByRole("option", { name: "Policy 6" })).toHaveAttribute("aria-selected", "true");
  fireEvent.change(search(), { target: { value: "zebra" } });
  expect(screen.getByRole("status")).toHaveTextContent("No title matches “zebra”.");
});

it("an older list shows at once and is read again behind it", async () => {
  fetchList.mockResolvedValueOnce(answer(["Travel Policy"]));
  await readDocuments();
  const later = Date.now() + 61_000;
  vi.spyOn(Date, "now").mockReturnValue(later);
  fetchList.mockResolvedValueOnce(answer(["Travel Policy", "Expense Policy"]));
  open();
  expect(rows()).toEqual(["Travel Policy"]);
  await waitFor(() => expect(rows()).toEqual(["Expense Policy", "Travel Policy"]));
});

it("on a wide touch screen too, the keyboard waits for a tap on the search", async () => {
  vi.stubGlobal("matchMedia", (query: string) => ({ matches: query === "(pointer: coarse)", addEventListener() {}, removeEventListener() {} }));
  fetchList.mockResolvedValue(answer(["Travel Policy"]));
  open();
  await waitFor(() => expect(screen.getByRole("dialog", { name: "Ask about a document" })).toHaveFocus());
});

it("on a phone it's a sheet with its name and Close, and the keyboard waits for a tap on the search", async () => {
  setViewport(390);
  fetchList.mockResolvedValue(answer(["Travel Policy"]));
  const { onClose } = open();
  const sheet = screen.getByRole("dialog", { name: "Ask about a document" });
  await waitFor(() => expect(sheet).toHaveFocus());
  fireEvent.click(screen.getByRole("button", { name: "Close" }));
  expect(onClose).toHaveBeenCalledOnce();
});
