import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { EvalCaseView, EvalRunDetailView, EvalRunRowView, EvalsPageView } from "@/app/(app)/admin/evals/mappers";
import type { EvalFailureView } from "@/lib/contracts/admin-insights-view";

const refresh = vi.fn();
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh, push: vi.fn() }) }));
const runEvals = vi.fn();
vi.mock("@/app/eval-actions", () => ({ runEvalsAction: () => runEvals() }));

import { CategoryBars } from "./category-bars";
import { EvalRuns } from "./eval-runs";
import { HistoricalBenchmark } from "./evals-view";
import { ModelChip } from "./model-chip";
import { RunEvalsButton } from "./run-evals-button";
import { FailuresList } from "./failures-list";
import { RunReport } from "./run-report";
import { RunStatus } from "./run-status";
import { RunsChart } from "./runs-chart";

const failure = (id: string): EvalFailureView => ({
  id,
  category: "Factual",
  question: "What is ERR-7702?",
  askedAs: "support_agent",
  reason: "Didn't cite Refund Policy, which the answer also needed.",
  expected: [{ document: "Core Error Code Reference", section: "Billing errors" }],
  note: "Exact token.",
});

describe("RunsChart", () => {
  const runs = [
    { id: "1", name: "Baseline", passed: 77, total: 107 },
    { id: "2", name: "Pass 1", passed: 95, total: 120 },
    { id: "3", name: "Latest", passed: 118, total: 120 },
  ];
  it("draws one column per run, scored and named, inks only the latest and describes the trend", () => {
    render(<RunsChart runs={runs} />);
    const chart = screen.getByRole("list", { name: "Pass rate by run, from 77 of 107 at Baseline to 118 of 120 at Latest" });
    const columns = within(chart).getAllByRole("listitem");
    expect(columns).toHaveLength(3);
    expect(columns[0]).toHaveTextContent("77/107");
    expect(columns[0]).toHaveTextContent("77 of 107 passed (72%), Baseline");
    expect(columns.map((c) => c.querySelector("[data-current]") !== null)).toEqual([false, false, true]);
  });

  it("draws each height as a true share of 100%, so a small gain never looks like a leap", () => {
    const { container } = render(<RunsChart runs={[...runs, { id: "4", name: "Empty", passed: 0, total: 0 }]} />);
    const heights = [...container.querySelectorAll<HTMLElement>("[data-slot=column-fill]")].map((c) => Math.round(parseFloat(c.style.height)));
    expect(heights).toEqual([72, 79, 98, 0]);
  });

  it("draws nothing without runs", () => {
    const { container } = render(<RunsChart runs={[]} />);
    expect(container).toBeEmptyDOMElement();
  });
});

describe("CategoryBars", () => {
  it("shows passed/total and a zero-total category as empty", () => {
    render(<CategoryBars categories={[{ id: "a", name: "Factual", passed: 69, total: 70 }, { id: "b", name: "Empty", passed: 0, total: 0 }]} />);
    expect(screen.getByText("69/70")).toHaveClass("text-foreground");
    expect(screen.getByText("0/0")).toBeInTheDocument();
  });

  it("puts the weakest category first", () => {
    render(<CategoryBars categories={[{ id: "a", name: "Factual", passed: 70, total: 70 }, { id: "b", name: "Multi-hop", passed: 9, total: 10 }]} />);
    expect(screen.getAllByRole("listitem").map((item) => item.textContent)).toEqual(["Multi-hop9/10", "Factual70/70"]);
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
  it("says why each one failed without opening it, and what a refusal question expected", () => {
    render(<FailuresList failures={[{ ...failure("q071"), expected: [] }]} />);
    expect(screen.getByRole("button", { name: /q071/ })).toHaveTextContent("Didn't cite Refund Policy, which the answer also needed.");
    fireEvent.click(screen.getByRole("button", { name: /q071/ }));
    expect(screen.getByText("To say there isn't enough evidence")).toBeInTheDocument();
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
    metrics: [{ id: "acl", label: "ACL leaks", value: "0", tone: "success", note: "Restricted documents shown" }],
    failures: [failure("q093"), failure("q071")],
    failureCount: 2,
    total: 120,
  };
  it("labels the frozen campaign as history, opens no failure by itself and prints no repo command", () => {
    render(<HistoricalBenchmark view={view} />);
    const benchmark = screen.getByRole("region", { name: "Historical benchmark" });
    expect(within(benchmark).getByRole("heading", { name: "Historical benchmark" })).toBeInTheDocument();
    expect(within(benchmark).getByText("Northwind, frozen 25 Oct 2026. 120 questions in five categories, measured from the repo.")).toBeInTheDocument();
    expect(within(benchmark).getByText("0")).toHaveClass("text-success", "font-mono");
    expect(within(benchmark).getByText("Restricted documents shown")).toBeInTheDocument();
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
    done: 10,
    total: 10,
    passed: "8/10",
    percent: 80,
    change: null,
    expectedCited: "6/7",
    latency: "2.4 s",
    model: "DeepSeek V4.1 Flash",
    generation: "g-c305cf57",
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

  it("names each link by its date and who started it, and shows a drop against the run before", () => {
    render(<EvalRuns runs={[row({ change: { text: "\u22122", worse: true } }), row({ id: "eval-0" })]} selectedId="eval-1" />);
    expect(screen.getAllByRole("link")[0]).toHaveAccessibleName(/^12 Dec, .+, started by Jordan Ellis$/);
    expect(screen.getByText("\u22122")).toHaveClass("text-destructive");
  });

  it("shows the newest six runs and the open one until asked for all", () => {
    const runs = Array.from({ length: 9 }, (_, i) => row({ id: `eval-${i}` }));
    render(<EvalRuns runs={runs} selectedId="eval-8" />);
    expect(screen.getAllByRole("link")).toHaveLength(7);
    expect(screen.getAllByRole("link")[6]).toHaveAttribute("aria-current", "true");
    fireEvent.click(screen.getByRole("button", { name: "Show all 9 runs" }));
    expect(screen.getAllByRole("link")).toHaveLength(9);
    expect(screen.queryByRole("button", { name: /Show all/ })).toBeNull();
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

describe("RunStatus", () => {
  const row: EvalRunRowView = {
    id: "eval-9", startedAt: 0, status: "running", statusLabel: "Running, 3 of 10", done: 3, total: 10, passed: "2/3", percent: 66,
    change: null, expectedCited: "-", latency: "-", model: "-", generation: "-", startedBy: "Jordan Ellis",
  };

  it("shows a running run's progress and a way to its answers so far", () => {
    render(<RunStatus open={false} run={row} />);
    const strip = screen.getByRole("region", { name: "Run in progress" });
    expect(strip).toHaveTextContent("3 of 10 questions answered");
    expect(within(strip).getByRole("progressbar", { name: "Eval run progress" })).toHaveAttribute("aria-valuetext", "3 of 10");
    expect(within(strip).getByRole("link", { name: "See answers so far" })).toHaveAttribute("href", "/admin/evals?run=eval-9");
  });

  it("says when the newest run stopped early, and offers no link to answers it doesn't have or the page already shows", () => {
    const { rerender } = render(<RunStatus open={false} run={{ ...row, status: "interrupted", done: 0 }} />);
    expect(screen.getByRole("region", { name: "Interrupted run" })).toHaveTextContent("stopped after 0 of 10 questions. Run evals again for a full result.");
    expect(screen.queryByRole("link")).toBeNull();
    rerender(<RunStatus open run={row} />);
    expect(screen.queryByRole("link")).toBeNull();
  });

  it("stays out of the way once the newest run finished", () => {
    const { container } = render(<RunStatus open={false} run={{ ...row, status: "completed" }} />);
    expect(container).toBeEmptyDOMElement();
  });
});

describe("RunReport", () => {
  const item = (id: string, over: Partial<EvalCaseView> = {}): EvalCaseView => ({
    id, question: `Question ${id}`, meta: "Grounding · Answered", reason: null, error: null, flipped: false, latency: "1.0 s", ...over,
  });
  const detail = (over: Partial<EvalRunDetailView> = {}): EvalRunDetailView => ({
    id: "eval-2",
    status: "completed",
    startedAt: Date.UTC(2026, 11, 12, 9, 30),
    startedBy: "Jordan Ellis",
    headline: "8 of 10 passed",
    change: { text: "1 newly failing since the run of", tone: "danger", previousAt: Date.UTC(2026, 11, 11, 9, 30) },
    differences: "The model changed between them.",
    expectedCited: { value: "6 of 7", note: "Was 7 of 7" },
    latency: { value: "2.4 s", note: null },
    model: "DeepSeek V4.1 Flash",
    modelId: "@cf/deepseek-ai/deepseek-v4.1-flash-1017",
    generation: "g-c305cf57",
    generationId: "g-c305cf57-1",
    versions: null,
    failed: [item("eval-04", { reason: "Found no evidence to answer from.", flipped: true })],
    newlyPassing: [],
    passed: [item("eval-05")],
    pendingNote: null,
    ...over,
  });
  const history = [
    { id: "eval-1", startedAt: Date.UTC(2026, 11, 11, 9, 30), percent: 90, value: "9 of 10 passed" },
    { id: "eval-2", startedAt: Date.UTC(2026, 11, 12, 9, 30), percent: 80, value: "8 of 10 passed" },
  ];

  it("leads with the score, what changed and what else differed", () => {
    render(<RunReport detail={detail()} history={history} latest />);
    const report = screen.getByRole("region", { name: "Run detail" });
    expect(within(report).getByRole("heading", { level: 2 })).toHaveTextContent("8 of 10 passed");
    expect(report).toHaveTextContent(/1 newly failing since the run of 11 Dec/);
    expect(report).toHaveTextContent("The model changed between them.");
    expect(report).toHaveTextContent("Was 7 of 7");
    expect(within(report).queryByRole("link", { name: "Show the latest run" })).toBeNull();
  });

  it("shows failures with their reasons, and the rest once asked for", () => {
    render(<RunReport detail={detail()} history={[]} latest />);
    const failed = screen.getByRole("list", { name: "Failed" });
    expect(failed).toHaveTextContent("Newly failing");
    expect(failed).toHaveTextContent("Found no evidence to answer from.");
    expect(screen.queryByText("Question eval-05")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Passed 1" }));
    expect(within(screen.getByRole("list", { name: "Passed" })).getByText("Question eval-05")).toBeInTheDocument();
  });

  it("names what newly passes without opening anything", () => {
    render(<RunReport detail={detail({ failed: [], newlyPassing: [item("eval-07", { flipped: true })] })} history={[]} latest />);
    expect(screen.queryByRole("list", { name: "Failed" })).toBeNull();
    expect(within(screen.getByRole("list", { name: "Newly passing" })).getByText("Question eval-07")).toBeInTheDocument();
  });

  it("opens a run from its column, and leads back to the latest from an earlier one", async () => {
    render(<RunReport detail={detail({ id: "eval-1" })} history={history} latest={false} />);
    const chart = screen.getByRole("list", { name: "Questions passed in each completed run, oldest first" });
    const links = within(chart).getAllByRole("link");
    expect(links[0]).toHaveAttribute("aria-current", "true");
    expect(links[1]).toHaveAttribute("href", "/admin/evals?run=eval-2");
    expect(links[1]).toHaveAccessibleName(/^8 of 10 passed, 12 Dec/);
    fireEvent.focus(links[1]);
    expect(await screen.findByRole("tooltip")).toHaveTextContent("8 of 10 passed");
    expect(screen.getByRole("link", { name: "Show the latest run" })).toHaveAttribute("href", "/admin/evals");
  });

  it("says when there's nothing to compare with, and what's left to run", () => {
    render(<RunReport detail={detail({ change: null, differences: null, pendingNote: "8 more to run" })} history={[]} latest={false} />);
    expect(screen.getByText("No earlier completed run to compare with.")).toBeInTheDocument();
    expect(screen.getByText("8 more to run")).toBeInTheDocument();
  });
});
