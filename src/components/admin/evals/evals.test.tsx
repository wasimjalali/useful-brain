import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { EvalRunDetailView, EvalRunRowView, EvalsPageView } from "@/app/(app)/admin/evals/mappers";
import type { EvalFailureView } from "@/lib/contracts/admin-insights-view";

const refresh = vi.fn();
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh, push: vi.fn() }) }));
const runEvals = vi.fn();
vi.mock("@/app/eval-actions", () => ({ runEvalsAction: () => runEvals() }));

import { CategoryBars } from "./category-bars";
import { EvalRunDetail } from "./eval-run-detail";
import { EvalRuns } from "./eval-runs";
import { HistoricalBenchmark } from "./evals-view";
import { ModelChip } from "./model-chip";
import { RunEvalsButton } from "./run-evals-button";
import { FailuresList } from "./failures-list";
import { RetrievalMetrics } from "./retrieval-metrics";
import { barHeight, RunsChart } from "./runs-chart";

const failure = (id: string): EvalFailureView => ({
  id,
  category: "Factual",
  question: "What is ERR-7702?",
  askedAs: "support_agent",
  expected: [{ document: "Core Error Code Reference", section: "Billing errors" }],
  note: "Exact token.",
});

describe("RunsChart", () => {
  const runs = [
    { id: "1", name: "Baseline", passed: 77, total: 107 },
    { id: "2", name: "Pass 1", passed: 95, total: 120 },
    { id: "3", name: "Latest", passed: 118, total: 120 },
  ];
  it("draws one bar per run, scores and names each, inks only the latest and describes the trend", () => {
    render(<RunsChart runs={runs} />);
    ["Baseline", "Pass 1", "Latest"].forEach((t) => expect(screen.getByText(t)).toBeInTheDocument());
    const bars = screen.getAllByTestId("run-bar");
    expect(bars.map((b) => b.previousElementSibling?.textContent)).toEqual(["77/107", "95/120", "118/120"]);
    expect(bars.map((b) => b.dataset.latest)).toEqual(["false", "false", "true"]);
    expect(bars[2]).toHaveClass("bg-foreground");
    expect(screen.getByRole("img")).toHaveAccessibleName("Pass rate by run, from 77 of 107 at Baseline to 118 of 120 at Latest");
    // A narrow chart shows only the passed count: each total is hidden until the chart is 368px wide.
    const totals = screen.getAllByText(/^\/\d+$/);
    expect(totals).toHaveLength(3);
    totals.forEach((t) => expect(t).toHaveClass("hidden", "@min-[368px]:inline"));
  });
  it("scales bars from the 60% floor to 100%, with a stub for anything at or under the floor", () => {
    expect(barHeight(120, 120)).toBe(120);
    expect(barHeight(96, 120)).toBe(60);
    expect(barHeight(72, 120)).toBe(6);
    expect(barHeight(1, 10)).toBe(6);
    expect(barHeight(0, 0)).toBe(6);
  });
  it("survives one run and no runs without NaN", () => {
    const { container, rerender } = render(<RunsChart runs={[runs[0]]} />);
    expect(container.innerHTML).not.toContain("NaN");
    expect(screen.getByRole("img")).toHaveAccessibleName("Pass rate by run: 77 of 107 at Baseline");
    rerender(<RunsChart runs={[]} />);
    expect(container.innerHTML).not.toContain("NaN");
    expect(screen.getByRole("img")).toHaveAccessibleName("Pass rate by run: no runs");
  });
});

describe("CategoryBars", () => {
  it("shows passed/total and a zero-total category as empty", () => {
    render(<CategoryBars categories={[{ id: "a", name: "Factual", passed: 69, total: 70 }, { id: "b", name: "Empty", passed: 0, total: 0 }]} />);
    expect(screen.getByText("69/70")).toHaveClass("text-foreground");
    expect(screen.getByText("0/0")).toBeInTheDocument();
  });
});

describe("RetrievalMetrics", () => {
  it("colours ACL leaks in success and the rest ink", () => {
    render(<RetrievalMetrics metrics={[{ id: "a", label: "ACL leaks", value: "0", tone: "success" }, { id: "b", label: "MRR", value: "0.825" }]} />);
    expect(screen.getByText("0")).toHaveClass("text-success", "font-mono");
    expect(screen.getByText("0.825")).not.toHaveClass("text-success");
  });
});

describe("FailuresList", () => {
  it("expands and collapses with aria-expanded and rotates the chevron", () => {
    render(<FailuresList failures={[failure("q093")]} />);
    const btn = screen.getByRole("button", { name: /q093/ });
    expect(btn).toHaveAttribute("aria-expanded", "false");
    expect(screen.queryByText("Asked as")).toBeNull();
    fireEvent.click(btn);
    expect(btn).toHaveAttribute("aria-expanded", "true");
    expect(screen.getByText("Support agent")).toBeInTheDocument();
    expect(screen.queryByText("support_agent")).toBeNull();
    expect(screen.getByText("Factual", { selector: "span.rounded-sm" })).toBeInTheDocument();
    expect(screen.getByText("Looks for")).toBeInTheDocument();
    expect(screen.getByText("Exact token.")).toBeInTheDocument();
    expect(screen.getByTestId("failure-chevron")).toHaveClass("group-data-[state=open]/failure:rotate-90");
    expect(btn.closest("li")).toHaveAttribute("data-state", "open");
    fireEvent.click(btn);
    expect(screen.queryByText("Asked as")).toBeNull();
  });
  it("reads the role as a singular label", () => {
    render(<FailuresList failures={[{ ...failure("q001"), askedAs: "manager" }]} initiallyOpenId="q001" />);
    expect(screen.getByText("Manager")).toBeInTheDocument();
    expect(screen.queryByText("Managers")).toBeNull();
  });
  it("can start open and keeps rows independent", () => {
    render(<FailuresList failures={[failure("q093"), failure("q120")]} initiallyOpenId="q093" />);
    expect(screen.getAllByText("Asked as")).toHaveLength(1);
  });
});

describe("FailuresList unavailable tag", () => {
  it("tags only the row whose turn was unavailable", () => {
    render(<FailuresList failures={[{ ...failure("q071"), unavailable: true }, failure("q093")]} />);
    expect(screen.getAllByText("Unavailable")).toHaveLength(1);
    expect(screen.getByRole("button", { name: /q071/ })).toHaveTextContent("Unavailable");
    expect(screen.getByRole("button", { name: /q093/ })).not.toHaveTextContent("Unavailable");
  });
});

describe("ModelChip", () => {
  it("shows the model's name and its id on hover", async () => {
    render(<ModelChip model="@cf/deepseek-ai/deepseek-v4.1-flash-1017" />);
    expect(screen.getByText("DeepSeek V4.1 Flash")).toBeInTheDocument();
    expect(screen.queryByText("@cf/deepseek-ai/deepseek-v4.1-flash-1017")).toBeNull();
    fireEvent.focus(screen.getByText("DeepSeek V4.1 Flash"));
    expect(await screen.findByRole("tooltip")).toHaveTextContent("@cf/deepseek-ai/deepseek-v4.1-flash-1017");
  });
});

describe("HistoricalBenchmark", () => {
  const view: EvalsPageView = {
    subtitle: "Northwind, frozen 25 Oct 2026. 120 questions in five categories, measured from the repo.",
    model: "@cf/deepseek-ai/deepseek-v4.1-flash-1017",
    runs: [{ id: "1", name: "Latest", passed: 118, total: 120 }],
    categories: [{ id: "a", name: "Factual", passed: 69, total: 70 }],
    metrics: [{ id: "acl", label: "ACL leaks", value: "0", tone: "success" }],
    failures: [failure("q093"), failure("q071")],
    failureCount: 2,
    total: 120,
  };
  it("labels the frozen campaign as history, opens no failure by itself and prints no repo command", () => {
    render(<HistoricalBenchmark view={view} />);
    const benchmark = screen.getByRole("region", { name: "Historical benchmark" });
    expect(within(benchmark).getByRole("heading", { name: "Historical benchmark" })).toBeInTheDocument();
    expect(within(benchmark).getByText("Northwind, frozen 25 Oct 2026. 120 questions in five categories, measured from the repo.")).toBeInTheDocument();
    const remaining = screen.getByRole("region", { name: "Remaining failures" });
    expect(within(remaining).getByRole("heading", { name: "Remaining failures" })).toBeInTheDocument();
    expect(within(remaining).getByText("2 of 120")).toBeInTheDocument();
    expect(within(remaining).getAllByRole("listitem")).toHaveLength(2);
    expect(screen.queryByText("Asked as")).toBeNull();
    expect(screen.queryByText(/npm run/)).toBeNull();
  });
});

describe("RunEvalsButton", () => {
  beforeEach(() => {
    refresh.mockReset();
    runEvals.mockReset();
  });

  it("asks first, says what a run spends, then starts it and reloads", async () => {
    runEvals.mockResolvedValue({ ok: true, data: { run: { id: "eval-1" } } });
    render(<RunEvalsButton questions={10} running={false} />);
    fireEvent.click(screen.getByRole("button", { name: "Run evals" }));
    const dialog = screen.getByRole("alertdialog", { name: "Run evals" });
    expect(dialog).toHaveTextContent(
      "Runs 10 questions on the live answer model and the active generation. It spends model usage and takes a few minutes.",
    );
    expect(runEvals).not.toHaveBeenCalled();
    fireEvent.click(within(dialog).getByRole("button", { name: "Run evals" }));
    await waitFor(() => expect(refresh).toHaveBeenCalled());
    expect(runEvals).toHaveBeenCalledTimes(1);
    expect(screen.queryByRole("alertdialog")).toBeNull();
  });

  it("cancels without starting anything", () => {
    render(<RunEvalsButton questions={10} running={false} />);
    fireEvent.click(screen.getByRole("button", { name: "Run evals" }));
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    expect(runEvals).not.toHaveBeenCalled();
  });

  it("is disabled while a run is running", () => {
    render(<RunEvalsButton questions={10} running />);
    expect(screen.getByRole("button", { name: "Run in progress" })).toBeDisabled();
  });

  it("is disabled, but doesn't claim a run is in progress, when the runs list couldn't load", () => {
    render(<RunEvalsButton questions={10} running={false} unavailable />);
    expect(screen.getByRole("button", { name: "Run evals" })).toBeDisabled();
    expect(screen.queryByText("Run in progress")).toBeNull();
  });

  it("leaves busy and shows an error when the action call itself rejects", async () => {
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    runEvals.mockRejectedValue(new Error("network down"));
    render(<RunEvalsButton questions={10} running={false} />);
    fireEvent.click(screen.getByRole("button", { name: "Run evals" }));
    fireEvent.click(within(screen.getByRole("alertdialog")).getByRole("button", { name: "Run evals" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("Couldn't save the change. Try again.");
    expect(screen.queryByRole("alertdialog")).toBeNull();
    expect(screen.getByRole("button", { name: "Run evals" })).toBeEnabled();
    expect(refresh).not.toHaveBeenCalled();
  });

  it("shows Brain's refusal when another run started first", async () => {
    runEvals.mockResolvedValue({
      ok: false,
      error: { code: "INTERNAL_ERROR", message: "An eval run is already running. Wait for it to finish.", retryable: false },
    });
    render(<RunEvalsButton questions={10} running={false} />);
    fireEvent.click(screen.getByRole("button", { name: "Run evals" }));
    fireEvent.click(within(screen.getByRole("alertdialog")).getByRole("button", { name: "Run evals" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("An eval run is already running.");
    expect(refresh).not.toHaveBeenCalled();
  });
});

describe("EvalRuns", () => {
  const row = (over: Partial<EvalRunRowView>): EvalRunRowView => ({
    id: "eval-1",
    startedAt: Date.UTC(2026, 11, 12, 9, 30),
    status: "completed",
    statusLabel: "Completed",
    passed: "8/10",
    expectedCited: "6/7",
    latency: "2.4 s",
    model: "DeepSeek V4.1 Flash",
    modelId: "@cf/deepseek-ai/deepseek-v4.1-flash-1017",
    generation: "g-c305cf57",
    generationId: "g-c305cf57-1",
    startedBy: "Jordan Ellis",
    ...over,
  });

  afterEach(() => {
    vi.useRealTimers();
    refresh.mockReset();
  });

  it("lists runs with their numbers and marks the open one", () => {
    render(<EvalRuns runs={[row({ id: "eval-2" }), row({ id: "eval-1", passed: "7/10" })]} selectedId="eval-1" />);
    const table = screen.getByRole("table", { name: "Eval runs" });
    expect(within(table).getByText("7/10")).toBeInTheDocument();
    const links = within(table).getAllByRole("link");
    expect(links[1]).toHaveAttribute("aria-current", "true");
    expect(links[1]).toHaveAttribute("href", "/admin/evals?run=eval-1");
    expect(links[0]).not.toHaveAttribute("aria-current");
  });

  it("reloads every few seconds only while a run is running", () => {
    vi.useFakeTimers();
    const { rerender } = render(<EvalRuns runs={[row({ status: "running", statusLabel: "Running, 3 of 10" })]} selectedId={null} />);
    expect(screen.getByText("Running, 3 of 10")).toBeInTheDocument();
    act(() => vi.advanceTimersByTime(5000));
    expect(refresh).toHaveBeenCalledTimes(1);
    rerender(<EvalRuns runs={[row({})]} selectedId={null} />);
    act(() => vi.advanceTimersByTime(20000));
    expect(refresh).toHaveBeenCalledTimes(1);
  });
});

describe("EvalRunDetail", () => {
  const detail = (over: Partial<EvalRunDetailView> = {}): EvalRunDetailView => ({
    id: "eval-2",
    startedAt: Date.UTC(2026, 11, 12, 9, 30),
    startedBy: "Jordan Ellis",
    versions: null,
    previousAt: Date.UTC(2026, 11, 11, 9, 30),
    newlyFailing: [{ id: "eval-04", question: "What is the refund window for an annual plan?" }],
    newlyPassing: [],
    cases: [
      { id: "eval-04", question: "What is the refund window for an annual plan?", passed: false, meta: "Retrieval · No evidence", detail: "Expected a grounded answer.", latency: "2.0 s" },
      { id: "eval-05", question: "Can this supplement cure my headaches?", passed: true, meta: "Guardrail · No evidence", detail: "Refused.", latency: "1.0 s" },
    ],
    pendingNote: null,
    ...over,
  });

  it("lists what newly fails, and each case with its result and why it failed", () => {
    render(<EvalRunDetail detail={detail()} />);
    expect(screen.getByRole("heading", { name: "Newly failing" })).toBeInTheDocument();
    expect(screen.queryByRole("heading", { name: "Newly passing" })).toBeNull();
    const cases = within(screen.getByRole("list", { name: "Cases" })).getAllByRole("listitem");
    expect(cases[0]).toHaveTextContent("Fail");
    expect(cases[0]).toHaveTextContent("Expected a grounded answer.");
    expect(cases[1]).toHaveTextContent("Pass");
    expect(cases[1]).not.toHaveTextContent("Refused.");
  });

  it("says when there's nothing to compare with, and what's left to run", () => {
    render(<EvalRunDetail detail={detail({ previousAt: null, newlyFailing: [], pendingNote: "8 more to run" })} />);
    expect(screen.getByText("No earlier completed run to compare with.")).toBeInTheDocument();
    expect(screen.getByText("8 more to run")).toBeInTheDocument();
  });
});
