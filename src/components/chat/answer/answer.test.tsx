import { act, fireEvent, render, screen, within } from "@testing-library/react";
import { useState, type ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { ShellContext, type ShellContextValue } from "@/components/shell/shell-context";
import type { ApprovalCardView, FeedbackReason, FeedbackValue } from "@/lib/contracts/chat-view";

import { CitationLinkProvider } from "../evidence/citation-link";
import { AnswerActions, COPIED_MS } from "./answer-actions";
import { AnswerText } from "./answer-text";
import { ApprovalCard } from "./approval-card";
import { EmptyState } from "./empty-state";
import { ErrorAlert } from "./error-alert";
import { NoEvidence } from "./no-evidence";
import { MAX_STEPS } from "../reveal";
import { RestrictedNote } from "./restricted-note";
import { SourceChanged } from "./source-changed";
import { SourcesRow } from "./sources-row";
import { stepsSummary } from "./steps-line";
import { StatusLine } from "./status-line";
import { EMPTY_LIVE_TURN, type LiveTurn } from "../live-turn";
import { UserBubble } from "./user-bubble";
import { ViewAsBanner } from "./view-as-banner";

describe("AnswerText", () => {
  it("places chips at validated [n] markers and drops unvalidated ones", () => {
    render(
      <CitationLinkProvider>
        <AnswerText paragraphs={[{ text: "Sixteen weeks [1]. Six months [2]. Bogus [9].", citations: [1, 2] }]} />
      </CitationLinkProvider>,
    );
    expect(screen.getAllByRole("button")).toHaveLength(2);
    expect(screen.queryByRole("button", { name: "Citation 9" })).not.toBeInTheDocument();
    expect(screen.queryByText(/\[9\]/)).not.toBeInTheDocument();
    expect(screen.getByText(/Bogus/)).toBeInTheDocument();
  });

  it("keeps each chip and the space before it in one box that never wraps, and leaves the words as they were", () => {
    const { container } = render(
      <AnswerText paragraphs={[{ text: "You get sixteen weeks [1]. **Apply early**[2].", citations: [1, 2] }]} />,
    );
    expect([...container.querySelectorAll(".ub-cite-join")].map((join) => join.textContent)).toEqual([" 1", "2"]);
    expect(container.querySelector("p")?.textContent).toBe("You get sixteen weeks 1. Apply early2.");
  });

  it.each([
    ["**word [1]** and", "strong", "word", "word1 and"],
    ["**word [1] [2]**, and", "strong", "word", "word12, and"],
    ["**word [1]**\u2014and", "strong", "word", "word1\u2014and"],
    ["[the **word [1]**]", "strong", "word", "[the word1]"],
    ["_word [1]_.", "em", "word", "word1."],
    ["word [1] **next** one", "strong", "next", "word 1 next one"],
  ])("keeps the bold or italics a marker stands in: %s", (text, tag, emphasized, shown) => {
    const { container } = render(<AnswerText paragraphs={[{ text, citations: [1, 2] }]} />);
    const own = container.querySelector(tag)!.cloneNode(true) as HTMLElement;
    for (const chip of own.querySelectorAll(".ub-cite, .ub-cite-join")) chip.remove();
    expect(own.textContent).toBe(emphasized);
    expect(container.querySelector("p")?.textContent).toBe(shown);
  });

  it("holds only the first few chips of a run to the word, so a long run can still wrap", () => {
    const citations = [1, 2, 3, 4, 5, 6];
    const markers = citations.map((n) => `[${n}]`).join(" ");
    for (const text of [`Weeks ${markers}.`, "Weeks."]) {
      const { container, unmount } = render(<AnswerText paragraphs={[{ text, citations }]} />);
      expect(container.querySelectorAll(".ub-cite-join")).toHaveLength(4);
      // Each later chip has a break before it, outside any box that never wraps.
      expect(container.querySelectorAll("wbr + .ub-cite")).toHaveLength(2);
      unmount();
    }
  });

  it("falls back to chips at the paragraph end when the text has no valid markers", () => {
    const { container } = render(
      <CitationLinkProvider>
        <AnswerText paragraphs={[{ text: "No markers here.", citations: [3, 1] }]} />
      </CitationLinkProvider>,
    );
    const buttons = screen.getAllByRole("button");
    expect(buttons.map((b) => b.getAttribute("aria-label"))).toEqual(["Citation 3", "Citation 1"]);
    const p = container.querySelector("p")!;
    expect(p.lastElementChild).toContainElement(buttons[1]);
  });

  it("renders one paragraph per entry and mutes partial text", () => {
    const { container } = render(
      <CitationLinkProvider>
        <AnswerText muted paragraphs={[{ text: "A", citations: [] }, { text: "B", citations: [] }]} />
      </CitationLinkProvider>,
    );
    expect(container.querySelectorAll("p")).toHaveLength(2);
    // The paragraph's Markdown root carries the color; its text inherits it.
    expect(container.querySelector("p")?.closest(".text-foreground-3")).not.toBeNull();
  });

  it("draws a paragraph's Markdown: a table, a list and bold, chips still in place", () => {
    const text = [
      "Prices for **Relay** [1]:",
      "",
      "| Plan | CAD |",
      "|---|---|",
      "| Relay Premium | 3,264 |",
      "",
      "- Billed yearly",
    ].join("\n");
    const { container } = render(
      <CitationLinkProvider>
        <AnswerText paragraphs={[{ text, citations: [1] }]} />
      </CitationLinkProvider>,
    );
    expect([...container.querySelectorAll("td")].map((td) => td.textContent)).toEqual(["Relay Premium", "3,264"]);
    expect(container.querySelector("strong")).toHaveTextContent("Relay");
    expect(container.querySelector("li")).toHaveTextContent("Billed yearly");
    expect(container).not.toHaveTextContent("|");
    expect(container).not.toHaveTextContent("[1]");
    // The chip sits where its marker stood, inside the first line.
    expect(container.querySelector("p")?.querySelector("button")).toHaveAccessibleName("Citation 1");
  });

  it("puts end chips after the last words, even when the paragraph ends in a table", () => {
    const text = ["Plans:", "", "| Plan | CAD |", "|---|---|", "| Relay | 99 |"].join("\n");
    const { container } = render(
      <CitationLinkProvider>
        <AnswerText paragraphs={[{ text, citations: [2] }]} />
      </CitationLinkProvider>,
    );
    const cells = container.querySelectorAll("td");
    expect(cells).toHaveLength(2);
    expect(cells[1].querySelector("button")).toHaveAccessibleName("Citation 2");
  });

  it("never links or loads from an answer, and shows raw HTML as text", () => {
    const text = "See [the portal](https://evil.example/x?leak=1) ![logo](https://evil.example/p.png) <b>bold</b>";
    const { container } = render(
      <CitationLinkProvider>
        <AnswerText paragraphs={[{ text, citations: [] }]} />
      </CitationLinkProvider>,
    );
    expect(container.querySelector("a")).toBeNull();
    expect(container.querySelector("img")).toBeNull();
    expect(container.querySelector("b")).toBeNull();
    expect(container).toHaveTextContent("See the portal logo <b>bold</b>");
  });
});

describe("chat states copy", () => {
  it("EmptyState shows heading, subline, composer slot and 4 suggestions", () => {
    const onPick = vi.fn();
    render(
      <EmptyState
        composer={<div>composer-slot</div>}
        onPick={onPick}
        suggestions={[
          { question: "How long are system logs kept?", department: "Engineering" },
          { question: "Q2", department: "HR" },
        ]}
      />,
    );
    expect(screen.getByRole("heading", { name: "Ask about your company" })).toBeInTheDocument();
    expect(screen.getByText(/^Answers come from the/)).toHaveTextContent("Answers come from the documents you can read, with citations.");
    expect(screen.getByText("composer-slot")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: /How long are system logs kept/ }));
    expect(onPick).toHaveBeenCalledWith("How long are system logs kept?");
    expect(screen.getByText("Engineering")).toBeInTheDocument();
  });

  it("EmptyState names how many documents the asker can read, linked to the Library", () => {
    const navigate = vi.fn();
    const inShell = ({ children }: { children: ReactNode }) => (
      <ShellContext value={{ navigate } as unknown as ShellContextValue}>{children}</ShellContext>
    );
    const { rerender } = render(<EmptyState composer={null} documents={34} onPick={() => {}} suggestions={[]} />, {
      wrapper: inShell,
    });
    expect(screen.getByText(/^Answers come from the/)).toHaveTextContent("Answers come from the 34 documents you can read, with citations.");
    expect(screen.getByRole("link", { name: "34 documents" })).toHaveAttribute("href", "/library");
    fireEvent.click(screen.getByRole("link", { name: "34 documents" }));
    expect(navigate).toHaveBeenCalledExactlyOnceWith("/library");
    rerender(<EmptyState composer={null} documents={1} onPick={() => {}} suggestions={[]} />);
    expect(screen.getByRole("link", { name: "1 document" })).toBeInTheDocument();
  });

  it("UserBubble renders the message", () => {
    render(<UserBubble>Hello there</UserBubble>);
    expect(screen.getByText("Hello there")).toBeInTheDocument();
  });

  it("NoEvidence: request flow ends in a disabled Requested pill and note", () => {
    const [onEdit, onRequest] = [vi.fn(), vi.fn()];
    const { rerender } = render(
      <NoEvidence documentsSearched={34} onOpenClosest={vi.fn()} latencyMs={1400} onEdit={onEdit} onRequest={onRequest} requested={false} />,
    );
    expect(screen.getByText("I couldn't find this in the documents you can read, so I won't guess.")).toBeInTheDocument();
    expect(screen.getByText("Searched 34 documents · 1.4 s")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Request this document" }));
    expect(onRequest).toHaveBeenCalledTimes(1);
    rerender(<NoEvidence documentsSearched={34} onOpenClosest={vi.fn()} latencyMs={1400} onEdit={onEdit} onRequest={onRequest} requested />);
    expect(screen.queryByRole("button", { name: "Request this document" })).not.toBeInTheDocument();
    expect(screen.getByText("Requested")).toBeInTheDocument();
    expect(screen.getByText("An admin will see it. What happens to it shows in Library, under Your requests.")).toBeInTheDocument();
    // Asking again stays possible after the request.
    fireEvent.click(screen.getByRole("button", { name: "Edit question" }));
    expect(onEdit).toHaveBeenCalledTimes(1);
  });

  it.each([
    ["answered", false, "Answered", null, "Ask again", /marked this answered/],
    ["declined", false, "Declined", null, "Edit question", /declined your request/],
    ["answered", true, null, "Request again", "Edit question", /still can't find an answer in what you can read/],
    ["declined", true, null, "Request again", "Edit question", /declined your last request/],
  ] as const)("NoEvidence: %s, refused again %s", (outcome, refusedAgain, pill, request, edit, note) => {
    render(
      <NoEvidence documentsSearched={34} onOpenClosest={vi.fn()} onEdit={vi.fn()} onRequest={vi.fn()} outcome={{ outcome, refusedAgain }} requested={false} />,
    );
    expect(screen.queryByText(/^(Answered|Declined)$/)?.textContent ?? null).toBe(pill);
    expect(screen.queryByRole("button", { name: /^Request/ })?.textContent ?? null).toBe(request);
    expect(screen.getByRole("button", { name: edit })).toBeInTheDocument();
    expect(screen.getByText(note)).toBeInTheDocument();
  });

  it("NoEvidence: the closest documents come before its steps, say they may not have the answer, and open", () => {
    const onOpenClosest = vi.fn();
    const closest = [
      { documentId: "remote", title: "Hybrid and Remote Work Policy", section: "Anchor Days" },
      { documentId: "photo", title: "Office Floor Plan", section: null },
    ];
    render(
      <NoEvidence closest={closest} documentsSearched={34} onEdit={vi.fn()} onOpenClosest={onOpenClosest} onRequest={vi.fn()} onSearch={vi.fn()} requested={false} />,
    );
    expect(screen.getByText("These documents came closest. They may not have your answer.")).toBeInTheDocument();
    expect(screen.getAllByRole("button").map((button) => button.textContent)).toEqual([
      "Hybrid and Remote Work PolicyAnchor Days",
      "Office Floor Plan",
      "Edit question",
      "Search documents",
      "Request a missing document",
    ]);
    expect(within(screen.getByRole("list", { name: "Closest documents" })).getAllByRole("button")).toHaveLength(2);
    fireEvent.click(screen.getByRole("button", { name: /Hybrid and Remote Work Policy/ }));
    expect(onOpenClosest).toHaveBeenCalledWith(closest[0]);
  });

  it("NoEvidence: a question about one document speaks of that document, and never asks an admin for it", () => {
    const closest = [{ documentId: "d1", title: "Travel Policy", section: "Booking" }];
    render(<NoEvidence closest={closest} documentsSearched={null} onEdit={vi.fn()} onOpenClosest={vi.fn()} onRequest={vi.fn()} requested={false} />);
    expect(screen.getByText("Searched this document")).toBeInTheDocument();
    expect(screen.getByText(/couldn.t find this in the document you asked about/)).toBeInTheDocument();
    expect(screen.getByText("This part came closest. It may not have your answer.")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Request a missing document" })).toBeInTheDocument();
  });

  it("NoEvidence: one closest document is spoken of as one", () => {
    const closest = [{ documentId: "remote", title: "Hybrid and Remote Work Policy", section: null }];
    render(<NoEvidence closest={closest} documentsSearched={1} onEdit={vi.fn()} onOpenClosest={vi.fn()} requested={false} />);
    expect(screen.getByText("This document came closest. It may not have your answer.")).toBeInTheDocument();
  });

  it("ErrorAlert is an alert with exact copy and Retry", () => {
    const onRetry = vi.fn();
    render(<ErrorAlert onRetry={onRetry} />);
    expect(screen.getByRole("alert")).toHaveTextContent(
      "The answer stopped before it finished. Your question is saved.",
    );
    fireEvent.click(screen.getByRole("button", { name: "Retry" }));
    expect(onRetry).toHaveBeenCalled();
  });

  it("ErrorAlert for a daily limit says whose and when it opens, and has Retry only once it can work", () => {
    const noon = new Date(2026, 11, 31, 12).getTime();
    const limit = { scope: "person" as const, opensAt: new Date(2027, 0, 1, 2).getTime(), now: noon, putBack: true };
    const alert = (over: { scope?: "person" | "company"; opensAt?: number; now?: number; putBack?: boolean }) => (
      <ErrorAlert code="DAILY_LIMIT" limit={{ ...limit, ...over }} onRetry={vi.fn()} retryable={false} />
    );
    const { rerender } = render(alert({}));
    expect(screen.getByRole("status")).toHaveTextContent(
      "You've used your 200 questions for today. You can ask again tomorrow at 02:00. Your question is back in the message box.",
    );
    expect(screen.queryByRole("button")).toBeNull();
    rerender(alert({ putBack: false, scope: "company", opensAt: new Date(2026, 11, 31, 17).getTime() }));
    expect(screen.getByRole("status")).toHaveTextContent("Your company has used its 2,000 questions for today. You can ask again today at 17:00.");
    expect(screen.getByRole("status")).not.toHaveTextContent("message box");
    rerender(alert({ now: limit.opensAt }));
    expect(screen.getByRole("status")).toHaveTextContent("You can ask this again now.");
    expect(screen.getByRole("button", { name: "Retry" })).toBeEnabled();
  });

  it("ErrorAlert for a file that's gone always leaves a way on, and none that can't work", () => {
    const ways = () => screen.getAllByRole("button").map((button) => button.textContent);
    const props = { code: "FILE_GONE" as const, onRetry: vi.fn(), onAskWithoutFile: vi.fn(), retryable: false };
    const { rerender } = render(<ErrorAlert {...props} onAddFile={vi.fn()} />);
    expect(ways()).toEqual(["Add it again", "Ask without it"]);
    rerender(<ErrorAlert {...props} onAddFile={vi.fn()} onAskWithFile={vi.fn()} />);
    expect(ways()).toEqual(["Ask with this chat's file", "Ask without it"]);
    // Files in chats are off by now.
    rerender(<ErrorAlert {...props} />);
    expect(ways()).toEqual(["Ask without it"]);
    expect(screen.getByRole("alert")).not.toHaveTextContent("Add it again");
  });

  it("ViewAsBanner and RestrictedNote render exact copy", () => {
    const onExit = vi.fn();
    render(
      <>
        <ViewAsBanner onExit={onExit} person={{ id: "p1", displayName: "Priya Shah", department: "Support", readableDocuments: 34 }} />
        <RestrictedNote readers="HR" title="Salary Bands" />
      </>,
    );
    expect(screen.getByText("Viewing as Priya Shah", { exact: false })).toBeInTheDocument();
    expect(screen.getByText(/Support · 34 documents/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Exit" }));
    expect(onExit).toHaveBeenCalled();
    expect(screen.getByText("Only you see this: Salary Bands exists, but only HR can read it.")).toBeInTheDocument();
  });
});

describe("SourceChanged", () => {
  it.each([
    [["Travel Policy"], "Travel Policy has changed since this answer. Ask again"],
    [["Travel Policy", "Handbook"], "Travel Policy and 1 other source have changed since this answer. Ask again"],
    [["Travel Policy", "Handbook", "Leave"], "Travel Policy and 2 other sources have changed since this answer. Ask again"],
  ])("is one line for %j", (documents, copy) => {
    const { container } = render(<SourceChanged disabled={false} documents={documents} onAskAgain={() => {}} />);
    expect(container.textContent).toBe(copy);
  });
});

describe("SourcesRow and AnswerActions", () => {
  it("SourcesRow groups citations into one pill per document, in the order the answer first cites each", () => {
    render(
      <CitationLinkProvider>
        <SourcesRow
          sources={[
            { n: 2, display: 1, document: "Parental Leave Policy", section: "Leave Entitlement" },
            { n: 1, display: 2, document: "Employee Handbook", section: "Time Away" },
            { n: 3, display: 3, document: "Parental Leave Policy", section: "Overview" },
          ]}
        />
      </CitationLinkProvider>,
    );
    const pills = screen.getAllByRole("group");
    expect(pills.map((pill) => pill.getAttribute("aria-label"))).toEqual([
      "Source: Parental Leave Policy",
      "Source: Employee Handbook",
    ]);
    expect(within(pills[0]).getAllByRole("button").map((button) => button.textContent)).toEqual(["Parental Leave Policy", "1", "3"]);
    expect(within(pills[0]).getByRole("button", { name: "Open citation 3: Overview" })).toBeInTheDocument();
  });

  it("SourcesRow keeps two documents that share a title apart", () => {
    render(
      <CitationLinkProvider>
        <SourcesRow
          sources={[
            { n: 1, document: "Handbook", documentId: "hr_handbook", section: "Leave" },
            { n: 2, document: "Handbook", documentId: "eng_handbook", section: "Paging" },
          ]}
        />
      </CitationLinkProvider>,
    );
    const pills = screen.getAllByRole("group", { name: "Source: Handbook" });
    expect(pills).toHaveLength(2);
    expect(within(pills[1]).getByRole("button", { name: "Open citation 2: Paging" })).toBeInTheDocument();
  });

  it("SourcesRow names each button with words that contain its visible text, in order", () => {
    // Speech input users say what they see; axe's label-content-name-mismatch compares the words the same way.
    const words = (text: string) => text.toLowerCase().replace(/[^\p{L}\p{N}\s]/gu, " ").split(/\s+/).filter(Boolean).join(" ");
    const onToggle = vi.fn();
    render(
      <CitationLinkProvider>
        <SourcesRow
          evidence={{ count: 8, open: false, onToggle }}
          sources={[{ n: 1, document: "Parental Leave Policy", section: "Paid Leave Duration" }]}
        />
      </CitationLinkProvider>,
    );
    for (const button of screen.getAllByRole("button")) {
      const label = button.getAttribute("aria-label");
      if (label) expect(words(label)).toContain(words(button.textContent!));
    }
    const evidence = screen.getByRole("button", { name: "Evidence, 8 passages" });
    expect(evidence).toHaveAttribute("aria-pressed", "false");
    fireEvent.click(evidence);
    expect(onToggle).toHaveBeenCalledTimes(1);
  });

  it("AnswerActions: time taken, feedback pressed state and callbacks", () => {
    const [onCopy, onRetry, onFeedback] = [vi.fn(async () => true), vi.fn(), vi.fn()];
    const { rerender } = render(
      <AnswerActions feedback={null} latencyMs={2100} onCopy={onCopy} onFeedback={onFeedback} onRetry={onRetry} />,
    );
    // No stored steps: the time is plain text, not a button that opens nothing.
    expect(screen.getByText("Answered in 2.1 s")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /Answered/ })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Retry" }));
    fireEvent.click(screen.getByRole("button", { name: "Good answer" }));
    expect(onRetry).toHaveBeenCalled();
    expect(onFeedback).toHaveBeenCalledWith("up", null);
    expect(screen.getByRole("button", { name: "Good answer" })).toHaveAttribute("aria-pressed", "false");
    rerender(
      <AnswerActions feedback="down" latencyMs={2100} onCopy={onCopy} onFeedback={onFeedback} onRetry={onRetry} />,
    );
    expect(screen.getByRole("button", { name: "Bad answer" })).toHaveAttribute("aria-pressed", "true");
    fireEvent.click(screen.getByRole("button", { name: "Bad answer" }));
    expect(onFeedback).toHaveBeenLastCalledWith(null, null);
  });

  it("Copy says so for a moment once the answer is copied, and each copy starts that moment again", async () => {
    vi.useFakeTimers();
    try {
      const onCopy = vi.fn(async () => true);
      render(<AnswerActions feedback={null} onCopy={onCopy} onRetry={() => {}} />);
      const copy = screen.getByRole("button", { name: "Copy" });
      const press = () => act(async () => void fireEvent.click(copy));
      expect(screen.queryByText("Answer copied")).toBeNull();
      await press();
      expect(screen.getByText("Answer copied")).toHaveAttribute("aria-live", "polite");
      act(() => vi.advanceTimersByTime(COPIED_MS - 100));
      await press();
      act(() => vi.advanceTimersByTime(COPIED_MS - 100));
      expect(screen.getByText("Answer copied")).toBeInTheDocument();
      act(() => vi.advanceTimersByTime(100));
      expect(screen.queryByText("Answer copied")).toBeNull();
      expect(screen.getByRole("button", { name: "Copy" })).toBe(copy);
    } finally {
      vi.useRealTimers();
    }
  });

  it("Copy never claims a copy that failed", async () => {
    render(<AnswerActions feedback={null} onCopy={async () => false} onRetry={() => {}} />);
    await act(async () => void fireEvent.click(screen.getByRole("button", { name: "Copy" })));
    expect(screen.queryByText("Answer copied")).toBeNull();
  });
});

describe("a vote's feedback", () => {
  /** AnswerActions as the chat uses it: the vote shows at once, and a save that fails puts the stored one back. */
  function Voting({ stored = null, storedReason = null, fails = false }: { stored?: FeedbackValue | null; storedReason?: FeedbackReason | null; fails?: boolean }) {
    const [vote, setVote] = useState({ value: stored, reason: storedReason });
    return (
      <>
        <AnswerActions
          feedback={vote.value}
          feedbackReason={vote.reason}
          onCopy={async () => true}
          onFeedback={(value, reason) => setVote({ value, reason })}
          onRetry={() => {}}
        />
        {fails ? <button onClick={() => setVote({ value: stored, reason: storedReason })}>The save fails</button> : null}
      </>
    );
  }
  const button = (name: string) => screen.getByRole("button", { name });
  const press = (name: string) => fireEvent.click(button(name));
  /** Votes whose glyph is playing its motion, and votes whose glyph is filled. */
  const moving = () => ["Good answer", "Bad answer"].filter((name) => button(name).querySelector("[data-landed]"));
  const filled = () => ["Good answer", "Bad answer"].filter((name) => button(name).querySelector("[data-filled=true]"));

  it("moves and fills the glyph when a vote is made, hands over on a switch and clears without moving", () => {
    render(<Voting />);
    expect([moving(), filled()]).toEqual([[], []]);
    press("Good answer");
    expect([moving(), filled()]).toEqual([["Good answer"], ["Good answer"]]);
    press("Bad answer");
    expect([moving(), filled()]).toEqual([["Bad answer"], ["Bad answer"]]);
    press("Bad answer");
    expect([moving(), filled()]).toEqual([[], []]);
  });

  it.each(["up", "down"] as const)("shows a stored %s vote filled and still, reasons included", (stored) => {
    render(<Voting stored={stored} storedReason={stored === "down" ? "outdated" : null} />);
    expect(moving()).toEqual([]);
    expect(filled()).toEqual([stored === "up" ? "Good answer" : "Bad answer"]);
    expect(document.querySelector("[data-arriving]")).toBeNull();
    expect(screen.queryByText("Thanks", { selector: "[aria-live]" })).toBeNull();
  });

  it.each([null, "up", "down"] as const)("goes back to a stored %s vote without celebrating when the save fails", (stored) => {
    render(<Voting fails stored={stored} />);
    const before = filled();
    press(stored === "up" ? "Bad answer" : "Good answer");
    expect(moving()).toHaveLength(1);
    press("The save fails");
    expect([moving(), filled()]).toEqual([[], before]);
  });

  // A hidden page or reduced motion turned on cancels the swing, and then it never ends.
  it.each(["animationend", "animationcancel"])("plays a vote's motion once (%s), and keeps the vote and what's said about it", (over) => {
    render(<Voting />);
    press("Bad answer");
    fireEvent(button("Bad answer").querySelector("svg")!, new Event(over));
    expect([moving(), filled()]).toEqual([[], ["Bad answer"]]);
    expect(document.querySelector("[data-arriving]")).toBeNull();
    expect(screen.getByText("You can say what was wrong")).toBeInTheDocument();
  });

  it.each([
    ["cleared", "Good answer"],
    ["switched", "Bad answer"],
    ["put back by a failed save", "The save fails"],
  ])("settles the thumb from where it is when a vote is %s mid-swing", (_, next) => {
    const animate = vi.fn();
    Object.assign(Element.prototype, { animate });
    try {
      render(<Voting fails />);
      const glyph = button("Good answer").querySelector("svg")!;
      press("Good answer");
      expect(animate).not.toHaveBeenCalled();
      // jsdom plays no animations: this stands in for the swing's place at that moment.
      glyph.style.transform = "matrix(1, 0, 0, 1, 0, -3)";
      press(next);
      expect(animate).toHaveBeenCalledOnce();
      expect(animate.mock.contexts[0]).toBe(glyph);
      expect(animate.mock.calls[0][0]).toEqual([{ transform: "matrix(1, 0, 0, 1, 0, -3)" }, { transform: "none" }]);
      expect(moving()).toEqual(next === "Bad answer" ? ["Bad answer"] : []);
    } finally {
      Reflect.deleteProperty(Element.prototype, "animate");
    }
  });

  it("asks what was wrong once: not again when a picked reason is cleared, but again for a new down vote", () => {
    render(<Voting />);
    const said = () => screen.queryByText("You can say what was wrong");
    press("Bad answer");
    expect(said()).toBeInTheDocument();
    press("Outdated");
    press("Outdated");
    expect(said()).toBeNull();
    press("Bad answer");
    press("Bad answer");
    expect(said()).toBeInTheDocument();
  });

  it("starts no motion with reduced motion, so turning it off later replays nothing", () => {
    vi.stubGlobal("matchMedia", () => ({ matches: true }));
    try {
      render(<Voting />);
      press("Bad answer");
      expect([moving(), filled()]).toEqual([[], ["Bad answer"]]);
      expect(document.querySelector("[data-arriving]")).toBeNull();
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it("doesn't celebrate when clearing a vote made here fails", () => {
    render(<Voting fails stored="up" />);
    press("Bad answer");
    press("Good answer");
    press("Good answer");
    press("The save fails");
    expect([moving(), filled()]).toEqual([[], ["Good answer"]]);
  });

  it("brings the reasons in with a down vote, and thanks for a pick only while it stands", () => {
    render(<Voting fails />);
    press("Bad answer");
    expect(screen.getByRole("group", { name: /What was wrong/ })).toHaveAttribute("data-arriving");
    expect(screen.getByText("You can say what was wrong")).toHaveAttribute("aria-live", "polite");
    press("Outdated");
    expect(screen.getByText("Thanks", { selector: "[aria-live]" })).toBeInTheDocument();
    // Under the picked chip only, also after a change of mind.
    const thanked = () => [...document.querySelectorAll("[data-thanks=true]")].map((note) => note.previousSibling?.textContent);
    expect(thanked()).toEqual(["Outdated"]);
    press("Incomplete");
    expect(thanked()).toEqual(["Incomplete"]);
    press("Outdated");
    press("Outdated");
    expect(screen.queryByText("Thanks", { selector: "[aria-live]" })).toBeNull();
    press("Wrong");
    press("The save fails");
    expect(screen.queryByText("Thanks", { selector: "[aria-live]" })).toBeNull();
  });
});

describe("ApprovalCard", () => {
  const pending: ApprovalCardView = {
    status: "pending",
    tool: "create_ticket",
    args: [
      ["Desk", "Support"],
      ["Priority", "P1"],
    ],
  };

  it("pending shows tool, arguments, lock note and calls approve and deny", () => {
    const [onApprove, onDeny] = [vi.fn(), vi.fn()];
    render(<ApprovalCard approval={pending} onApprove={onApprove} onDeny={onDeny} />);
    expect(screen.getByText("Needs your approval")).toBeInTheDocument();
    expect(screen.getByText("Create ticket")).toBeInTheDocument();
    expect(screen.queryByText("create_ticket")).toBeNull();
    expect(screen.getByText("Priority")).toBeInTheDocument();
    expect(screen.getByText("P1")).toBeInTheDocument();
    expect(screen.getByText("Approves only this ticket. Any change asks again.")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Approve and run" }));
    fireEvent.click(screen.getByRole("button", { name: "Deny" }));
    expect(onApprove).toHaveBeenCalled();
    expect(onDeny).toHaveBeenCalled();
  });

  it("busy disables both actions", () => {
    render(<ApprovalCard approval={pending} busy onApprove={() => {}} onDeny={() => {}} />);
    expect(screen.getByRole("button", { name: "Approve and run" })).toBeDisabled();
    expect(screen.getByRole("button", { name: "Deny" })).toBeDisabled();
  });

  it("done, denied and expired render exact copy", () => {
    const onOpenTicket = vi.fn();
    const { rerender } = render(
      <ApprovalCard
        approval={{
          status: "done",
          ticketId: "SUP-4821",
          priority: "P1",
          customer: "Halvorsen Freight",
          subject: "Atlas sync stalled",
          createdAt: new Date(2026, 8, 6, 9, 42).getTime(),
        }}
        onOpenTicket={onOpenTicket}
      />,
    );
    expect(screen.getAllByText("Created")).toHaveLength(1);
    expect(screen.getByText("Time")).toBeTruthy();
    expect(screen.getByText("SUP-4821")).toBeInTheDocument();
    expect(screen.getByText("P1")).toBeInTheDocument();
    expect(screen.getByText("Halvorsen Freight")).toBeInTheDocument();
    expect(screen.getByText("Atlas sync stalled")).toBeInTheDocument();
    expect(screen.getByText("09:42")).toBeInTheDocument();
    expect(screen.queryByText(/create_ticket/)).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: /Open ticket/ }));
    expect(onOpenTicket).toHaveBeenCalled();
    rerender(<ApprovalCard approval={{ status: "denied" }} />);
    expect(screen.getByText("Denied. Nothing was run.")).toBeInTheDocument();
    rerender(<ApprovalCard approval={{ status: "expired" }} />);
    expect(screen.getByText("This approval expired. Ask again to get a fresh one.")).toBeInTheDocument();
  });
});

describe("StatusLine", () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  const live = (patch: Partial<LiveTurn>): LiveTurn => ({ ...EMPTY_LIVE_TURN, seq: 1, ...patch });

  it("says nothing before the run sends a step, but keeps its place", () => {
    render(<StatusLine live={null} startedAt={Date.now()} />);
    const status = screen.getByRole("status");
    expect(status).toHaveAttribute("aria-live", "polite");
    expect(status).toHaveTextContent("");
  });

  it("is a polite status region with the newest step", () => {
    render(<StatusLine live={live({ step: "searching", documents: 34 })} startedAt={Date.now()} />);
    expect(screen.getByRole("status")).toHaveTextContent("Searching 34 documents");
  });

  it("keeps the three decorative dots quiet when the search finds nothing", () => {
    render(<StatusLine live={live({ step: "sources", sources: { count: 0, titles: [] } })} startedAt={Date.now()} />);
    const mark = screen.getByRole("status").querySelector('[data-ripple="empty"]');
    expect(mark).toHaveAttribute("aria-hidden", "true");
    expect(mark?.children).toHaveLength(3);
  });

  it("uses singular nouns for one", () => {
    render(<StatusLine live={live({ step: "reading", passages: 1 })} startedAt={Date.now()} />);
    expect(screen.getByRole("status")).toHaveTextContent("Reading 1 passage");
  });

  it("holds each step at least 260 ms, then shows the newest (latest wins)", () => {
    const start = Date.now();
    const { rerender } = render(<StatusLine live={live({ step: "started" })} startedAt={start} />);
    expect(screen.getByRole("status")).toHaveTextContent("Starting");
    act(() => void vi.advanceTimersByTime(100));
    rerender(<StatusLine live={live({ step: "searching", documents: 34 })} startedAt={start} />);
    rerender(<StatusLine live={live({ step: "reading", passages: 8 })} startedAt={start} />);
    act(() => void vi.advanceTimersByTime(159));
    expect(screen.getByRole("status")).toHaveTextContent("Starting");
    const mark = screen.getByRole("status").querySelector("[data-ripple]");
    expect(mark).toHaveAttribute("data-ripple", "started");
    act(() => void vi.advanceTimersByTime(1));
    expect(mark).toHaveAttribute("data-ripple", "reading");
    expect(screen.getByRole("status")).toHaveTextContent("Reading 8 passages");
    expect(screen.queryByText("Searching 34 documents")).not.toBeInTheDocument();
  });

  it("shows a later step at once when the current one was held long enough", () => {
    const start = Date.now();
    const { rerender } = render(<StatusLine live={live({ step: "writing" })} startedAt={start} />);
    act(() => void vi.advanceTimersByTime(1000));
    rerender(<StatusLine live={live({ step: "checking" })} startedAt={start} />);
    act(() => void vi.advanceTimersByTime(0));
    expect(screen.getByRole("status")).toHaveTextContent("Checking citations");
  });

  it("shows the clock from the first whole second, hidden from screen readers", () => {
    const start = Date.now();
    const { container } = render(<StatusLine live={live({ step: "writing" })} startedAt={start} />);
    expect(container.querySelector("[data-elapsed]")).toBeNull();
    act(() => void vi.advanceTimersByTime(12_000));
    const clock = container.querySelector("[data-elapsed]");
    expect(clock).toHaveTextContent("· 12s");
    expect(clock).toHaveAttribute("aria-hidden", "true");
  });

  it("anchors the clock on the turn's start, not on when the line mounted", () => {
    const { container } = render(
      <StatusLine live={live({ step: "writing" })} startedAt={Date.now() - 42_000} />,
    );
    expect(container.querySelector("[data-elapsed]")).toHaveTextContent("· 42s");
  });

  it("names up to 4 sources found and counts the rest", () => {
    const titles = ["Leave Policy", "Payroll Calendar", "Benefits Guide", "Travel Policy", "Onboarding"];
    render(
      <StatusLine live={live({ step: "sources", sources: { count: 6, titles } })} startedAt={Date.now()} />,
    );
    expect(screen.getByRole("status")).toHaveTextContent("Found 6 sources");
    const found = screen.getByRole("list", { name: "Sources found" });
    expect(found).toHaveTextContent("Leave Policy");
    expect(found).toHaveTextContent("Travel Policy");
    expect(found).not.toHaveTextContent("Onboarding");
    expect(found).toHaveTextContent("2 more");
  });
});

describe("AnswerText reveal", () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  const paragraphs = [
    { text: "Opened products may be returned within thirty days of delivery [1] with a receipt.", citations: [1] },
    { text: "Refunds go back to the card that paid within five working days.", citations: [2] },
  ];
  const words = (container: HTMLElement) => container.textContent?.trim().split(/\s+/).filter(Boolean).length ?? 0;

  it("shows a fresh answer in a few quick steps in the same place, chips with their words", () => {
    const { container } = render(<AnswerText paragraphs={paragraphs} reveal />);
    const bubble = container.firstElementChild as HTMLElement;
    expect(bubble).toHaveAttribute("aria-busy", "true");
    expect(words(container)).toBeLessThan(10);
    expect(screen.queryByRole("button")).toBeNull();
    let steps = 0;
    while (bubble.getAttribute("aria-busy") === "true" && steps < 40) {
      act(() => void vi.advanceTimersByTime(50));
      steps += 1;
      // The same element grows; nothing is swapped out.
      expect(container.firstElementChild).toBe(bubble);
    }
    expect(steps).toBeLessThanOrEqual(MAX_STEPS - 1);
    expect(screen.getAllByRole("button")).toHaveLength(2);
    expect(container).toHaveTextContent("with a receipt.");
    expect(container).toHaveTextContent("five working days.");
  });

  it("reveals a table without showing its raw pipes or a half-written bold", () => {
    const text = ["Prices **for Relay** in Canada:", "", "| Plan | CAD |", "|---|---|", "| Premium | 3,264 |"].join("\n");
    const { container } = render(<AnswerText paragraphs={[{ text, citations: [1] }]} reveal />);
    const bubble = container.firstElementChild as HTMLElement;
    let steps = 0;
    while (bubble.getAttribute("aria-busy") === "true" && steps < 40) {
      expect(container).not.toHaveTextContent("**");
      act(() => void vi.advanceTimersByTime(50));
      steps += 1;
    }
    expect(container.querySelectorAll("td")).toHaveLength(2);
    expect(container).not.toHaveTextContent("|");
    expect(screen.getAllByRole("button")).toHaveLength(1);
  });

  it("shows a stored answer, or any answer under reduced motion, all at once", () => {
    const { container, unmount } = render(<AnswerText paragraphs={paragraphs} />);
    expect(container.firstElementChild).not.toHaveAttribute("aria-busy");
    expect(screen.getAllByRole("button")).toHaveLength(2);
    unmount();
    vi.stubGlobal("matchMedia", (query: string) => ({ matches: query.includes("reduce"), media: query }));
    render(<AnswerText paragraphs={paragraphs} reveal />);
    expect(screen.getAllByRole("button")).toHaveLength(2);
    vi.unstubAllGlobals();
  });
});

describe("an answer's steps", () => {
  const actions = { feedback: null, onCopy: async () => true, onRetry: () => {} };
  const steps = {
    searches: 2,
    steps: [
      { step: "rewrite" as const, durationMs: 120 },
      { step: "retrieve" as const, durationMs: 840 },
      { step: "retrieve" as const, durationMs: 610 },
      { step: "generate" as const, durationMs: 2300 },
      { step: "result" as const, durationMs: null },
    ],
  };

  it("open from the time the answer took, one row per step", () => {
    render(<AnswerActions {...actions} latencyMs={4600} steps={steps} />);
    const trigger = screen.getByRole("button", { name: "Answered in 4.6 s" });
    expect(trigger).toHaveAttribute("aria-expanded", "false");
    // One line: a narrow column cuts it with an ellipsis rather than wrapping it.
    expect(screen.getByText("Answered in 4.6 s")).toHaveClass("truncate");
    expect(screen.queryByText("Wrote the answer")).toBeNull();
    fireEvent.click(trigger);
    expect(trigger).toHaveAttribute("aria-expanded", "true");
    expect(screen.getAllByText("Searched")).toHaveLength(2);
    expect(screen.getByText("Wrote the answer")).toBeInTheDocument();
    expect(screen.getByText("2.3 s")).toBeInTheDocument();
  });

  it("fall back to their summary when the answer's time isn't known", () => {
    render(<AnswerActions {...actions} steps={steps} />);
    expect(screen.getByRole("button", { name: "Searched 2 times, 4 steps" })).toBeInTheDocument();
  });

  it("say once for one search, and an answer without steps has nothing to open", () => {
    expect(stepsSummary({ searches: 1, steps: [{ step: "retrieve", durationMs: 10 }] })).toBe("Searched once, 1 step");
    expect(stepsSummary({ searches: 0, steps: [{ step: "generate", durationMs: 10 }] })).toBe("1 step");
    expect(stepsSummary({ searches: 0, steps: [{ step: "result", durationMs: null }] })).toBeNull();
    render(<AnswerActions {...actions} latencyMs={900} steps={{ searches: 0, steps: [] }} />);
    expect(screen.getByText("Answered in 0.9 s")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /Answered/ })).toBeNull();
  });
});
