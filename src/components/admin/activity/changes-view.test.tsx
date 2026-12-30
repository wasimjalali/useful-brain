import { act, fireEvent, render as renderAlone, screen, waitFor, within } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

import type { ChangesPage } from "@/app/(app)/admin/activity/changes";
import { shellStub } from "@/components/shell/test-support";

const loadChanges = vi.fn();
vi.mock("@/app/admin-insights-actions", () => ({ loadChangesAction: (...a: unknown[]) => loadChanges(...a) }));

const { router } = vi.hoisted(() => ({ router: { refresh: vi.fn(), push: vi.fn() } }));
vi.mock("next/navigation", () => ({
  useRouter: () => router,
  useSearchParams: () => new URLSearchParams(window.location.search),
}));

import { ActivitySwitch } from "./activity-switch";
import { ChangesView } from "./changes-view";

const wrapper = shellStub((href) => router.push(href));
const render = (ui: React.ReactElement) => renderAlone(ui, { wrapper });

const ALL = { kind: "all", person: null } as const;
const row = (id: string, createdAt = Date.UTC(2026, 11, 20, 14, 2)) => ({ id, createdAt, sentence: `Wasim did ${id}` });
const page = (over: Partial<ChangesPage> = {}): ChangesPage => ({
  rows: [row("a")],
  people: [{ id: "p-priya", name: "Priya Shah" }, { id: "p-wasim", name: "Wasim" }],
  nextCursor: null,
  ...over,
});
const answer = (over: Partial<ChangesPage> = {}) => loadChanges.mockResolvedValueOnce({ ok: true, data: page(over) });
const FAILED = { ok: false, error: { code: "INTERNAL_ERROR", message: "no", retryable: true } };

beforeEach(() => {
  loadChanges.mockReset();
  router.refresh.mockReset();
  router.push.mockReset();
  window.history.replaceState(null, "", "/admin/activity?view=changes");
});

describe("ChangesView", () => {
  it("groups the sentences by day, each with its date and time in the viewer's zone", () => {
    render(<ChangesView initial={page({ rows: [row("a"), row("b", Date.UTC(2026, 11, 18, 9, 5))] })} initialFilters={ALL} />);
    const table = screen.getByRole("table", { name: "Admin changes" });
    const time = new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit", hourCycle: "h23" });
    expect(within(table).getByRole("row", { name: `Wasim did a ${time.format(row("a").createdAt)}` })).toBeInTheDocument();
    expect(within(table).getAllByRole("rowheader")).toHaveLength(2);
  });

  it("keeps the picked kind and person in the URL", async () => {
    render(<ChangesView initial={page()} initialFilters={ALL} />);
    answer({ rows: [row("b")] });
    fireEvent.click(screen.getByRole("radio", { name: "People" }));
    await waitFor(() => expect(screen.getByText("Wasim did b")).toBeInTheDocument());
    expect(window.location.search).toBe("?view=changes&kind=people");

    answer({ rows: [row("c")] });
    fireEvent.keyDown(screen.getByRole("combobox", { name: "Filter by person" }), { key: "Enter" });
    expect(screen.getAllByRole("option").map((option) => option.textContent)).toEqual(["Anyone", "Priya Shah", "Wasim"]);
    fireEvent.keyDown(screen.getByRole("option", { name: "Priya Shah" }), { key: "Enter" });
    await waitFor(() => expect(screen.getByText("Wasim did c")).toBeInTheDocument());
    expect(loadChanges).toHaveBeenLastCalledWith({ kind: "people", person: "p-priya", cursor: null });
    expect(window.location.search).toBe("?view=changes&kind=people&person=p-priya");
  });

  it("says when nothing was ever changed, and offers the way back from a filter that matches nothing", async () => {
    const view = render(<ChangesView initial={page({ rows: [], people: [] })} initialFilters={ALL} />);
    expect(screen.getByText("No admin changes yet")).toBeInTheDocument();
    view.unmount();

    window.history.replaceState(null, "", "/admin/activity?view=changes&person=p-gone");
    render(<ChangesView initial={page({ rows: [] })} initialFilters={{ kind: "all", person: "p-gone" }} />);
    expect(screen.getByRole("combobox", { name: "Filter by person" })).toHaveTextContent("Not in the log");
    answer();
    fireEvent.click(screen.getByRole("button", { name: "Show all changes" }));
    await waitFor(() => expect(screen.getByText("Wasim did a")).toBeInTheDocument());
    expect(window.location.search).toBe("?view=changes");
  });

  it("keeps the rows when a filter can't load, and Retry loads it", async () => {
    render(<ChangesView initial={page()} initialFilters={ALL} />);
    loadChanges.mockResolvedValueOnce(FAILED);
    fireEvent.click(screen.getByRole("radio", { name: "Settings" }));
    await waitFor(() => expect(screen.getByRole("alert")).toHaveTextContent("Couldn't load admin changes"));
    expect(screen.getByText("Wasim did a")).toBeInTheDocument();
    expect(screen.getByRole("radio", { name: "All" })).toBeChecked();
    answer({ rows: [row("b")] });
    fireEvent.click(screen.getByRole("button", { name: "Retry" }));
    await waitFor(() => expect(screen.getByText("Wasim did b")).toBeInTheDocument());
    expect(screen.queryByRole("alert")).toBeNull();
    expect(loadChanges).toHaveBeenLastCalledWith({ kind: "settings", person: null, cursor: null });
  });

  it("shows only the error when the first load failed", () => {
    render(<ChangesView initial={null} initialFilters={ALL} />);
    expect(screen.getByRole("alert")).toHaveTextContent("Couldn't load admin changes");
    expect(screen.queryByRole("table")).toBeNull();
  });

  it("adds the next page under the rows, and keeps them when it fails", async () => {
    render(<ChangesView initial={page({ nextCursor: "c1" })} initialFilters={ALL} />);
    loadChanges.mockResolvedValueOnce(FAILED);
    fireEvent.click(screen.getByRole("button", { name: "Load more" }));
    await waitFor(() => expect(screen.getByRole("alert")).toHaveTextContent("Couldn't load more changes"));
    await waitFor(() => expect(screen.getByRole("button", { name: "Load more" })).toBeEnabled());
    answer({ rows: [row("b")] });
    fireEvent.click(screen.getByRole("button", { name: "Load more" }));
    await waitFor(() => expect(screen.getByText("Wasim did b")).toBeInTheDocument());
    expect(screen.getByText("Wasim did a")).toBeInTheDocument();
    expect(loadChanges).toHaveBeenLastCalledWith({ kind: "all", person: null, cursor: "c1" });
    expect(screen.queryByRole("button", { name: "Load more" })).toBeNull();
  });

  it("puts newer rows in when the page is read again, but not over a filter picked since", async () => {
    const view = render(<ChangesView initial={page()} initialFilters={ALL} />);
    view.rerender(<ChangesView initial={page({ rows: [row("new"), row("a")] })} initialFilters={ALL} />);
    expect(screen.getByText("Wasim did new")).toBeInTheDocument();
    answer({ rows: [row("b")] });
    fireEvent.click(screen.getByRole("radio", { name: "Documents" }));
    await waitFor(() => expect(screen.getByText("Wasim did b")).toBeInTheDocument());
    view.rerender(<ChangesView initial={page({ rows: [row("late")] })} initialFilters={ALL} />);
    expect(screen.getByText("Wasim did b")).toBeInTheDocument();
    expect(screen.queryByText("Wasim did late")).toBeNull();
  });
});

describe("ActivitySwitch", () => {
  it("opens the other view by its link", async () => {
    const view = render(<ActivitySwitch view="questions">rows</ActivitySwitch>);
    await act(async () => void fireEvent.click(screen.getByRole("radio", { name: "Admin changes" })));
    expect(router.push).toHaveBeenLastCalledWith("/admin/activity?view=changes");
    view.rerender(<ActivitySwitch view="changes">rows</ActivitySwitch>);
    expect(screen.getByRole("radio", { name: "Admin changes" })).toBeChecked();
    await act(async () => void fireEvent.click(screen.getByRole("radio", { name: "Questions" })));
    expect(router.push).toHaveBeenLastCalledWith("/admin/activity");
  });
});
