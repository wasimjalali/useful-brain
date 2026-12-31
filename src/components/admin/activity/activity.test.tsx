import { fireEvent, render, screen, within } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

import type { ActivityFilterView, ActivityRowView } from "@/lib/contracts/admin-insights-view";

import { ActivityEmpty } from "./activity-empty";
import { ActivityError } from "./activity-error";
import { ActivityFilters } from "./activity-filters";
import { ActivitySummary } from "./activity-summary";
import { ActivityTable } from "./activity-table";
import { groupByDay } from "./by-day";
import { formatTime } from "./local-time";

const row = (
  id: string,
  outcome: ActivityRowView["outcome"],
  sources: number | null = 1,
  feedback: ActivityRowView["feedback"] = null,
): ActivityRowView => ({
  id,
  createdAt: Date.UTC(2026, 9, 8, 9, 42),
  person: "Maya Chen",
  question: `Question ${id}`,
  outcome,
  sources,
  latency: "3.4 s",
  feedback, feedbackReason: null,
});

describe("ActivityFilters reasons", () => {
  it("offers the reasons with their counts only under thumbs down, and a way back to any reason", () => {
    const onFeedbackChange = vi.fn();
    const feedbackFilters = [
      { value: "any" as const, label: "Any feedback" },
      { value: "down" as const, label: "Thumbs down", count: 3 },
      { value: "outdated" as const, label: "Outdated", count: 2 },
    ];
    const show = (feedback: "any" | "outdated") => (
      <ActivityFilters feedback={feedback} feedbackFilters={feedbackFilters} filters={[]} onChange={vi.fn()} onFeedbackChange={onFeedbackChange} value="all" />
    );
    const view = render(show("any"));
    expect(screen.queryByRole("radiogroup", { name: "Filter by reason" })).toBeNull();
    view.rerender(show("outdated"));
    expect(screen.getByRole("radio", { name: /Thumbs down/ })).toBeChecked();
    expect(screen.getByRole("radio", { name: /Outdated/ })).toBeChecked();
    fireEvent.click(screen.getByRole("radio", { name: "Any reason" }));
    expect(onFeedbackChange).toHaveBeenLastCalledWith("down");
  });
});

describe("ActivityFilters", () => {
  const filters = [
    { value: "all" as const, label: "All", count: 214 },
    { value: "answered" as const, label: "Answered", count: 200 },
    { value: "no_evidence" as const, label: "No evidence", count: 12 },
    { value: "invalid_citation" as const, label: "Invalid citation", count: 0 },
    { value: "denied" as const, label: "Denied", count: 1 },
    { value: "error" as const, label: "Error", count: 1 },
  ];
  const feedbackFilters = [
    { value: "any" as const, label: "Any feedback" },
    { value: "up" as const, label: "Thumbs up", count: 4 },
    { value: "down" as const, label: "Thumbs down", count: 2 },
  ];
  it("shows counts, marks the active chip and reports changes on both filters", () => {
    const onChange = vi.fn();
    const onFeedbackChange = vi.fn();
    render(
      <ActivityFilters
        feedback="any"
        feedbackFilters={feedbackFilters}
        filters={filters}
        onChange={onChange}
        onFeedbackChange={onFeedbackChange}
        value="all"
      />,
    );
    const outcome = screen.getByRole("radiogroup", { name: "Filter by outcome" });
    expect(within(outcome).getByRole("radio", { name: /All/ })).toHaveAttribute("aria-checked", "true");
    expect(screen.getByText("214")).toBeInTheDocument();
    fireEvent.click(within(outcome).getByRole("radio", { name: /Error/ }));
    expect(onChange).toHaveBeenCalledWith("error");
    const feedback = screen.getByRole("radiogroup", { name: "Filter by feedback" });
    expect(within(feedback).getByRole("radio", { name: "Any feedback" })).toHaveAttribute("aria-checked", "true");
    fireEvent.click(within(feedback).getByRole("radio", { name: /Thumbs down/ }));
    expect(onFeedbackChange).toHaveBeenCalledWith("down");
  });

  it("keeps the rare outcomes under More outcomes, with their counts", () => {
    const onChange = vi.fn();
    const props = { feedback: "any" as const, feedbackFilters, filters, onChange, onFeedbackChange: vi.fn() };
    const { rerender } = render(<ActivityFilters {...props} value="all" />);
    const outcome = screen.getByRole("radiogroup", { name: "Filter by outcome" });
    expect(within(outcome).getAllByRole("radio").map((radio) => radio.textContent)).toEqual([
      "All214",
      "Answered200",
      "No evidence12",
      "Error1",
    ]);
    const more = screen.getByRole("button", { name: "More outcomes" });
    fireEvent.pointerDown(more, { button: 0, ctrlKey: false });
    const menu = screen.getByRole("menu", { name: "More outcomes" });
    expect(within(menu).getAllByRole("menuitemradio").map((item) => item.textContent)).toEqual([
      "Invalid citation0",
      "Denied1",
    ]);
    fireEvent.click(within(menu).getByRole("menuitemradio", { name: /Denied/ }));
    expect(onChange).toHaveBeenCalledWith("denied");

    // A rare outcome picked: the menu's button names it and is pressed; no chip is.
    rerender(<ActivityFilters {...props} value="denied" />);
    const picked = screen.getByRole("button", { name: "Outcome: Denied" });
    expect(picked).toHaveAttribute("data-picked", "true");
    expect(within(outcome).queryAllByRole("radio", { checked: true })).toHaveLength(0);
  });

  it("brings an outcome that went wrong out of More outcomes while it has questions", () => {
    const wrong = filters.map((filter) => (filter.value === "invalid_citation" ? { ...filter, count: 3 } : filter));
    render(
      <ActivityFilters
        feedback="any"
        feedbackFilters={feedbackFilters}
        filters={wrong}
        onChange={vi.fn()}
        onFeedbackChange={vi.fn()}
        value="all"
      />,
    );
    const outcome = screen.getByRole("radiogroup", { name: "Filter by outcome" });
    expect(within(outcome).getByRole("radio", { name: /Invalid citation/ })).toBeInTheDocument();
    // Denied has a question too, but being turned down isn't a fault.
    expect(within(outcome).queryByRole("radio", { name: /Denied/ })).toBeNull();
  });

  it("keeps a rare outcome when focus passes through the chips, and ignores picking it again", () => {
    const onChange = vi.fn();
    render(
      <ActivityFilters
        feedback="any"
        feedbackFilters={feedbackFilters}
        filters={filters}
        onChange={onChange}
        onFeedbackChange={vi.fn()}
        value="denied"
      />,
    );
    // Tab into the group lands on a chip while none is picked: that must not pick it.
    fireEvent.focus(within(screen.getByRole("radiogroup", { name: "Filter by outcome" })).getByRole("radio", { name: /^All/ }));
    fireEvent.pointerDown(screen.getByRole("button", { name: "Outcome: Denied" }), { button: 0, ctrlKey: false });
    fireEvent.click(screen.getByRole("menuitemradio", { name: /Denied/ }));
    expect(onChange).not.toHaveBeenCalled();
  });
});

describe("ActivityTable", () => {
  it("scrolls the rows sideways on narrow screens while Load more keeps the screen width", () => {
    render(<ActivityTable hasMore loadTrace={() => {}} onLoadMore={() => {}} rows={[row("a", "error", null)]} traces={{}} />);
    const table = screen.getByRole("table", { name: "Activity" });
    expect(table.closest('[data-slot="table-container"]')?.className).toContain("overflow-x-auto");
    expect(screen.getAllByRole("row")[0].className).toContain("min-w-160");
    expect(screen.getByRole("button", { name: "Load more" }).closest("[class*='min-w-']")).toBeNull();
  });

  it("renders column headers and an outcome label per row, with a placeholder for missing sources", () => {
    render(<ActivityTable loadTrace={() => {}} rows={[row("a", "error", null, "up"), row("b", "no_evidence", 0, "down")]} traces={{}} />);
    ["Time", "Person", "Question", "Outcome", "Feedback", "Sources", "Latency"].forEach((h) =>
      expect(screen.getByRole("columnheader", { name: h })).toBeInTheDocument(),
    );
    expect(screen.getByText("Error")).toBeInTheDocument();
    expect(screen.getByText("No evidence")).toBeInTheDocument();
    expect(screen.getByRole("img", { name: "Thumbs up" })).toBeInTheDocument();
    expect(screen.getByRole("img", { name: "Thumbs down" })).toBeInTheDocument();
    expect(screen.getByText("0")).toBeInTheDocument();
  });

  it("gives expired, invalid citation and skipped search their own outcome labels", () => {
    render(
      <ActivityTable
        loadTrace={() => {}}
        rows={[row("a", "expired"), row("b", "invalid_citation"), row("c", "must_retrieve")]}
        traces={{}}
      />,
    );
    for (const label of ["Expired", "Invalid citation", "Skipped search"]) {
      expect(screen.getByText(label)).toBeInTheDocument();
    }
    expect(screen.queryByText("Answered")).toBeNull();
  });

  it("shows each row's time under its day, in the viewer's time zone", () => {
    render(<ActivityTable loadTrace={() => {}} rows={[row("a", "answered")]} traces={{}} />);
    const time = screen.getByRole("table", { name: "Activity" }).querySelector("time")!;
    expect(time).toHaveAttribute("dateTime", "2026-10-08T09:42:00.000Z");
    expect(time.textContent).toBe(formatTime(Date.UTC(2026, 9, 8, 9, 42)));
    expect(screen.getByRole("rowheader").textContent).toMatch(/^\w{3} \d{1,2} Oct$/);
  });

  it("requests the trace on open, shows loading, then the trace grid, and closes", () => {
    const loadTrace = vi.fn();
    const rows = [row("a", "approved")];
    const { rerender } = render(<ActivityTable loadTrace={loadTrace} rows={rows} traces={{}} />);
    const btn = screen.getByRole("button", { name: /Question a/ });
    expect(btn).toHaveAttribute("aria-expanded", "false");
    fireEvent.click(btn);
    expect(loadTrace).toHaveBeenCalledWith("a");
    expect(screen.getByText("Loading trace")).toBeInTheDocument();
    rerender(
      <ActivityTable
        loadTrace={loadTrace}
        rows={rows}
        traces={{ a: [{ step: "rewrite", detail: "queryTokens: 6", duration: "38 ms" }] }}
      />,
    );
    expect(screen.getByText("Rewrite question")).toBeInTheDocument();
    expect(screen.getByText("6 words in the search")).toBeInTheDocument();
    expect(screen.getByText("0.0 s")).toBeInTheDocument();
    fireEvent.click(btn);
    expect(screen.queryByText("Rewrite question")).toBeNull();
  });

  it("keeps every cell in a row with the toggle button inside the first cell", () => {
    render(<ActivityTable loadTrace={() => {}} rows={[row("a", "answered")]} traces={{}} />);
    const button = screen.getByRole("button", { name: /Question a/ });
    expect(within(button.closest("tr")!).getAllByRole("cell")).toHaveLength(8);
    expect(button.closest("tr")?.firstElementChild?.contains(button)).toBe(true);
  });

  it("holds only row groups and rows, with an open trace and Load more", () => {
    render(<ActivityTable hasMore loadTrace={() => {}} onLoadMore={() => {}} rows={[row("a", "answered"), row("b", "error")]} traces={{ a: [] }} />);
    fireEvent.click(screen.getByRole("button", { name: /Question a/ }));
    const table = screen.getByRole("table", { name: "Activity" });
    const groups = Array.from(table.children);
    // The header, the day, then one body per question.
    expect(groups.map((group) => group.tagName)).toEqual(["THEAD", "TBODY", "TBODY", "TBODY"]);
    for (const group of groups) {
      for (const child of Array.from(group.children)) expect(child.tagName).toBe("TR");
    }
    expect(within(groups[2] as HTMLElement).getByRole("group", { name: "Trace for Question a" })).toBeInTheDocument();
  });

  it("opens one row at a time and shows an explicit empty trace", () => {
    render(<ActivityTable loadTrace={() => {}} rows={[row("a", "answered"), row("b", "answered")]} traces={{ a: [], b: [] }} />);
    fireEvent.click(screen.getByRole("button", { name: /Question a/ }));
    fireEvent.click(screen.getByRole("button", { name: /Question b/ }));
    expect(screen.getAllByText("No trace recorded")).toHaveLength(1);
  });

  it("offers Load more only with more pages and disables it while loading", () => {
    const onLoadMore = vi.fn();
    const { rerender } = render(<ActivityTable loadTrace={() => {}} rows={[]} traces={{}} />);
    expect(screen.queryByRole("button", { name: "Load more" })).toBeNull();
    rerender(<ActivityTable hasMore onLoadMore={onLoadMore} loadTrace={() => {}} rows={[]} traces={{}} />);
    fireEvent.click(screen.getByRole("button", { name: "Load more" }));
    expect(onLoadMore).toHaveBeenCalled();
    rerender(<ActivityTable hasMore loadingMore onLoadMore={onLoadMore} loadTrace={() => {}} rows={[]} traces={{}} />);
    expect(screen.getByRole("button", { name: "Load more" })).toBeDisabled();
  });
});

describe("groupByDay", () => {
  const at = (id: string, createdAt: number) => ({ ...row(id, "answered"), createdAt });
  const late = at("late", Date.UTC(2026, 11, 21, 0, 30));
  const early = at("early", Date.UTC(2026, 11, 20, 23, 30));

  it("starts a new day where the date changes and keeps the order", () => {
    const days = groupByDay([late, early, at("older", Date.UTC(2026, 11, 20, 8))], "UTC");
    expect(days.map(({ day, rows }) => [day, rows.map((r) => r.id)])).toEqual([
      ["Mon 21 Dec", ["late"]],
      ["Sun 20 Dec", ["early", "older"]],
    ]);
  });

  it("follows the time zone, not UTC", () => {
    expect(groupByDay([late, early], "America/Toronto").map(({ day }) => day)).toEqual(["Sun 20 Dec"]);
  });

  it("has no days without rows", () => {
    expect(groupByDay([])).toEqual([]);
  });
});

describe("ActivitySummary", () => {
  const counts = (over: Partial<Record<ActivityFilterView["value"], number>>): ActivityFilterView[] =>
    (["all", "answered", "no_evidence", "invalid_citation", "must_retrieve", "approved", "denied", "expired", "error"] as const).map(
      (value) => ({ value, label: value, count: over[value] ?? 0 }),
    );
  const segments = (container: HTMLElement) =>
    [...container.querySelectorAll<HTMLElement>("[data-outcome]")].map((segment) => [segment.dataset.outcome, segment.style.flexGrow]);

  it("says how many questions need a look: the failed, the badly cited and the skipped, not the refused or denied", () => {
    const { container } = render(
      <ActivitySummary
        toFix={0}
        feedback="any"
        filters={counts({ all: 20, answered: 10, no_evidence: 4, invalid_citation: 1, must_retrieve: 1, approved: 1, denied: 1, error: 2 })}
        value="all"
      />,
    );
    expect(screen.getByRole("heading", { level: 2 })).toHaveTextContent("4 of 20 questions need a look");
    // In proportion, with what went wrong at the end, and nothing for an outcome no question had.
    expect(segments(container)).toEqual([
      ["answered", "10"],
      ["approved", "1"],
      ["no_evidence", "4"],
      ["denied", "1"],
      ["invalid_citation", "1"],
      ["must_retrieve", "1"],
      ["error", "2"],
    ]);
  });

  it("says nothing needs a look, and out of how many", () => {
    render(<ActivitySummary toFix={0} feedback="any" filters={counts({ all: 1, no_evidence: 1 })} value="all" />);
    expect(screen.getByRole("heading", { level: 2 })).toHaveTextContent("Nothing needs a look");
    expect(screen.getByText("1 question in the last 7 days")).toBeInTheDocument();
  });

  it("counts the ratings when they're what is filtered, because the counts then leave the rest out", () => {
    const { rerender } = render(<ActivitySummary toFix={0} feedback="down" filters={counts({ all: 3, answered: 2, error: 1 })} value="all" />);
    expect(screen.getByRole("heading", { level: 2 })).toHaveTextContent("3 thumbs down");
    rerender(<ActivitySummary toFix={0} feedback="up" filters={counts({})} value="all" />);
    expect(screen.getByRole("heading", { level: 2 })).toHaveTextContent("No thumbs up");
  });
});

describe("empty and error states", () => {
  it("filtered empty offers Show all outcomes", () => {
    const onShowAll = vi.fn();
    render(<ActivityEmpty message="No denied actions in the last 7 days" onShowAll={onShowAll} />);
    expect(screen.getByText("No denied actions in the last 7 days")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Show all outcomes" }));
    expect(onShowAll).toHaveBeenCalled();
  });
  it("an empty week has no filter to undo, so it offers no button", () => {
    render(<ActivityEmpty message="No activity in the last 7 days" />);
    expect(screen.getByText("No activity in the last 7 days").closest('[data-slot="empty"]')).toBeInTheDocument();
    expect(screen.queryByRole("button")).toBeNull();
  });
  it("error is an alert with Retry", () => {
    const onRetry = vi.fn();
    render(<ActivityError onRetry={onRetry} />);
    expect(screen.getByRole("alert")).toHaveTextContent("Couldn't load activity.");
    fireEvent.click(screen.getByRole("button", { name: "Retry" }));
    expect(onRetry).toHaveBeenCalled();
  });
});

describe("ActivitySummary with something to fix", () => {
  const filters: ActivityFilterView[] = [{ value: "all", label: "All", count: 3 }];

  it("leads with what there is to fix, and never says nothing needs a look", () => {
    render(<ActivitySummary feedback="any" filters={filters} toFix={7} value="all" />);
    const link = screen.getByRole("link", { name: "7 things to fix" });
    expect(link).toHaveAttribute("href", "/admin/to-fix");
    // It reads as a link before anyone hovers it.
    expect(link.querySelector("svg")).toBeInTheDocument();
    expect(link).not.toHaveClass("underline");
    expect(screen.queryByText("Nothing needs a look")).not.toBeInTheDocument();
    expect(screen.getByText("3 questions in the last 7 days")).toBeInTheDocument();
  });

  it("doesn't say nothing needs a look when To fix couldn't load", () => {
    render(<ActivitySummary feedback="any" filters={filters} toFix={null} value="all" />);
    expect(screen.queryByText("Nothing needs a look")).not.toBeInTheDocument();
    expect(screen.getByRole("heading", { name: "3 questions in the last 7 days" })).toBeInTheDocument();
  });
});
