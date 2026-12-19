import { fireEvent, render, screen, within } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

import type { KpiView, SystemRowView } from "@/lib/contracts/admin-insights-view";

import { EvalsSummary } from "./evals-summary";
import { OverviewView } from "./overview-view";
import { FactsStrip } from "./facts-strip";
import { KpiStrip, sparklinePoints } from "./kpi-strip";
import { PeriodControl } from "./period-control";
import { SystemHealth } from "./system-health";
import { UnansweredList } from "./unanswered-list";

const push = vi.fn();
const refresh = vi.fn();
vi.mock("next/navigation", () => ({ useRouter: () => ({ push, refresh }) }));

const kpi = (id: string, points: number[]): KpiView => ({
  id,
  label: `Label ${id}`,
  value: "214",
  delta: "+12% on the 7 days before",
  points,
  startLabel: "Thu",
  endLabel: "Wed",
});

describe("sparklinePoints", () => {
  it("returns nothing for empty data", () => {
    expect(sparklinePoints([])).toBe("");
  });
  it("does not divide by zero on a flat or single series", () => {
    expect(sparklinePoints([5, 5, 5])).not.toContain("NaN");
    expect(sparklinePoints([5])).not.toContain("NaN");
  });
  it("puts the max at the top and spans the width", () => {
    const pts = sparklinePoints([1, 3]).split(" ");
    expect(pts[0]).toBe("0.0,26.0");
    expect(pts[1]).toBe("120.0,2.0");
  });
});

describe("KpiStrip", () => {
  it("renders label, value, delta and data-driven day labels", () => {
    render(<KpiStrip kpis={[kpi("a", [1, 2, 3]), { ...kpi("b", [3, 2]), startLabel: "Mon", endLabel: "Sun" }]} />);
    expect(screen.getByText("Label a")).toBeInTheDocument();
    expect(screen.getAllByText("+12% on the 7 days before")).toHaveLength(2);
    expect(screen.getByText("Mon")).toBeInTheDocument();
    expect(screen.getByText("Sun")).toBeInTheDocument();
  });

  it("draws the first four as tiles and the rest as one quieter line", () => {
    const kpis = ["a", "b", "c", "d", "e", "f", "g", "h"].map((id) => kpi(id, [1, 2]));
    render(<KpiStrip kpis={kpis} />);
    const group = screen.getByRole("group", { name: "Key numbers" });
    expect(within(group).getAllByRole("listitem")).toHaveLength(8);
    const tiles = within(group).getByRole("list", { name: "Main numbers" });
    expect(within(tiles).getAllByRole("listitem").map((tile) => within(tile).getByText(/^Label/).textContent)).toEqual([
      "Label a",
      "Label b",
      "Label c",
      "Label d",
    ]);
    // Only the tiles carry a trend line.
    expect(group.querySelectorAll("svg polyline")).toHaveLength(4);
    const more = within(group).getByRole("list", { name: "More numbers" });
    expect(within(more).getAllByRole("listitem")[0]).toHaveTextContent("Label e214+12% on the 7 days before");
  });
});

describe("FactsStrip", () => {
  it("lists the knowledge base facts, the live state with a dot", () => {
    render(
      <FactsStrip
        facts={[
          { label: "Active generation", value: "Live", live: true },
          { label: "Documents", value: "91" },
        ]}
      />,
    );
    const list = screen.getByRole("list", { name: "Knowledge base" });
    const items = within(list).getAllByRole("listitem");
    expect(items.map((item) => item.textContent)).toEqual(["Active generationLive", "Documents91"]);
    expect(items[0].querySelector("[data-live]")).not.toBeNull();
  });
});

describe("PeriodControl", () => {
  it("picks 7 or 30 days through the URL", () => {
    push.mockClear();
    render(<PeriodControl range="7d" />);
    const period = screen.getByRole("radiogroup", { name: "Period" });
    expect(within(period).getByRole("radio", { name: "7 days" })).toHaveAttribute("aria-checked", "true");
    fireEvent.click(within(period).getByRole("radio", { name: "30 days" }));
    expect(push).toHaveBeenCalledWith("/admin/overview?range=30d");
  });

  it("goes back to the default for 7 days", () => {
    push.mockClear();
    render(<PeriodControl range="30d" />);
    fireEvent.click(screen.getByRole("radio", { name: "7 days" }));
    expect(push).toHaveBeenCalledWith("/admin/overview");
  });
});

describe("UnansweredList", () => {
  it("opens Add document with the row's item", () => {
    const onAdd = vi.fn();
    const item = { id: "u1", question: "Is there parking?", meta: "Last asked today", asks: 3 };
    render(<UnansweredList items={[item]} onAddDocument={onAdd} />);
    fireEvent.click(screen.getByRole("button", { name: /Add document/ }));
    expect(onAdd).toHaveBeenCalledWith(item);
    expect(screen.getByText("3")).toBeInTheDocument();
  });
  it("renders nothing but the header for an empty list", () => {
    render(<UnansweredList items={[]} onAddDocument={() => {}} />);
    expect(screen.queryByRole("listitem")).toBeNull();
  });
});

describe("SystemHealth", () => {
  const rows: SystemRowView[] = [
    { id: "a", name: "Corpus database", status: "ok" },
    { id: "b", name: "Connector sync", status: "warning", detail: "Last sync failed 2 hours ago" },
    { id: "c", name: "Vector index", status: "ok", detail: "Synced to g-c305cf57", mono: true },
  ];
  it("shows the warning count only when a row is not healthy", () => {
    const { rerender } = render(<SystemHealth rows={rows} />);
    expect(screen.getByText("1 warning")).toBeInTheDocument();
    rerender(<SystemHealth rows={[rows[0], rows[2]]} />);
    expect(screen.queryByText(/warning/)).toBeNull();
  });
  it("counts errors as warnings too and uses mono for detail", () => {
    render(<SystemHealth rows={[{ id: "x", name: "Brain", status: "error", detail: "Down" }, ...rows]} />);
    expect(screen.getByText("2 warnings")).toBeInTheDocument();
    expect(screen.getByText("g-c305cf57")).toHaveClass("font-mono");
    expect(within(screen.getAllByRole("listitem")[0]).getByText("Down")).toHaveClass("text-destructive");
  });
});

describe("EvalsSummary", () => {
  const latest = { passed: 9, total: 10, expectedCited: 6, expectedSources: 7, finishedAt: Date.UTC(2026, 11, 12, 9, 30) };
  it("shows the latest real run and links to evals", () => {
    const onOpen = vi.fn();
    render(<EvalsSummary onOpenEvals={onOpen} summary={{ latest, running: false }} />);
    expect(screen.getAllByRole("listitem")[0]).toHaveTextContent("9/10Questions passed");
    expect(screen.getAllByRole("listitem")[1]).toHaveTextContent("6/7Expected source cited");
    expect(screen.getByText(/^Latest run/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Open evals" }));
    expect(onOpen).toHaveBeenCalled();
  });
  it("is an empty state before the first run, and says when one is running", () => {
    const { rerender } = render(<EvalsSummary onOpenEvals={() => {}} summary={{ latest: null, running: false }} />);
    expect(screen.getByText("No eval runs yet. Run the check from Evals.")).toBeInTheDocument();
    expect(screen.queryByRole("listitem")).toBeNull();
    rerender(<EvalsSummary onOpenEvals={() => {}} summary={{ latest: null, running: true }} />);
    expect(screen.getByText("Running now")).toBeInTheDocument();
  });
});

describe("OverviewView", () => {
  const item = { id: "u1", question: "Is there parking?", meta: "Last asked today", asks: 3 };
  const ok = <T,>(data: T) => ({ ok: true as const, data });
  const failed = { ok: false as const };

  it("Add document opens the upload dialog carrying the row's question", () => {
    render(
      <OverviewView
        evals={ok({ latest: null, running: false })}
        facts={ok([])}
        kpis={ok([])}
        system={ok([])}
        tokens={ok(null)}
        unanswered={ok([item])}
      />,
    );
    fireEvent.click(screen.getByRole("button", { name: /Add document/ }));
    expect(push).toHaveBeenCalledWith("/admin/sources?upload=1&question=Is+there+parking%3F");
  });

  it("shows one card's error with Retry while the other cards render", () => {
    render(
      <OverviewView
        evals={failed}
        facts={ok([{ label: "Documents", value: "91" }])}
        kpis={ok([kpi("a", [1, 2])])}
        system={ok([{ id: "c", name: "Corpus database", status: "ok" as const }])}
        tokens={ok(null)}
        unanswered={ok([item])}
      />,
    );
    expect(screen.getByRole("alert")).toHaveTextContent("Couldn't load the latest eval run.");
    expect(screen.getAllByRole("alert")).toHaveLength(1);
    expect(screen.getByText("Label a")).toBeInTheDocument();
    expect(screen.getByText("Is there parking?")).toBeInTheDocument();
    expect(screen.getByText("Corpus database")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Retry" }));
    expect(refresh).toHaveBeenCalled();
  });

  it("names each failed card in its own alert", () => {
    render(
      <OverviewView evals={failed} facts={failed} kpis={failed} system={failed} tokens={failed} unanswered={failed} />,
    );
    expect(screen.getAllByRole("alert").map((alert) => alert.textContent)).toEqual([
      "Couldn't load the knowledge base facts.Retry",
      "Couldn't load the key numbers.Retry",
      "Couldn't load unanswered questions.Retry",
      "Couldn't load system health.Retry",
      "Couldn't load the latest eval run.Retry",
      "Couldn't load token usage.Retry",
    ]);
    expect(screen.getByText("Tokens")).toBeInTheDocument();
  });
});
