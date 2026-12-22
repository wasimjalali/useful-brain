import { fireEvent, render, screen, within } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

import type { StatusView } from "@/app/(app)/admin/overview/status-mapper";
import type { KpiView, SystemRowView } from "@/lib/contracts/admin-insights-view";

import { EvalsSummary } from "./evals-summary";
import { OverviewView } from "./overview-view";
import { KnowledgeBase } from "./knowledge-base";
import { KpiStrip } from "./kpi-strip";
import { PeriodControl } from "./period-control";
import { StatusPanel } from "./status-panel";
import { SystemHealth } from "./system-health";
import { UnansweredList } from "./unanswered-list";

const push = vi.fn();
const refresh = vi.fn();
vi.mock("next/navigation", () => ({ useRouter: () => ({ push, refresh }) }));

const kpi = (id: string, over: Partial<KpiView> = {}): KpiView => ({
  id,
  label: `Label ${id}`,
  value: "214",
  delta: "12% more than the 7 days before",
  note: "4 failed",
  days: [
    { day: "2026-10-02", name: "Fri 2 Oct", percent: 50, value: "20 questions" },
    { day: "2026-10-03", name: "Sat 3 Oct", percent: null, value: "No questions" },
    { day: "2026-10-04", name: "Sun 4 Oct", percent: 100, value: "40 questions" },
  ],
  share: false,
  ...over,
});

const healthy: StatusView = { headline: "Everything is healthy", note: "No failed answers in the last 7 days", problems: [] };

describe("KpiStrip", () => {
  it("shows each number with how it moved, what explains it and every day in words", () => {
    render(<KpiStrip kpis={[kpi("a"), kpi("b", { value: null, note: null })]} />);
    const list = screen.getByRole("list", { name: "Key numbers" });
    expect(list.children).toHaveLength(2);
    expect(list.children[0]).toHaveTextContent("Label a21412% more than the 7 days before4 failed");
    expect(list.children[1]).toHaveTextContent("Label b-12% more");
    const days = within(screen.getByRole("list", { name: "Label a by day, oldest first" })).getAllByRole("listitem");
    expect(days.map((day) => day.textContent)).toEqual([
      "20 questions, Fri 2 Oct",
      "No questions, Sat 3 Oct",
      "40 questions, Sun 4 Oct",
    ]);
  });
});

describe("StatusPanel", () => {
  const rows: SystemRowView[] = [{ id: "a", name: "Corpus database", status: "ok" }];

  it("says everything is healthy, with the checks behind it", () => {
    render(<StatusPanel status={healthy} system={{ ok: true, data: rows }} />);
    expect(screen.getByRole("heading", { name: "Everything is healthy" })).toBeInTheDocument();
    expect(screen.queryByRole("list", { name: "Needs a look" })).toBeNull();
    expect(within(screen.getByRole("list", { name: "System" })).getByText("Corpus database")).toBeInTheDocument();
  });

  it("lists each problem by name, linked to its screen when it has one", () => {
    const problems: StatusView["problems"] = [
      { id: "x", name: "2 answers failed", detail: "of 214 questions in the last 7 days", tone: "danger", href: "/admin/activity?outcome=error" },
      { id: "y", name: "Workers AI", detail: "rate limited", tone: "warning", href: null },
    ];
    render(<StatusPanel status={{ headline: "2 things need a look", note: null, problems }} system={{ ok: true, data: rows }} />);
    const list = screen.getByRole("list", { name: "Needs a look" });
    expect(within(list).getAllByRole("listitem")).toHaveLength(2);
    expect(within(list).getAllByRole("link")).toHaveLength(1);
    expect(within(list).getByRole("link", { name: /2 answers failed/ })).toHaveAttribute("href", "/admin/activity?outcome=error");
  });
});

describe("KnowledgeBase", () => {
  it("lists the knowledge base facts, the live state with a dot", () => {
    render(
      <KnowledgeBase
        facts={[
          { label: "Active generation", value: "Live", live: true },
          { label: "Documents", value: "91" },
        ]}
      />,
    );
    const list = screen.getByRole("list", { name: "Knowledge base" });
    const items = within(list).getAllByRole("listitem");
    expect(items.map((item) => item.textContent)).toEqual(["Active generationLive", "Documents91"]);
    expect(screen.getByRole("link", { name: "Open sources" })).toHaveAttribute("href", "/admin/sources");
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
  const item = (n: number) => ({ id: `u${n}`, question: `Question ${n}?`, meta: "Asked 3 times, last today" });

  it("links each question to Sources' upload dialog, always in view", () => {
    render(<UnansweredList days={7} items={[item(1)]} />);
    expect(screen.getByRole("link", { name: "Add document for: Question 1?" })).toHaveAttribute(
      "href",
      "/admin/sources?upload=1&question=Question+1%3F",
    );
    expect(screen.getByText("Asked 3 times, last today")).toBeInTheDocument();
  });

  it("shows the five asked most, then the rest on request", () => {
    render(<UnansweredList days={7} items={[1, 2, 3, 4, 5, 6, 7].map(item)} />);
    expect(screen.getAllByRole("listitem")).toHaveLength(5);
    fireEvent.click(screen.getByRole("button", { name: "Show 2 more" }));
    expect(screen.getAllByRole("listitem")).toHaveLength(7);
    expect(screen.queryByRole("button")).toBeNull();
  });

  it("says so when every question found an answer", () => {
    render(<UnansweredList days={30} items={[]} />);
    expect(screen.queryByRole("listitem")).toBeNull();
    expect(screen.getByText("None in the last 30 days")).toBeInTheDocument();
  });
});

describe("SystemHealth", () => {
  const rows: SystemRowView[] = [
    { id: "a", name: "Corpus database", status: "ok" },
    { id: "b", name: "Connector sync", status: "warning", detail: "Last sync failed 2 hours ago" },
    { id: "c", name: "Vector index", status: "ok", detail: "Synced to g-c305cf57", mono: true },
  ];
  it("shows each check with its state, colouring only what isn't healthy", () => {
    render(<SystemHealth rows={[...rows, { id: "x", name: "Workers AI", status: "error", detail: "Unreachable" }]} />);
    const items = within(screen.getByRole("list", { name: "System" })).getAllByRole("listitem");
    expect(items.map((row) => row.textContent)).toEqual([
      "Corpus databaseHealthy",
      "Connector syncLast sync failed 2 hours ago",
      "Vector indexSynced to g-c305cf57",
      "Workers AIUnreachable",
    ]);
    expect(within(items[0]).getByText("Healthy")).toHaveClass("text-foreground-3");
    expect(within(items[1]).getByText(/^Last sync failed/)).toHaveClass("text-warning-text");
    expect(screen.getByText("g-c305cf57")).toHaveClass("font-mono");
    expect(within(items[3]).getByText("Unreachable")).toHaveClass("text-destructive");
  });
});

describe("EvalsSummary", () => {
  const latest = { passed: 9, total: 10, expectedCited: 6, expectedSources: 7, finishedAt: Date.UTC(2026, 11, 12, 9, 30), change: -1 };
  it("shows the latest real run, how it moved and the way to Evals", () => {
    const { rerender } = render(<EvalsSummary summary={{ latest, running: false }} />);
    const section = screen.getByRole("region", { name: "Evals" });
    expect(section).toHaveTextContent("Questions passed9 of 101 fewer than last time");
    expect(section).toHaveTextContent("Expected source cited6 of 7");
    expect(section).toHaveTextContent(/Latest run \d/);
    expect(screen.getByRole("link", { name: "Open evals" })).toHaveAttribute("href", "/admin/evals");
    rerender(<EvalsSummary summary={{ latest: { ...latest, change: null }, running: true }} />);
    expect(section).not.toHaveTextContent("last time");
    expect(section).toHaveTextContent("one is running now");
  });
  it("is an empty state before the first run, and says when one is running", () => {
    const { rerender } = render(<EvalsSummary summary={{ latest: null, running: false }} />);
    expect(screen.getByText("No eval runs yet")).toBeInTheDocument();
    rerender(<EvalsSummary summary={{ latest: null, running: true }} />);
    expect(screen.getByText("The first run is in progress")).toBeInTheDocument();
  });
});

describe("OverviewView", () => {
  const item = { id: "u1", question: "Is there parking?", meta: "Asked once, today" };
  const ok = <T,>(data: T) => ({ ok: true as const, data });
  const failed = { ok: false as const };

  it("shows one card's error with Retry while the other cards render", () => {
    render(
      <OverviewView
        days={7}
        evals={failed}
        facts={ok([{ label: "Documents", value: "91" }])}
        kpis={ok([kpi("a")])}
        requests={ok({ items: [], draftOpen: false, canResolve: true })}
        status={healthy}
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
      <OverviewView days={7} status={healthy} evals={failed} facts={failed} kpis={failed} requests={failed} system={failed} tokens={failed} unanswered={failed} />,
    );
    expect(screen.getAllByRole("alert").map((alert) => alert.textContent)).toEqual([
      "Couldn't load system health.Retry",
      "Couldn't load the key numbers.Retry",
      "Couldn't load the open requests.Retry",
      "Couldn't load unanswered questions.Retry",
      "Couldn't load the latest eval run.Retry",
      "Couldn't load the knowledge base facts.Retry",
      "Couldn't load token usage.Retry",
    ]);
    expect(screen.getByText("Tokens")).toBeInTheDocument();
  });
});
