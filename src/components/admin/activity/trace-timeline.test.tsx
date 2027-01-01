import { fireEvent, render, screen, within } from "@testing-library/react";
import { describe, expect, it } from "vitest";

import { focusAs } from "@/test/focus";
import { hover } from "@/test/hover";
import type { TraceStepView } from "@/lib/contracts/admin-insights-view";

import { SEARCH_CAPPED_WORDS, TURN_REASONS } from "@/lib/turn-reasons";
import { TraceTimeline } from "./trace-timeline";

const GEN = "g-55d7d6cf-ace5-4784-ba6f-c6c03adb8556";
const steps: TraceStepView[] = [
  { step: "rewrite", detail: "queryTokens: 6", duration: "-" },
  {
    step: "retrieve",
    detail: `mode: hybrid · generation: ${GEN} · shared: 35 · candidates: 7 · searches: 3`,
    duration: "14000 ms",
  },
  { step: "rerank", detail: "floor: 0.05 · score1: 0.064 · wobble: 3", duration: "-" },
  {
    step: "generate",
    detail: "model: @cf/deepseek-ai/deepseek-v4.1-flash-1214 · citations: 0 · toolProposals: 0",
    duration: "43200 ms",
  },
  { step: "result", detail: "answerType: insufficient_evidence", duration: "-" },
];

function open(name: RegExp) {
  fireEvent.click(screen.getByRole("button", { name }));
}

describe("TraceTimeline", () => {
  it("leads each step with its name and headline, and keeps the other details one click away", () => {
    render(<TraceTimeline steps={steps} />);
    for (const name of ["Rewrite question", "Search", "Rerank", "Write answer", "Result"]) {
      expect(screen.getByText(name)).toBeInTheDocument();
    }
    for (const headline of ["6 words in the search", "7 candidates", "Top score 0.064", "0 citations", "No evidence"]) {
      expect(screen.getByText(headline)).toBeInTheDocument();
    }
    expect(screen.queryByText("Hybrid")).toBeNull();
    open(/^Search/);
    open(/^Rerank/);
    open(/^Write answer/);
    for (const chip of [
      "Hybrid",
      "3 searches",
      "35 shared documents",
      "Floor 0.05",
      "0 ticket proposals",
    ]) {
      expect(screen.getByText(chip)).toBeInTheDocument();
    }
    expect(screen.queryByText(/queryTokens|toolProposals|score1/)).toBeNull();
  });

  it("says that a file of the person's own was read, and no more", () => {
    render(<TraceTimeline steps={[{ step: "generate", detail: "citations: 1 · ownFile: true", duration: "900 ms" }]} />);
    open(/^Writ|^Answer|^Generat/);
    expect(screen.getByText("Also read a file of the person's own")).toBeInTheDocument();
  });

  it("says which provider ran the model, and which one took over", () => {
    render(<TraceTimeline steps={[{ step: "generate", detail: "citations: 1 · provider: DeepInfra/Together", duration: "900 ms" }]} />);
    open(/^Writ|^Answer|^Generat/);
    expect(screen.getByText("Ran on DeepInfra, then Together")).toBeInTheDocument();
  });

  it("opens a step from its line and says so", () => {
    render(<TraceTimeline steps={steps} />);
    const search = screen.getByRole("button", { name: /^Search/ });
    expect(search).toHaveAttribute("aria-expanded", "false");
    fireEvent.click(search);
    expect(search).toHaveAttribute("aria-expanded", "true");
    // A step with nothing more to show is a plain line, not a button.
    expect(screen.queryByRole("button", { name: /^Rewrite question/ })).toBeNull();
  });

  it("shortens the generation and the model, keeping the raw ids in tooltips", async () => {
    render(<TraceTimeline steps={steps} />);
    open(/^Search/);
    open(/^Write answer/);
    hover(() => screen.getByText("g-55d7d6cf"));
    expect(await screen.findByRole("tooltip")).toHaveTextContent(GEN);
    fireEvent.keyDown(document, { key: "Escape" });
    hover(() => screen.getByText("DeepSeek V4.1 Flash"));
    expect(await screen.findByRole("tooltip")).toHaveTextContent("@cf/deepseek-ai/deepseek-v4.1-flash-1214");
  });

  it("lets Tab reach a chip that says more than it shows, and reads that out", async () => {
    render(<TraceTimeline steps={steps} />);
    open(/^Search/);
    open(/^Rerank/);
    const chip = screen.getByRole("button", { name: "g-55d7d6cf" });
    expect(chip).toHaveClass("ub-ring");
    expect(chip.tabIndex).toBe(0);
    focusAs("keyboard", chip);
    expect(await screen.findByRole("tooltip")).toHaveTextContent(GEN);
    expect(chip).toHaveAccessibleDescription(GEN);
    // A chip that shows all it has to say is text, not a stop on the way.
    expect(screen.queryByRole("button", { name: "Hybrid" })).toBeNull();
  });

  it("formats durations in seconds on the step's line", () => {
    render(<TraceTimeline steps={steps} />);
    expect(screen.getByRole("button", { name: /^Search.*14\.0 s$/ })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /^Write answer.*43\.2 s$/ })).toBeInTheDocument();
    expect(screen.queryByText("instant")).toBeNull();
  });

  it("says instant only for a measured 0 ms", () => {
    render(<TraceTimeline steps={[{ step: "rerank", detail: "floor: 0.05", duration: "0 ms" }]} />);
    expect(screen.getByText("instant")).toBeInTheDocument();
  });

  it("is a list of trace steps, one per step", () => {
    render(<TraceTimeline steps={steps} />);
    const list = screen.getByRole("list");
    expect(list).toHaveAttribute("data-slot", "trace");
    expect(screen.getAllByRole("listitem")).toHaveLength(5);
    expect(screen.getAllByRole("listitem")[1]).toHaveAttribute("data-slot", "trace-collapsible");
  });

  it("nests a ticket and its approval under Write answer, open from the start", () => {
    render(
      <TraceTimeline
        steps={[
          ...steps.slice(0, 4),
          { step: "tool call", detail: "tool: create_ticket", duration: "-" },
          { step: "approval", detail: "state: pending", duration: "-" },
          steps[4],
        ]}
      />,
    );
    const answer = screen.getByRole("button", { name: /^Write answer/ });
    expect(answer).toHaveAttribute("aria-expanded", "true");
    const top = screen.getAllByRole("list")[0];
    expect(within(top).getAllByRole("listitem").filter((item) => item.parentElement === top)).toHaveLength(5);
    const nested = screen.getAllByRole("list")[1];
    expect(within(nested).getByText("Proposal")).toBeInTheDocument();
    expect(within(nested).getByText("Create ticket")).toBeInTheDocument();
    expect(within(nested).getByText("Waiting for approval")).toBeInTheDocument();
  });

  it("names each approval status and each refusal result in words", () => {
    for (const [state, label] of [["approved", "Approved"], ["rejected", "Denied"], ["expired", "Expired"]]) {
      const { unmount } = render(<TraceTimeline steps={[{ step: "approval", detail: `state: ${state}`, duration: "-" }]} />);
      expect(screen.getByText(label)).toBeInTheDocument();
      unmount();
    }
    for (const [type, label] of [["invalid_citation", "Invalid citation"], ["must_retrieve", "Needed a search"]]) {
      const { unmount } = render(<TraceTimeline steps={[{ step: "result", detail: `answerType: ${type}`, duration: "-" }]} />);
      expect(screen.getByText(label)).toBeInTheDocument();
      unmount();
    }
  });

  it("renders the result as an outcome and keeps unknown keys as humanized chips", () => {
    render(<TraceTimeline steps={steps} />);
    expect(screen.getByText("No evidence")).toBeInTheDocument();
    open(/^Rerank/);
    expect(screen.getByText("Wobble 3")).toBeInTheDocument();
  });

  it("shows the turn latency as the total, never a sum, and nothing when missing", () => {
    const { rerender } = render(<TraceTimeline steps={steps} total="43.2 s" />);
    expect(screen.getByText("43.2 s total")).toBeInTheDocument();
    expect(screen.queryByText(/57/)).toBeNull();
    rerender(<TraceTimeline steps={steps} total="-" />);
    expect(screen.queryByText(/total/)).toBeNull();
  });

  it("lists several rerank scores in its headline, in rank order, without raw keys", () => {
    render(
      <TraceTimeline
        steps={[{ step: "rerank", detail: "floor: 0.05 · score1: 0.999 · score2: 0.98 · score3: 0.835", duration: "-" }]}
      />,
    );
    expect(screen.getByText("Top scores 0.999 · 0.98 · 0.835")).toBeTruthy();
    expect(screen.queryByText(/Score2|Score3|score2/)).toBeNull();
  });

  it("keeps an unknown step and a bare dash detail", () => {
    render(<TraceTimeline steps={[{ step: "new_step", detail: "-", duration: "-" }]} />);
    expect(screen.getByText("New step")).toBeInTheDocument();
  });

  it.each(Object.entries(TURN_REASONS))("says in plain words why, for %s, without opening anything", (reason, words) => {
    render(<TraceTimeline steps={[{ step: "result", detail: `answerType: unavailable · reason: ${reason}`, duration: "-" }]} />);
    expect(screen.getByText(words)).toBeInTheDocument();
    expect(screen.queryByText(new RegExp(`reason|[a-z]_[a-z]`, "iu"))).not.toBeInTheDocument();
  });

  it("adds that the search limit was reached", () => {
    render(<TraceTimeline steps={[{ step: "result", detail: "answerType: grounded · capped: true", duration: "-" }]} />);
    expect(screen.getByText(SEARCH_CAPPED_WORDS)).toBeInTheDocument();
  });
});
