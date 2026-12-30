import { act, fireEvent, render as renderAlone, screen, waitFor, within } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

import type { ActivityPage } from "@/app/admin-insights-actions";
import { shellStub } from "@/components/shell/test-support";

const loadActivity = vi.fn();
const loadTrace = vi.fn();
vi.mock("@/app/admin-insights-actions", () => ({
  loadActivityAction: (...a: unknown[]) => loadActivity(...a),
  loadActivityTraceAction: (...a: unknown[]) => loadTrace(...a),
}));

const { refresh, router } = vi.hoisted(() => {
  const refresh = vi.fn();
  return { refresh, router: { refresh } };
});
vi.mock("next/navigation", () => ({
  useRouter: () => router,
  useSearchParams: () => new URLSearchParams(window.location.search),
}));

import { ActivityView } from "./activity-view";

const wrapper = shellStub((href) => void href);
const render = (ui: React.ReactElement) => renderAlone(ui, { wrapper });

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
  id, createdAt: 0, person: "Maya", question: `Question ${id}`, outcome: "answered" as const, sources: 1, latency: "3.4 s", feedback: null, feedbackReason: null
});
const page = (over: Partial<ActivityPage> = {}): ActivityPage => ({ rows: [row("a")], filters, feedbackFilters, nextCursor: "c1", ...over });

beforeEach(() => {
  loadActivity.mockReset();
  loadTrace.mockReset();
  refresh.mockReset();
  window.history.replaceState(null, "", "/admin/activity");
});

describe("ActivityView", () => {
  it.each([
    ["with questions", page()],
    ["with a failed one", page({ filters: [{ value: "all", label: "All", count: 3 }, { value: "error", label: "Error", count: 1 }] })],
    ["with no activity", page({ rows: [], filters: [{ value: "all", label: "All", count: 0 }] })],
    ["when the list couldn't load", null],
  ])("says To fix couldn't load and offers Retry %s", (_, initial) => {
    render(<ActivityView initial={initial} toFix={null} />);
    const alert = screen.getByText("Couldn't load what there is to fix.").closest('[role="alert"]') as HTMLElement;
    fireEvent.click(within(alert).getByRole("button", { name: "Retry" }));
    expect(refresh).toHaveBeenCalled();
    expect(screen.queryByText("Nothing needs a look")).not.toBeInTheDocument();
  });

  it("shows the error alert when the first load failed and retries", async () => {
    loadActivity.mockResolvedValue({ ok: true, data: page() });
    render(<ActivityView toFix={0} initial={null} />);
    expect(screen.getByRole("alert")).toHaveTextContent("Couldn't load activity");
    fireEvent.click(screen.getByRole("button", { name: "Retry" }));
    await waitFor(() => expect(screen.getByText("Question a")).toBeInTheDocument());
    expect(loadActivity).toHaveBeenCalledWith({ outcome: "all", feedback: "any", cursor: null, range: "7d" });
  });

  it("appends the next page using the cursor", async () => {
    loadActivity.mockResolvedValue({ ok: true, data: page({ rows: [row("b")], nextCursor: null }) });
    render(<ActivityView toFix={0} initial={page()} />);
    fireEvent.click(screen.getByRole("button", { name: "Load more" }));
    await waitFor(() => expect(screen.getByText("Question b")).toBeInTheDocument());
    expect(screen.getByText("Question a")).toBeInTheDocument();
    expect(loadActivity).toHaveBeenCalledWith({ outcome: "all", feedback: "any", cursor: "c1", range: "7d" });
    expect(screen.queryByRole("button", { name: "Load more" })).toBeNull();
  });

  it("shows newer rows when the page is read again, and leaves a filtered list alone", async () => {
    const view = render(<ActivityView toFix={0} initial={page()} />);
    view.rerender(<ActivityView toFix={0} initial={page({ rows: [row("new"), row("a")] })} />);
    expect(screen.getByText("Question new")).toBeInTheDocument();
    loadActivity.mockResolvedValueOnce({ ok: true, data: page({ rows: [row("down")] }) });
    fireEvent.click(screen.getByRole("radio", { name: /Thumbs down/ }));
    await waitFor(() => expect(screen.getByText("Question down")).toBeInTheDocument());
    view.rerender(<ActivityView toFix={0} initial={page({ rows: [row("newest")] })} />);
    expect(screen.getByText("Question down")).toBeInTheDocument();
    expect(screen.queryByText("Question newest")).toBeNull();
  });

  const pickError = async (rows: ReturnType<typeof row>[]) => {
    loadActivity.mockResolvedValueOnce({ ok: true, data: page({ rows }) });
    fireEvent.click(screen.getByRole("radio", { name: /Error/ }));
    await waitFor(() => expect(screen.getByText(`Question ${rows[0]!.id}`)).toBeInTheDocument());
  };

  it("puts newer rows of the picked outcome in when the page is read again under its URL", async () => {
    const view = render(<ActivityView toFix={0} initial={page()} />);
    await pickError([row("b")]);
    view.rerender(<ActivityView toFix={0} initial={page({ rows: [row("newer"), row("b")] })} initialOutcome="error" />);
    expect(screen.getByText("Question newer")).toBeInTheDocument();
    expect(screen.getByRole("radio", { name: /Error/ })).toBeChecked();
  });

  it("ignores a refresh of the filter left behind, and one that lands during a pick", async () => {
    const view = render(<ActivityView toFix={0} initial={page()} />);
    let answer!: (value: unknown) => void;
    loadActivity.mockReturnValueOnce(new Promise((resolve) => (answer = resolve)));
    fireEvent.click(screen.getByRole("radio", { name: /Error/ }));
    view.rerender(<ActivityView toFix={0} initial={page({ rows: [row("during")] })} />);
    expect(screen.queryByText("Question during")).toBeNull();
    await act(async () => answer({ ok: true, data: page({ rows: [row("b")] }) }));
    expect(screen.getByText("Question b")).toBeInTheDocument();
    view.rerender(<ActivityView toFix={0} initial={page({ rows: [row("late")] })} />);
    expect(screen.getByText("Question b")).toBeInTheDocument();
    expect(screen.queryByText("Question late")).toBeNull();
  });

  it("follows a link to another outcome while it's open", async () => {
    const view = render(<ActivityView toFix={0} initial={page()} />);
    await pickError([row("b")]);
    window.history.replaceState(null, "", "/admin/activity");
    view.rerender(<ActivityView toFix={0} initial={page({ rows: [row("everything")] })} />);
    expect(screen.getByText("Question everything")).toBeInTheDocument();
    expect(screen.getByRole("radio", { name: /^All/ })).toBeChecked();
  });

  it("keeps the pages Load more added under newer rows, and starts over when the two don't meet", async () => {
    const view = render(<ActivityView toFix={0} initial={page({ rows: [row("a"), row("b")] })} />);
    loadActivity.mockResolvedValueOnce({ ok: true, data: page({ rows: [row("c")], nextCursor: "c2" }) });
    fireEvent.click(screen.getByRole("button", { name: "Load more" }));
    await waitFor(() => expect(screen.getByText("Question c")).toBeInTheDocument());
    view.rerender(<ActivityView toFix={0} initial={page({ rows: [row("new"), row("a")], nextCursor: "c0" })} />);
    const shown = () => screen.getAllByText(/^Question \w+$/).map((cell) => cell.textContent);
    expect(shown()).toEqual(["Question new", "Question a", "Question b", "Question c"]);
    // The next page still starts where the last one ended.
    loadActivity.mockResolvedValueOnce({ ok: true, data: page({ rows: [row("d")] }) });
    fireEvent.click(screen.getByRole("button", { name: "Load more" }));
    await waitFor(() => expect(loadActivity).toHaveBeenLastCalledWith({ outcome: "all", feedback: "any", cursor: "c2", range: "7d" }));
    await waitFor(() => expect(screen.getByText("Question d")).toBeInTheDocument());

    view.rerender(<ActivityView toFix={0} initial={page({ rows: [row("x"), row("y")] })} />);
    expect(shown()).toEqual(["Question x", "Question y"]);
  });

  it("drops a Load more whose place in the list is gone", async () => {
    let more!: (value: unknown) => void;
    loadActivity.mockReturnValueOnce(new Promise((resolve) => (more = resolve)));
    const view = render(<ActivityView toFix={0} initial={page()} />);
    fireEvent.click(screen.getByRole("button", { name: "Load more" }));
    view.rerender(<ActivityView toFix={0} initial={page({ rows: [row("x")], nextCursor: "cx" })} />);
    await act(async () => more({ ok: true, data: page({ rows: [row("b")] }) }));
    expect(screen.getByText("Question x")).toBeInTheDocument();
    expect(screen.queryByText("Question b")).toBeNull();
  });

  it("keeps the rows when a refresh fails, and recovers when one works after a failed first load", () => {
    const view = render(<ActivityView toFix={0} initial={page()} />);
    view.rerender(<ActivityView toFix={0} initial={null} />);
    expect(screen.getByText("Question a")).toBeInTheDocument();
    view.unmount();
    const failed = render(<ActivityView toFix={0} initial={null} />);
    expect(screen.getByRole("alert")).toHaveTextContent("Couldn't load activity");
    failed.rerender(<ActivityView toFix={0} initial={page()} />);
    expect(screen.queryByRole("alert")).toBeNull();
    expect(screen.getByText("Question a")).toBeInTheDocument();
  });

  it("reads the page again when it's painted from a copy older than its URL", () => {
    window.history.replaceState(null, "", "/admin/activity?outcome=error");
    const view = render(<ActivityView toFix={0} initial={page()} />);
    expect(refresh).toHaveBeenCalledOnce();
    view.rerender(<ActivityView toFix={0} initial={page({ rows: [row("b")] })} initialOutcome="error" />);
    expect(screen.getByText("Question b")).toBeInTheDocument();
    expect(screen.getByRole("radio", { name: /Error/ })).toBeChecked();
    expect(refresh).toHaveBeenCalledOnce();
  });

  it("shows the same inline errors when a call never reaches the server", async () => {
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    loadActivity.mockRejectedValue(new Error("offline"));
    loadTrace.mockRejectedValue(new Error("offline"));
    render(<ActivityView toFix={0} initial={page()} />);
    fireEvent.click(screen.getByRole("button", { name: "Load more" }));
    await waitFor(() => expect(screen.getByRole("alert")).toHaveTextContent("Couldn't load more activity"));
    fireEvent.click(screen.getByRole("radio", { name: /Error/ }));
    await waitFor(() => expect(screen.getByText(/Couldn't load activity/)).toBeInTheDocument());
    expect(screen.getByText("Question a")).toBeInTheDocument();
    expect(screen.getByRole("radio", { name: /^All/ })).toBeChecked();
    fireEvent.click(screen.getByRole("button", { name: /Question a/ }));
    await waitFor(() => expect(screen.getByText("Could not load this trace")).toBeInTheDocument());
  });

  it("loads a trace only when a row opens, once", async () => {
    loadTrace.mockResolvedValue({ ok: true, data: [{ step: "retrieve", detail: "chunks: 6", duration: "420 ms" }] });
    render(<ActivityView toFix={0} initial={page()} />);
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
    render(<ActivityView toFix={0} initial={page()} />);
    fireEvent.click(screen.getByRole("button", { name: /Question a/ }));
    await waitFor(() => expect(screen.getByText("Could not load this trace")).toBeInTheDocument());
  });

  it("shows the filtered empty state and returns to all outcomes", async () => {
    loadActivity.mockResolvedValueOnce({ ok: true, data: page({ rows: [], nextCursor: null }) });
    render(<ActivityView toFix={0} initial={page()} />);
    fireEvent.pointerDown(screen.getByRole("button", { name: "More outcomes" }), { button: 0, ctrlKey: false });
    fireEvent.click(screen.getByRole("menuitemradio", { name: /Denied/ }));
    await waitFor(() => expect(screen.getByText("No denied actions in the last 7 days")).toBeInTheDocument());
    expect(loadActivity).toHaveBeenCalledWith({ outcome: "denied", feedback: "any", cursor: null, range: "7d" });
    loadActivity.mockResolvedValueOnce({ ok: true, data: page() });
    fireEvent.click(screen.getByRole("button", { name: "Show all outcomes" }));
    await waitFor(() => expect(screen.getByText("Question a")).toBeInTheDocument());
    expect(loadActivity).toHaveBeenLastCalledWith({ outcome: "all", feedback: "any", cursor: null, range: "7d" });
  });

  it("filters by feedback, keeps the outcome and Show all clears both", async () => {
    loadActivity.mockResolvedValueOnce({ ok: true, data: page({ rows: [], nextCursor: null }) });
    render(<ActivityView toFix={0} initial={page()} />);
    fireEvent.click(screen.getByRole("radio", { name: /Thumbs down/ }));
    await waitFor(() => expect(screen.getByText("No thumbs down in the last 7 days")).toBeInTheDocument());
    expect(loadActivity).toHaveBeenCalledWith({ outcome: "all", feedback: "down", cursor: null, range: "7d" });
    loadActivity.mockResolvedValueOnce({ ok: true, data: page() });
    fireEvent.click(screen.getByRole("button", { name: "Show all outcomes" }));
    await waitFor(() => expect(screen.getByText("Question a")).toBeInTheDocument());
    expect(loadActivity).toHaveBeenLastCalledWith({ outcome: "all", feedback: "any", cursor: null, range: "7d" });
  });

  it("shows a pick at once, keeps the rows until the new ones arrive and puts the outcome in the URL", async () => {
    let answer!: (value: unknown) => void;
    loadActivity.mockReturnValueOnce(new Promise((resolve) => (answer = resolve)));
    render(<ActivityView toFix={0} initial={page()} />);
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
    render(<ActivityView toFix={0} initial={page()} />);
    fireEvent.click(screen.getByRole("radio", { name: /Error/ }));
    await waitFor(() => expect(screen.getByRole("alert")).toHaveTextContent("Couldn't load activity"));
    expect(screen.getByText("Question a")).toBeInTheDocument();
    expect(screen.getByRole("radio", { name: /All/ })).toBeChecked();
    loadActivity.mockResolvedValueOnce({ ok: true, data: page({ rows: [row("b")] }) });
    fireEvent.click(screen.getByRole("button", { name: "Retry" }));
    await waitFor(() => expect(screen.getByText("Question b")).toBeInTheDocument());
    expect(loadActivity).toHaveBeenLastCalledWith({ outcome: "error", feedback: "any", cursor: null, range: "7d" });
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("drops rows that arrive after a newer pick", async () => {
    let slow!: (value: unknown) => void;
    loadActivity.mockReturnValueOnce(new Promise((resolve) => (slow = resolve)));
    loadActivity.mockResolvedValueOnce({ ok: true, data: page({ rows: [row("newer")] }) });
    render(<ActivityView toFix={0} initial={page()} />);
    fireEvent.click(screen.getByRole("radio", { name: /Error/ }));
    fireEvent.click(screen.getByRole("radio", { name: /Thumbs up/ }));
    await act(async () => slow({ ok: true, data: page({ rows: [row("older")] }) }));
    await waitFor(() => expect(screen.getByText("Question newer")).toBeInTheDocument());
    expect(screen.queryByText("Question older")).toBeNull();
    expect(loadActivity).toHaveBeenLastCalledWith({ outcome: "error", feedback: "up", cursor: null, range: "7d" });
  });

  it("opens on the outcome from the URL, and loads more of it", async () => {
    loadActivity.mockResolvedValue({ ok: true, data: page({ rows: [row("b")], nextCursor: null }) });
    window.history.replaceState(null, "", "/admin/activity?outcome=error");
    render(<ActivityView toFix={0} initial={page()} initialOutcome="error" />);
    expect(refresh).not.toHaveBeenCalled();
    expect(screen.getByRole("radio", { name: /Error/ })).toBeChecked();
    fireEvent.click(screen.getByRole("button", { name: "Load more" }));
    await waitFor(() => expect(screen.getByText("Question b")).toBeInTheDocument());
    expect(loadActivity).toHaveBeenCalledWith({ outcome: "error", feedback: "any", cursor: "c1", range: "7d" });
  });

  it("retries a failed trace instead of caching the failure", async () => {
    loadTrace.mockResolvedValueOnce({ ok: false, error: { code: "INTERNAL_ERROR", message: "x", retryable: true } });
    loadTrace.mockResolvedValueOnce({ ok: true, data: [{ step: "retrieve", detail: "chunks: 6", duration: "420 ms" }] });
    render(<ActivityView toFix={0} initial={page()} />);
    fireEvent.click(screen.getByRole("button", { name: /Question a/ }));
    await waitFor(() => expect(screen.getByText("Could not load this trace")).toBeInTheDocument());
    fireEvent.click(screen.getByRole("button", { name: "Retry trace" }));
    await waitFor(() => expect(screen.getByText("0.4 s")).toBeInTheDocument());
    expect(loadTrace).toHaveBeenCalledTimes(2);
  });

  it("keeps loaded rows when Load more fails", async () => {
    loadActivity.mockResolvedValue({ ok: false, error: { code: "INTERNAL_ERROR", message: "x", retryable: true } });
    render(<ActivityView toFix={0} initial={page()} />);
    fireEvent.click(screen.getByRole("button", { name: "Load more" }));
    await waitFor(() => expect(screen.getByRole("alert")).toHaveTextContent("Couldn't load more activity"));
    expect(screen.getByText("Question a")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Load more" })).toBeInTheDocument();
  });

  it("says so when the last 7 days have no activity at all", () => {
    render(<ActivityView toFix={0} initial={page({ rows: [], nextCursor: null })} />);
    expect(screen.getByText("No activity in the last 7 days")).toBeInTheDocument();
  });
});
