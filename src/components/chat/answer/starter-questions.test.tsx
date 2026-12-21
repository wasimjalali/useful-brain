import { act, fireEvent, render, screen, within } from "@testing-library/react";
import { renderToString } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { SuggestionView } from "@/lib/contracts/chat-view";

import { StarterQuestions, TURN_MS } from "./starter-questions";

const DEPARTMENTS = ["HR", "Finance", "Legal", "Sales", "Support", "Engineering"];
const pool = (size: number, name = "Question"): SuggestionView[] =>
  Array.from({ length: size }, (_, i) => ({ question: `${name} ${i}?`, department: DEPARTMENTS[i % DEPARTMENTS.length] }));

const shown = () => within(screen.getByRole("list")).getAllByRole("button").map((row) => row.textContent);
/** What a screen reader hears: the accessible names, without the words on their way out. */
const named = () =>
  within(screen.getByRole("list"))
    .getAllByRole("listitem")
    .map((item) => item.querySelector(".ub-starter-in")!.textContent!);
const shuffle = () => screen.getByRole("button", { name: "Shuffle" });

function show(questions: SuggestionView[], idle = true) {
  const onPick = vi.fn();
  const view = render(<StarterQuestions idle={idle} onPick={onPick} pool={questions} />);
  return { onPick, setIdle: (next: boolean) => view.rerender(<StarterQuestions idle={next} onPick={onPick} pool={questions} />) , ...view };
}

const wait = (ms: number) => act(async () => void (await vi.advanceTimersByTimeAsync(ms)));

beforeEach(() => vi.useFakeTimers());
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("starter questions", () => {
  it("shows four, and picking one hands over its words", () => {
    const { onPick } = show(pool(10, "Pick"));
    const [first] = named();
    expect(shown()).toHaveLength(4);
    fireEvent.click(screen.getByRole("button", { name: new RegExp(`^${first.replace("?", "\\?")}`) }));
    expect(onPick).toHaveBeenCalledWith(first);
  });

  it("each new chat opens on questions the last ones didn't show", () => {
    const questions = pool(12, "Chat");
    const seen: string[] = [];
    for (let chat = 0; chat < 3; chat += 1) {
      const { unmount } = show(questions);
      seen.push(...named());
      unmount();
    }
    expect(new Set(seen).size).toBe(12);
  });

  it("Shuffle swaps in four others, keeps focus and says them politely", () => {
    show(pool(8, "Shuffle"));
    const before = named();
    shuffle().focus();
    fireEvent.click(shuffle());
    const after = named();
    expect(after).toHaveLength(4);
    expect(after.filter((question) => before.includes(question))).toEqual([]);
    expect(shuffle()).toHaveFocus();
    const said = screen.getByText(/^New questions: /);
    expect(said).toHaveAttribute("aria-live", "polite");
    for (const question of after) expect(said).toHaveTextContent(question);
  });

  it("offers no Shuffle when the set is all there is, and nothing at all without questions", () => {
    const { unmount } = show(pool(4, "Few"));
    expect(screen.queryByRole("button", { name: "Shuffle" })).toBeNull();
    unmount();
    show([]);
    expect(screen.queryByRole("list")).toBeNull();
  });

  it("the server renders no question, so hydration can't disagree with it", () => {
    const html = renderToString(<StarterQuestions idle onPick={() => {}} pool={pool(8, "Server")} />);
    expect(html).not.toContain("Server 0?");
    expect(html).toContain("h-44");
  });
});

describe("starter questions turning over by themselves", () => {
  it("changes one row at a time and stops when every question has been shown", async () => {
    show(pool(7, "Turn"));
    const all = new Set(named());
    for (let turn = 0; turn < 3; turn += 1) {
      const before = named();
      await wait(TURN_MS);
      const after = named();
      expect(after.filter((question, i) => question !== before[i])).toHaveLength(1);
      after.forEach((question) => all.add(question));
    }
    expect(all.size).toBe(7);
    const last = named();
    await wait(TURN_MS * 5);
    expect(named()).toEqual(last);
  });

  it.each([
    ["the pointer is on them", () => fireEvent.pointerEnter(screen.getByRole("list").parentElement!)],
    ["one has focus", () => act(() => within(screen.getByRole("list")).getAllByRole("button")[1].focus())],
    ["the tab is hidden", () => void vi.spyOn(document, "hidden", "get").mockReturnValue(true)],
    ["Shuffle was used", () => fireEvent.click(shuffle())],
    ["motion is reduced", () => vi.stubGlobal("matchMedia", () => ({ matches: true }))],
  ])("holds still while %s", async (_name, hold) => {
    show(pool(12, "Hold"));
    hold();
    const before = named();
    await wait(TURN_MS * 3);
    expect(named()).toEqual(before);
  });

  it("holds still while a question is typed and goes on once the field is empty", async () => {
    const { setIdle } = show(pool(12, "Type"), false);
    const before = named();
    await wait(TURN_MS * 3);
    expect(named()).toEqual(before);
    setIdle(true);
    await wait(TURN_MS);
    expect(named()).not.toEqual(before);
  });
});
