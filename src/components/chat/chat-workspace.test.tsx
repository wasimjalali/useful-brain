import { fireEvent, render, screen } from "@testing-library/react";
import { useState } from "react";
import { describe, expect, it, vi } from "vitest";

import { ChatWorkspace } from "./chat-workspace";

const SUGGESTIONS = [
  { question: "How long are system logs kept?", department: "Engineering" },
  { question: "What is the first-response target for a P1 ticket?", department: "Support" },
];

function renderWorkspace(props: { suggestionsAfterAnswers?: boolean; pendingQuestion?: string | null }) {
  return render(
    <ChatWorkspace
      hasTurns
      onSubmit={vi.fn()}
      pendingQuestion={props.pendingQuestion ?? null}
      placeholder="Ask"
      progress={null}
      ready
      suggestions={SUGGESTIONS}
      suggestionsAfterAnswers={props.suggestionsAfterAnswers}
      title="Chat"
    >
      <p>An answer</p>
    </ChatWorkspace>,
  );
}

describe("ChatWorkspace suggestions after answers", () => {
  it("keeps the sample questions under the answers when asked to, and a pick fills the composer", () => {
    renderWorkspace({ suggestionsAfterAnswers: true });
    fireEvent.click(screen.getByRole("button", { name: /How long are system logs kept\?/ }));
    expect(screen.getByDisplayValue("How long are system logs kept?")).toBeInTheDocument();
  });

  it("shows no sample questions under answers by default or while a question is pending", () => {
    const { unmount } = renderWorkspace({});
    expect(screen.queryByRole("button", { name: /How long are system logs kept\?/ })).toBeNull();
    unmount();
    renderWorkspace({ suggestionsAfterAnswers: true, pendingQuestion: "Something" });
    expect(screen.queryByRole("button", { name: /How long are system logs kept\?/ })).toBeNull();
  });
});

/** A workspace whose sends start an answer, as the chat page does: the first one moves the composer to the dock. */
function LiveWorkspace({ hasTurns = false, onSubmit }: { hasTurns?: boolean; onSubmit: (value: string) => void }) {
  const [pendingQuestion, setPendingQuestion] = useState<string | null>(null);
  return (
    <ChatWorkspace
      hasTurns={hasTurns}
      onSubmit={(value) => {
        onSubmit(value);
        setPendingQuestion(value);
      }}
      pendingQuestion={pendingQuestion}
      placeholder="Ask"
      progress={null}
      ready
      suggestions={SUGGESTIONS}
      title="Chat"
    >
      {hasTurns ? <p>An answer</p> : null}
    </ChatWorkspace>
  );
}

const question = () => screen.getByRole("textbox", { name: "Question" });

describe("ChatWorkspace composer focus and sending", () => {
  it("keeps focus in the field when the first question moves the composer to the dock", () => {
    const onSubmit = vi.fn();
    render(<LiveWorkspace onSubmit={onSubmit} />);
    question().focus();
    fireEvent.change(question(), { target: { value: "How long are system logs kept?" } });
    fireEvent.keyDown(question(), { key: "Enter" });
    expect(onSubmit).toHaveBeenCalledWith("How long are system logs kept?");
    expect(screen.getByText("How long are system logs kept?")).toBeInTheDocument();
    expect(question()).toHaveFocus();
  });

  it("puts focus back in the field after a click on Send", () => {
    render(<LiveWorkspace hasTurns onSubmit={vi.fn()} />);
    fireEvent.change(question(), { target: { value: "one" } });
    const send = screen.getByRole("button", { name: "Send" });
    send.focus();
    fireEvent.click(send);
    expect(question()).toHaveFocus();
  });

  it("fills and focuses the field when a suggestion is picked, so Enter sends it", () => {
    const onSubmit = vi.fn();
    render(<LiveWorkspace onSubmit={onSubmit} />);
    fireEvent.click(screen.getByRole("button", { name: /What is the first-response target/ }));
    expect(question()).toHaveValue("What is the first-response target for a P1 ticket?");
    expect(question()).toHaveFocus();
    fireEvent.keyDown(question(), { key: "Enter" });
    expect(onSubmit).toHaveBeenCalledWith("What is the first-response target for a P1 ticket?");
  });

  it("sends control characters as spaces, however they got into the field", () => {
    const onSubmit = vi.fn();
    render(<LiveWorkspace hasTurns onSubmit={onSubmit} />);
    fireEvent.change(question(), { target: { value: "Leave\fpolicy\u000bsummary" } });
    fireEvent.click(screen.getByRole("button", { name: "Send" }));
    expect(onSubmit).toHaveBeenCalledWith("Leave policy summary");
  });
});
