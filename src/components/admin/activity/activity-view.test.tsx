import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

import type { ActivityPage } from "@/app/admin-insights-actions";

const loadActivity = vi.fn();
const loadTrace = vi.fn();
vi.mock("@/app/admin-insights-actions", () => ({
  loadActivityAction: (...a: unknown[]) => loadActivity(...a),
  loadActivityTraceAction: (...a: unknown[]) => loadTrace(...a),
}));

import { ActivityView } from "./activity-view";

const filters = [
  { value: "all" as const, label: "All", count: 3 },
  { value: "denied" as const, label: "Denied", count: 0 },
  { value: "error" as const, label: "Error", count: 1 },
];
const feedbackFilters = [
  { value: "any" as const, label: "Any feedback" },
  { value: "up" as const, label: "Thumbs up", count: 1 },
  { value: "down" as const, label: "Thumbs down", count: 0 },
];
const row = (id: string) => ({
  id, createdAt: 0, person: "Maya", question: `Question ${id}`, outcome: "answered" as const, sources: 1, latency: "3.4 s", feedback: null,
});
const page = (over: Partial<ActivityPage> = {}): ActivityPage => ({ rows: [row("a")], filters, feedbackFilters, nextCursor: "c1", ...over });

beforeEach(() => {
  loadActivity.mockReset();
  loadTrace.mockReset();
  window.history.replaceState(null, "", "/admin/activity");
});

describe("ActivityView", () => {
  it("shows the error alert when the first load failed and retries", async () => {
    loadActivity.mockResolvedValue({ ok: true, data: page() });
    render(<ActivityView initial={null} />);
    expect(screen.getByRole("alert")).toHaveTextContent("Couldn't load activity");
    fireEvent.click(screen.getByRole("button", { name: "Retry" }));
    await waitFor(() => expect(screen.getByText("Question a")).toBeInTheDocument());
    expect(loadActivity).toHaveBeenCalledWith({ outcome: "all", feedback: "any", cursor: null });
  });

  it("appends the next page using the cursor", async () => {
    loadActivity.mockResolvedValue({ ok: true, data: page({ rows: [row("b")], nextCursor: null }) });
    render(<ActivityView initial={page()} />);
    fireEvent.click(screen.getByRole("button", { name: "Load more" }));
    await waitFor(() => expect(screen.getByText("Question b")).toBeInTheDocument());
    expect(screen.getByText("Question a")).toBeInTheDocument();
    expect(loadActivity).toHaveBeenCalledWith({ outcome: "all", feedback: "any", cursor: "c1" });
    expect(screen.queryByRole("button", { name: "Load more" })).toBeNull();
  });

  it("loads a trace only when a row opens, once", async () => {
    loadTrace.mockResolvedValue({ ok: true, data: [{ step: "retrieve", detail: "chunks: 6", duration: "420 ms" }] });
    render(<ActivityView initial={page()} />);
    expect(loadTrace).not.toHaveBeenCalled();
    const toggle = screen.getByRole("button", { name: /Question a/ });
    fireEvent.click(toggle);
    await waitFor(() => expect(screen.getByText("0.4 s")).toBeInTheDocument());
    fireEvent.click(toggle);
    fireEvent.click(toggle);
    expect(loadTrace).toHaveBeenCalledTimes(1);
    expect(loadTrace).toHaveBeenCalledWith("a");
  });

  it("shows a visible failure line when the trace cannot load", async () => {
    loadTrace.mockResolvedValue({ ok: false, error: { code: "INTERNAL_ERROR", message: "x", retryable: true } });
    render(<ActivityView initial={page()} />);
    fireEvent.click(screen.getByRole("button", { name: /Question a/ }));
    await waitFor(() => expect(screen.getByText("Could not load this trace")).toBeInTheDocument());
  });

  it("shows the filtered empty state and returns to all outcomes", async () => {
    loadActivity.mockResolvedValueOnce({ ok: true, data: page({ rows: [], nextCursor: null }) });
    render(<ActivityView initial={page()} />);
    fireEvent.pointerDown(screen.getByRole("button", { name: "More outcomes" }), { button: 0, ctrlKey: false });
    fireEvent.click(screen.getByRole("menuitemradio", { name: /Denied/ }));
    await waitFor(() => expect(screen.getByText("No denied actions in the last 7 days")).toBeInTheDocument());
    expect(loadActivity).toHaveBeenCalledWith({ outcome: "denied", feedback: "any", cursor: null });
    loadActivity.mockResolvedValueOnce({ ok: true, data: page() });
    fireEvent.click(screen.getByRole("button", { name: "Show all outcomes" }));
    await waitFor(() => expect(screen.getByText("Question a")).toBeInTheDocument());
    expect(loadActivity).toHaveBeenLastCalledWith({ outcome: "all", feedback: "any", cursor: null });
  });

  it("filters by feedback, keeps the outcome and Show all clears both", async () => {
    loadActivity.mockResolvedValueOnce({ ok: true, data: page({ rows: [], nextCursor: null }) });
    render(<ActivityView initial={page()} />);
    fireEvent.click(screen.getByRole("radio", { name: /Thumbs down/ }));
    await waitFor(() => expect(screen.getByText("No thumbs down in the last 7 days")).toBeInTheDocument());
    expect(loadActivity).toHaveBeenCalledWith({ outcome: "all", feedback: "down", cursor: null });
    loadActivity.mockResolvedValueOnce({ ok: true, data: page() });
    fireEvent.click(screen.getByRole("button", { name: "Show all outcomes" }));
    await waitFor(() => expect(screen.getByText("Question a")).toBeInTheDocument());
    expect(loadActivity).toHaveBeenLastCalledWith({ outcome: "all", feedback: "any", cursor: null });
  });

  it("shows a pick at once, keeps the rows until the new ones arrive and puts the outcome in the URL", async () => {
    let answer!: (value: unknown) => void;
    loadActivity.mockReturnValueOnce(new Promise((resolve) => (answer = resolve)));
    render(<ActivityView initial={page()} />);
    fireEvent.click(screen.getByRole("radio", { name: /Error/ }));
    expect(screen.getByRole("radio", { name: /Error/ })).toBeChecked();
    expect(screen.getByText("Question a").closest("[aria-busy]")).toHaveAttribute("aria-busy", "true");
    expect(window.location.search).toBe("");
    answer({ ok: true, data: page({ rows: [row("b")] }) });
    await waitFor(() => expect(screen.getByText("Question b")).toBeInTheDocument());
    expect(screen.queryByText("Question a")).toBeNull();
    expect(window.location.search).toBe("?outcome=error");
  });

  it("keeps the rows and the last filter when a filter fails, and Retry loads the one that failed", async () => {
    loadActivity.mockResolvedValueOnce({ ok: false, error: { code: "INTERNAL_ERROR", message: "x", retryable: true } });
    render(<ActivityView initial={page()} />);
    fireEvent.click(screen.getByRole("radio", { name: /Error/ }));
    await waitFor(() => expect(screen.getByRole("alert")).toHaveTextContent("Couldn't load activity"));
    expect(screen.getByText("Question a")).toBeInTheDocument();
    expect(screen.getByRole("radio", { name: /All/ })).toBeChecked();
    loadActivity.mockResolvedValueOnce({ ok: true, data: page({ rows: [row("b")] }) });
    fireEvent.click(screen.getByRole("button", { name: "Retry" }));
    await waitFor(() => expect(screen.getByText("Question b")).toBeInTheDocument());
    expect(loadActivity).toHaveBeenLastCalledWith({ outcome: "error", feedback: "any", cursor: null });
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("drops rows that arrive after a newer pick", async () => {
    let slow!: (value: unknown) => void;
    loadActivity.mockReturnValueOnce(new Promise((resolve) => (slow = resolve)));
    loadActivity.mockResolvedValueOnce({ ok: true, data: page({ rows: [row("newer")] }) });
    render(<ActivityView initial={page()} />);
    fireEvent.click(screen.getByRole("radio", { name: /Error/ }));
    fireEvent.click(screen.getByRole("radio", { name: /Thumbs up/ }));
    await act(async () => slow({ ok: true, data: page({ rows: [row("older")] }) }));
    await waitFor(() => expect(screen.getByText("Question newer")).toBeInTheDocument());
    expect(screen.queryByText("Question older")).toBeNull();
    expect(loadActivity).toHaveBeenLastCalledWith({ outcome: "error", feedback: "up", cursor: null });
  });

  it("opens on the outcome from the URL, and loads more of it", async () => {
    loadActivity.mockResolvedValue({ ok: true, data: page({ rows: [row("b")], nextCursor: null }) });
    render(<ActivityView initial={page()} initialOutcome="error" />);
    expect(screen.getByRole("radio", { name: /Error/ })).toBeChecked();
    fireEvent.click(screen.getByRole("button", { name: "Load more" }));
    await waitFor(() => expect(screen.getByText("Question b")).toBeInTheDocument());
    expect(loadActivity).toHaveBeenCalledWith({ outcome: "error", feedback: "any", cursor: "c1" });
  });

  it("retries a failed trace instead of caching the failure", async () => {
    loadTrace.mockResolvedValueOnce({ ok: false, error: { code: "INTERNAL_ERROR", message: "x", retryable: true } });
    loadTrace.mockResolvedValueOnce({ ok: true, data: [{ step: "retrieve", detail: "chunks: 6", duration: "420 ms" }] });
    render(<ActivityView initial={page()} />);
    fireEvent.click(screen.getByRole("button", { name: /Question a/ }));
    await waitFor(() => expect(screen.getByText("Could not load this trace")).toBeInTheDocument());
    fireEvent.click(screen.getByRole("button", { name: "Retry trace" }));
    await waitFor(() => expect(screen.getByText("0.4 s")).toBeInTheDocument());
    expect(loadTrace).toHaveBeenCalledTimes(2);
  });

  it("keeps loaded rows when Load more fails", async () => {
    loadActivity.mockResolvedValue({ ok: false, error: { code: "INTERNAL_ERROR", message: "x", retryable: true } });
    render(<ActivityView initial={page()} />);
    fireEvent.click(screen.getByRole("button", { name: "Load more" }));
    await waitFor(() => expect(screen.getByRole("alert")).toHaveTextContent("Couldn't load more activity"));
    expect(screen.getByText("Question a")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Load more" })).toBeInTheDocument();
  });

  it("says so when the last 7 days have no activity at all", () => {
    render(<ActivityView initial={page({ rows: [], nextCursor: null })} />);
    expect(screen.getByText("No activity in the last 7 days")).toBeInTheDocument();
  });
});
