import { render, screen } from "@testing-library/react";
import { Component, type ReactNode } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";

// The panel's code, as the browser fetches it: `fails` makes the next fetches fail.
const chunk = vi.hoisted(() => ({ fails: 0 }));

vi.mock("./evidence/answer-evidence", () => ({
  get AnswerEvidence() {
    if (chunk.fails > 0) {
      chunk.fails -= 1;
      throw new Error("Loading chunk answer-evidence failed.");
    }
    return function AnswerEvidence() {
      return <p>The evidence</p>;
    };
  },
}));

const props = { answer: null, isAdmin: false, retrievalMode: "keyword", onClose: () => {}, onOpenDocument: () => {}, onOpenRetrieved: () => {} };

class Boundary extends Component<{ children: ReactNode }, { failed: boolean }> {
  state = { failed: false };
  static getDerivedStateFromError() {
    return { failed: true };
  }
  render() {
    return this.state.failed ? <p>Closed</p> : this.props.children;
  }
}

async function freshParts() {
  vi.resetModules();
  return (await import("./late-parts")) as unknown as {
    AnswerEvidence: React.ComponentType<Partial<typeof props>>;
    warmLateParts: () => Promise<void>;
  };
}

beforeEach(() => {
  chunk.fails = 0;
});

describe("a late part of the chat", () => {
  it("draws in its first render once the idle fetch has brought its code", async () => {
    const { AnswerEvidence, warmLateParts } = await freshParts();
    await warmLateParts();
    render(<AnswerEvidence {...props} />);
    // No await: React.lazy would show the loading line here, even with the module cached.
    expect(screen.getByText("The evidence")).toBeInTheDocument();
  });

  it("says it's loading when it's needed before its code arrived, then draws", async () => {
    const { AnswerEvidence } = await freshParts();
    render(<AnswerEvidence {...props} />);
    expect(screen.getByRole("status")).toHaveTextContent("Loading");
    expect(await screen.findByText("The evidence")).toBeInTheDocument();
  });

  it("hands a failed load to the error boundary and loads again on the next open", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    const { AnswerEvidence } = await freshParts();
    chunk.fails = 1;
    const first = render(<AnswerEvidence {...props} />, { wrapper: Boundary });
    expect(await screen.findByText("Closed")).toBeInTheDocument();
    first.unmount();
    render(<AnswerEvidence {...props} />, { wrapper: Boundary });
    expect(await screen.findByText("The evidence")).toBeInTheDocument();
  });

  it("drops a failed idle fetch with a warning, and the part still loads when it's shown", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const { AnswerEvidence, warmLateParts } = await freshParts();
    chunk.fails = 1;
    await warmLateParts();
    expect(warn).toHaveBeenCalledOnce();
    render(<AnswerEvidence {...props} />, { wrapper: Boundary });
    expect(await screen.findByText("The evidence")).toBeInTheDocument();
  });
});
