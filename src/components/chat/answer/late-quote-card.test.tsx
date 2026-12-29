import { act, createEvent, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

// The card's code, as the browser fetches it: `fails` makes the next fetches fail.
const chunk = vi.hoisted(() => ({ fails: 0 }));

vi.mock("./quote-card", () => ({
  get QuoteCard() {
    if (chunk.fails > 0) {
      chunk.fails -= 1;
      throw new Error("Loading chunk quote-card failed.");
    }
    return function QuoteCard({ label, passage }: { label: string; passage: { text: string } }) {
      return (
        <div aria-label={label} role="dialog">
          {passage.text}
        </div>
      );
    };
  },
}));

const passage = {
  document: "Employee Handbook",
  section: "Leave",
  text: "You get sixteen weeks of paid leave.",
  effective: null,
  reviewOverdue: false,
  citing: [],
};

async function citedNumber(onOpen = () => {}) {
  vi.resetModules();
  const { CitedNumber } = await import("./cited-number");
  const { CitationLinkProvider } = await import("../evidence/citation-link");
  render(
    <CitationLinkProvider onOpen={onOpen} preview={() => passage}>
      <CitedNumber display={1} n={1} />
    </CitationLinkProvider>,
  );
  return screen.getByRole("button", { name: "Citation 1" });
}

beforeEach(() => {
  chunk.fails = 0;
});
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

it("shows a card asked for before its code was here, on the same number", async () => {
  const number = await citedNumber();
  fireEvent.mouseEnter(number);
  expect(await screen.findByRole("dialog", { name: "Citation 1" })).toHaveTextContent("sixteen weeks");
  expect(screen.getByRole("button", { name: "Citation 1", hidden: true })).toBe(number);
});

it("tries again on the next hover after a failed fetch, and a click still opens the reader", async () => {
  const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
  const onOpen = vi.fn();
  chunk.fails = 1;
  const number = await citedNumber(onOpen);
  fireEvent.mouseEnter(number);
  await vi.waitFor(() => expect(warn).toHaveBeenCalledOnce());
  fireEvent.click(number);
  expect(onOpen).toHaveBeenCalledOnce();
  fireEvent.mouseEnter(number);
  expect(await screen.findByRole("dialog", { name: "Citation 1" })).toBeInTheDocument();
});

it("Escape cancels a card still waiting for its code, and otherwise leaves the key to what's behind", async () => {
  vi.spyOn(console, "warn").mockImplementation(() => {});
  const number = await citedNumber();
  const { loadQuoteCard } = await import("./late-quote-card");
  const escape = () => {
    const event = createEvent.keyDown(number, { key: "Escape" });
    fireEvent(number, event);
    return event;
  };
  expect(escape().defaultPrevented).toBe(false);

  vi.useFakeTimers();
  chunk.fails = 1;
  act(() => number.focus());
  await act(() => vi.advanceTimersByTimeAsync(0));
  expect(escape().defaultPrevented).toBe(true);
  await act(() => loadQuoteCard());
  expect(screen.queryByRole("dialog")).toBeNull();
  expect(escape().defaultPrevented).toBe(false);
});
