import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { EvalCaseView, EvalRunDetailView, EvalRunRowView } from "@/app/(app)/admin/evals/mappers";

const refresh = vi.fn();
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh, push: vi.fn() }) }));
const runEvals = vi.fn();
vi.mock("@/app/eval-actions", () => ({ runEvalsAction: () => runEvals() }));

import { CategoryBars } from "./category-bars";
import { EvalRuns } from "./eval-runs";
import { FullCheck } from "./full-check";
import { RunEvalsButton } from "./run-evals-button";
import { RunReport } from "./run-report";
import { RunStatus } from "./run-status";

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

describe("FullCheck", () => {
  it("is the page's answer until there's a run, and says what its score measures", () => {
    const { rerender } = render(<FullCheck lead />);
    const panel = screen.getByRole("region", { name: "Full check" });
    expect(within(panel).getByRole("heading", { level: 2 })).toHaveTextContent("116 of 120 test questions right");
    expect(panel).toHaveTextContent("31 Dec 2026 · DeepSeek V4.1 Flash");
    expect(panel).toHaveTextContent(/Right means the answer stated the facts and cited a document for each.+asked as 15 people with different access.+answer key changed on 29 Dec 2026/);
    expect(within(panel).getAllByRole("listitem")).toHaveLength(8);

    // Under a run it's the reference, so the run's own score keeps the headline.
    rerender(<FullCheck />);
    expect(within(panel).getByRole("heading", { level: 2 })).toHaveTextContent("Full check");
    expect(panel).toHaveTextContent("116 of 120 test questions right");
  });
});

describe("RunEvalsButton", () => {
  beforeEach(() => {
    refresh.mockReset();
    runEvals.mockReset();
  });

  it("asks first, says what a run spends, then starts it and reloads", async () => {
    runEvals.mockResolvedValue({ ok: true, data: { run: { id: "eval-1" } } });
    render(<RunEvalsButton questions={99} running={false} />);
    fireEvent.click(screen.getByRole("button", { name: "Run evals" }));
    const dialog = screen.getByRole("alertdialog", { name: "Run evals" });
    expect(dialog).toHaveTextContent(
      "Asks 99 of the 120 test questions on the live model, with your access. It takes about 40 minutes and costs about $0.20. You can leave the page. There are 3 runs a day for all admins. Left out: 15 that check people are refused what they can't read, which have to be asked as those people, and 6 about documents that aren't in the library or that you can't read.",
    );
    expect(runEvals).not.toHaveBeenCalled();
    fireEvent.click(within(dialog).getByRole("button", { name: "Run evals" }));
    await waitFor(() => expect(refresh).toHaveBeenCalled());
    expect(runEvals).toHaveBeenCalledTimes(1);
    expect(screen.queryByRole("alertdialog")).toBeNull();
  });

  it("explains why there's nothing to run, with no way to start it, for an admin who can read none of the documents", () => {
    render(<RunEvalsButton questions={0} running={false} />);
    fireEvent.click(screen.getByRole("button", { name: "Run evals" }));
    const dialog = screen.getByRole("alertdialog", { name: "Run evals" });
    expect(dialog).toHaveTextContent("The test questions need documents that aren't in the library or that you can't read, so there's nothing to ask.");
    expect(within(dialog).queryByRole("button", { name: "Run evals" })).toBeNull();
  });

  it("cancels without starting anything", () => {
    render(<RunEvalsButton questions={99} running={false} />);
    fireEvent.click(screen.getByRole("button", { name: "Run evals" }));
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    expect(runEvals).not.toHaveBeenCalled();
  });

  it("is disabled while a run is running", () => {
    render(<RunEvalsButton questions={99} running />);
    expect(screen.getByRole("button", { name: "Run in progress" })).toBeDisabled();
  });

  it("is disabled, but doesn't claim a run is in progress, when the runs list couldn't load", () => {
    render(<RunEvalsButton questions={99} running={false} unavailable />);
    expect(screen.getByRole("button", { name: "Run evals" })).toBeDisabled();
    expect(screen.queryByText("Run in progress")).toBeNull();
  });

  it("leaves busy and shows an error when the action call itself rejects", async () => {
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    runEvals.mockRejectedValue(new Error("network down"));
    render(<RunEvalsButton questions={99} running={false} />);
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
    render(<RunEvalsButton questions={99} running={false} />);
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
    unchecked: null,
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

  it("still says a run with unchecked questions completed", () => {
    render(<EvalRuns runs={[row({ unchecked: "2 unchecked" })]} selectedId={null} />);
    const table = screen.getByRole("table", { name: "Eval runs" });
    expect(within(table).getByText("2 unchecked")).toBeInTheDocument();
    expect(within(table).getByText("Completed")).toHaveClass("sr-only");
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

  it("reloads now and then only while a run is running", () => {
    vi.useFakeTimers();
    const { rerender } = render(<EvalRuns runs={[row({ status: "running", statusLabel: "Running, 3 of 10" })]} selectedId={null} />);
    expect(screen.getByText("Running, 3 of 10")).toBeInTheDocument();
    act(() => vi.advanceTimersByTime(15_000));
    expect(refresh).toHaveBeenCalledTimes(1);
    rerender(<EvalRuns runs={[row({})]} selectedId={null} />);
    act(() => vi.advanceTimersByTime(60_000));
    expect(refresh).toHaveBeenCalledTimes(1);
  });
});

describe("RunStatus", () => {
  const row: EvalRunRowView = {
    id: "eval-9", startedAt: 0, status: "running", statusLabel: "Running, 3 of 10", done: 3, total: 10, passed: "2/3", percent: 66, unchecked: null,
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
    expect(screen.getByRole("region", { name: "Interrupted run" })).toHaveTextContent("stopped after 0 of 10 questions. It stops if the library, the app or Jordan Ellis's access changes, if today's questions run out or if it gets stuck. Run evals again for a full result.");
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
    id, question: `Question ${id}`, meta: "One document · Answered", reason: null, flipped: false, latency: "1.0 s", ...over,
  });
  const detail = (over: Partial<EvalRunDetailView> = {}): EvalRunDetailView => ({
    id: "eval-2",
    status: "completed",
    startedAt: Date.UTC(2026, 11, 12, 9, 30),
    startedBy: "Jordan Ellis",
    headline: "8 of 10 passed",
    scope: "10 of the 120 test questions, asked with Jordan Ellis's access.",
    fullCheck: "9 of 10",
    change: { text: "1 newly failing since the run of", tone: "danger", previousAt: Date.UTC(2026, 11, 11, 9, 30) },
    differences: "The model changed between them.",
    expectedCited: { value: "6 of 7", note: "Was 7 of 7" },
    latency: { value: "2.4 s", note: null },
    model: "DeepSeek V4.1 Flash",
    modelId: "@cf/deepseek-ai/deepseek-v4.1-flash-1214",
    generation: "g-c305cf57",
    generationId: "g-c305cf57-1",
    failed: [item("eval-04", { reason: "Found no evidence to answer from.", flipped: true })],
    newlyPassing: [],
    unchecked: [],
    passed: [item("eval-05")],
    pendingNote: null,
    hidden: null,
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
    expect(report).toHaveTextContent("10 of the 120 test questions, asked with Jordan Ellis's access.");
    expect(report).toHaveTextContent("Full check scored9 of 10Same questions, 31 Dec 2026");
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

  it("lists what couldn't be checked apart from the failures", () => {
    render(<RunReport detail={detail({ unchecked: [item("eval-06", { reason: "A model call or a search failed, so this question wasn't scored." })] })} history={[]} latest />);
    const unchecked = screen.getByRole("list", { name: "Couldn't be checked" });
    expect(within(unchecked).getByText("Question eval-06")).toBeInTheDocument();
    expect(within(unchecked).queryByText("Failed")).not.toBeInTheDocument();
    expect(within(screen.getByRole("list", { name: "Failed" })).queryByText("Question eval-06")).not.toBeInTheDocument();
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
    render(<RunReport detail={detail({ change: null, differences: null, fullCheck: null, pendingNote: "8 more to run" })} history={[]} latest={false} />);
    expect(screen.getByText("No earlier run asked the same questions with the same answer key.")).toBeInTheDocument();
    expect(screen.getByText("8 more to run")).toBeInTheDocument();
    expect(screen.queryByText("Full check scored")).toBeNull();
  });

  it("claims nothing about earlier runs until it's complete, and ends with its hidden questions", () => {
    render(<RunReport detail={detail({ status: "running", change: null, hidden: "6 questions hidden, 5 passed" })} history={[]} latest={false} />);
    expect(screen.queryByText("No earlier run asked the same questions with the same answer key.")).toBeNull();
    expect(screen.getByText("6 questions hidden, 5 passed")).toBeInTheDocument();
  });
});
