import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { useState } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";


import { ChatWorkspace } from "./chat-workspace";
// Turns load this on first use. Compiled here, so a busy machine doesn't spend a test's waits on it.
import "./conversation-turn";
import { makeScriptedEngine } from "./dictation/scripted-engine";
import { NEW_CHAT, readDraft, writeDraft } from "./drafts";
import { EMPTY_LIVE_TURN, type LiveTurn } from "./live-turn";

const SUGGESTIONS = [
  { question: "How long are system logs kept?", department: "Engineering" },
  { question: "What is the first-response target for a P1 ticket?", department: "Support" },
];

function renderWorkspace(props: { pendingQuestion?: string | null }) {
  return render(
    <ChatWorkspace
      hasTurns
      onSubmit={vi.fn()}
      pendingQuestion={props.pendingQuestion ?? null}
      placeholder="Ask"
      live={null}
      startedAt={null}
      ready
      suggestions={SUGGESTIONS}
      title="Chat"
    >
      <p>An answer</p>
    </ChatWorkspace>,
  );
}

describe("ChatWorkspace starter questions", () => {
  it("never shows the starter questions under answers, even when they are loaded", () => {
    const { unmount } = renderWorkspace({});
    expect(screen.queryByText(/How long are system logs kept\?/)).toBeNull();
    unmount();
    renderWorkspace({ pendingQuestion: "Something" });
    expect(screen.queryByText(/How long are system logs kept\?/)).toBeNull();
  });
});

it("a question typed while a new chat's first answer starts moves to that chat's draft", () => {
  const workspace = (draftKey: string) => (
    <ChatWorkspace draftKey={draftKey} hasTurns={false} live={null} onSubmit={vi.fn()} pendingQuestion="First" placeholder="Ask" ready startedAt={null} suggestions={[]} title="">
      {null}
    </ChatWorkspace>
  );
  const { rerender } = render(workspace(NEW_CHAT));
  fireEvent.change(screen.getByLabelText("Question"), { target: { value: "and then" } });
  expect(readDraft(NEW_CHAT)).toBe("and then");
  rerender(workspace("c5"));
  expect(screen.getByLabelText("Question")).toHaveValue("and then");
  expect(readDraft("c5")).toBe("and then");
  expect(readDraft(NEW_CHAT)).toBe("");
  writeDraft("c5", "");
});

it("a draft that repeats an answer doesn't name it once it moves to another chat", () => {
  const onSubmit = vi.fn();
  const workspace = (draftKey: string) => (
    <ChatWorkspace draftKey={draftKey} hasTurns live={null} onSubmit={onSubmit} pendingQuestion={null} placeholder="Ask" ready startedAt={null} suggestions={[]} title="">
      {null}
    </ChatWorkspace>
  );
  writeDraft("c5", "And for Dublin?", "m-old");
  const { rerender } = render(workspace("c5"));
  rerender(workspace("c6"));
  fireEvent.click(screen.getByRole("button", { name: "Send" }));
  expect(onSubmit.mock.calls).toEqual([["And for Dublin?", undefined]]);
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
      live={null}
      startedAt={null}
      ready
      suggestions={SUGGESTIONS}
      title="Chat"
    >
      {hasTurns ? <p>An answer</p> : null}
    </ChatWorkspace>
  );
}

const question = () => screen.getByRole("textbox", { name: "Question" });

it("a dictation outlives a new chat's first question that ends without a turn, and its text lands", async () => {
  const stop = vi.fn();
  vi.stubGlobal("AudioWorkletNode", class {});
  vi.stubGlobal("Worker", class {});
  vi.stubGlobal("matchMedia", () => ({ matches: true, addEventListener() {}, removeEventListener() {} }));
  Element.prototype.animate = function () {
    const animation = { cancel() {}, onfinish: null as (() => void) | null };
    queueMicrotask(() => animation.onfinish?.());
    return animation as unknown as Animation;
  };
  for (const [name, value] of Object.entries({
    mediaDevices: { getUserMedia: async () => ({ getTracks: () => [{ stop, onended: null }] }) },
    storage: { getDirectory: async () => Promise.reject(new DOMException("x", "NotFoundError")) },
    locks: {},
  }))
    Object.defineProperty(navigator, name, { configurable: true, value });
  const engine = makeScriptedEngine({ text: "The travel policy?", finishMs: 0 });
  const dictation = { notify: vi.fn(), engine: async () => engine };
  const workspace = (pendingQuestion: string | null) => (
    <ChatWorkspace dictation={dictation} hasTurns={false} live={null} onSubmit={vi.fn()} pendingQuestion={pendingQuestion} placeholder="Ask" ready startedAt={null} suggestions={SUGGESTIONS} title="">
      {null}
    </ChatWorkspace>
  );
  const { rerender } = render(workspace("First"));
  fireEvent.click(screen.getByRole("button", { name: "Dictate" }));
  const finish = await screen.findByRole("button", { name: "Finish" });
  rerender(workspace(null));
  expect(stop).not.toHaveBeenCalled();
  expect(finish).toBeInTheDocument();
  fireEvent.click(finish);
  await waitFor(() => expect(screen.getByLabelText("Question")).toHaveValue("The travel policy?"));
  // Then the blank chat is back, with the text in its field.
  expect(await screen.findByText(/How long are system logs kept\?/)).toBeInTheDocument();
  expect(screen.getByLabelText<HTMLTextAreaElement>("Question")).toHaveValue("The travel policy?");
  expect(screen.getByLabelText("Question")).toHaveFocus();
  expect(screen.getByLabelText<HTMLTextAreaElement>("Question").selectionStart).toBe("The travel policy?".length);
  vi.unstubAllGlobals();
});

describe("ChatWorkspace composer focus and sending", () => {
  it("starts a new chat with focus in the field, but a saved one leaves focus alone", () => {
    const { unmount } = render(<LiveWorkspace onSubmit={vi.fn()} />);
    expect(screen.getByLabelText("Question")).toHaveFocus();
    unmount();
    render(<LiveWorkspace hasTurns onSubmit={vi.fn()} />);
    expect(screen.getByLabelText("Question")).not.toHaveFocus();
  });

  it("doesn't take focus from a window open over a new chat", () => {
    render(
      <div role="dialog">
        <button type="button">Close</button>
      </div>,
    );
    const close = screen.getByRole("button", { name: "Close" });
    close.focus();
    render(<LiveWorkspace onSubmit={vi.fn()} />);
    expect(close).toHaveFocus();
  });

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

/**
 * A pretend layout for the thread, since jsdom has none: the scroller shows 400px of a thread `height` tall, and
 * scrolling moves it. Elements inside the scroller report the thread's box, the scroller its own; every other element
 * keeps jsdom's values. ResizeObservers fire only when `grow` says the thread changed size.
 */
function threadLayout(initialHeight: number) {
  const VIEW = 400;
  let height = initialHeight;
  let top = 0;
  const max = () => Math.max(0, height - VIEW);
  const isScroller = (el: Element) => el.matches('[data-slot$="-viewport"]');
  const scroller = () => document.querySelector<HTMLElement>('[data-slot$="-viewport"]')!;
  const proto = Element.prototype;
  const original = (name: "scrollTop" | "scrollHeight" | "clientHeight") =>
    Object.getOwnPropertyDescriptor(proto, name)!;
  const saved = {
    scrollTop: original("scrollTop"),
    scrollHeight: original("scrollHeight"),
    clientHeight: original("clientHeight"),
    rect: proto.getBoundingClientRect,
    scrollTo: proto.scrollTo,
    scrollIntoView: proto.scrollIntoView,
    observer: globalThis.ResizeObserver,
  };
  const observers = new Set<{ callback: ResizeObserverCallback; self: ResizeObserver }>();

  Object.defineProperty(proto, "scrollTop", {
    configurable: true,
    get(this: Element) {
      return isScroller(this) ? top : saved.scrollTop.get!.call(this);
    },
    set(this: Element, value: number) {
      if (isScroller(this)) top = Math.min(max(), Math.max(0, value));
      else saved.scrollTop.set!.call(this, value);
    },
  });
  Object.defineProperty(proto, "scrollHeight", {
    configurable: true,
    get(this: Element) {
      return isScroller(this) ? Math.max(height, VIEW) : saved.scrollHeight.get!.call(this);
    },
  });
  Object.defineProperty(proto, "clientHeight", {
    configurable: true,
    get(this: Element) {
      return isScroller(this) ? VIEW : saved.clientHeight.get!.call(this);
    },
  });
  proto.getBoundingClientRect = function (this: Element) {
    if (isScroller(this)) return DOMRect.fromRect({ x: 0, y: 0, width: 720, height: VIEW });
    if (this.closest('[data-slot$="-viewport"]')) return DOMRect.fromRect({ x: 0, y: -top, width: 720, height });
    return saved.rect.call(this);
  };
  proto.scrollTo = function (this: Element, options?: ScrollToOptions | number) {
    if (typeof options === "object" && options.top !== undefined) this.scrollTop = options.top;
  };
  // The old thread kept a marker after the last turn and scrolled it into view.
  proto.scrollIntoView = function (this: Element) {
    const owner = this.closest<HTMLElement>('[data-slot$="-viewport"]');
    if (owner) owner.scrollTop = max();
  };
  globalThis.ResizeObserver = class {
    private readonly entry: { callback: ResizeObserverCallback; self: ResizeObserver };
    constructor(callback: ResizeObserverCallback) {
      this.entry = { callback, self: this as unknown as ResizeObserver };
    }
    observe() {
      observers.add(this.entry);
    }
    unobserve() {}
    disconnect() {
      observers.delete(this.entry);
    }
  } as unknown as typeof ResizeObserver;

  return {
    get top() {
      return top;
    },
    /** The reader scrolls the thread with the wheel. */
    scrollTo(next: number) {
      fireEvent.wheel(scroller());
      scroller().scrollTop = next;
      fireEvent.scroll(scroller());
    },
    /** The thread is now `next` tall (a progress line, an answer). */
    grow(next: number) {
      height = next;
      for (const { callback, self } of observers) callback([], self);
    },
    restore() {
      for (const name of ["scrollTop", "scrollHeight", "clientHeight"] as const) {
        Object.defineProperty(proto, name, saved[name]);
      }
      proto.getBoundingClientRect = saved.rect;
      proto.scrollTo = saved.scrollTo;
      proto.scrollIntoView = saved.scrollIntoView;
      globalThis.ResizeObserver = saved.observer;
    },
  };
}

/** Lets a few animation frames pass, so scroll work the thread scheduled has run. */
const frames = () =>
  act(
    () =>
      new Promise<void>((resolve) =>
        requestAnimationFrame(() => requestAnimationFrame(() => requestAnimationFrame(() => resolve()))),
      ),
  );

function Thread({ pendingQuestion, progress }: { pendingQuestion: string | null; progress: LiveTurn | null }) {
  return (
    <ChatWorkspace
      hasTurns
      onSubmit={vi.fn()}
      pendingQuestion={pendingQuestion}
      placeholder="Ask"
      live={progress}
      startedAt={null}
      ready
      suggestions={[]}
      title="Chat"
    >
      <p>An earlier answer</p>
    </ChatWorkspace>
  );
}

describe("ChatWorkspace thread scrolling", () => {
  let layout: ReturnType<typeof threadLayout>;
  afterEach(() => layout.restore());

  it("follows the answer as it grows while the reader is at the bottom", async () => {
    layout = threadLayout(1200);
    const { rerender } = render(<Thread pendingQuestion="Q" progress={{ ...EMPTY_LIVE_TURN, seq: 2, step: "searching", documents: 34 }} />);
    await frames();
    expect(layout.top).toBe(800);

    layout.grow(1500);
    rerender(<Thread pendingQuestion="Q" progress={{ ...EMPTY_LIVE_TURN, seq: 4, step: "reading", passages: 8 }} />);
    await frames();
    expect(layout.top).toBe(1100);
  });

  it("leaves a reader who scrolled up in place until they scroll back down", async () => {
    layout = threadLayout(1200);
    const { rerender } = render(<Thread pendingQuestion="Q" progress={{ ...EMPTY_LIVE_TURN, seq: 2, step: "searching", documents: 34 }} />);
    await frames();
    layout.scrollTo(300);
    await frames();

    layout.grow(1500);
    rerender(<Thread pendingQuestion="Q" progress={{ ...EMPTY_LIVE_TURN, seq: 4, step: "reading", passages: 8 }} />);
    await frames();
    expect(layout.top).toBe(300);

    // The answer lands: still where the reader left it.
    layout.grow(1700);
    rerender(<Thread pendingQuestion={null} progress={null} />);
    await frames();
    expect(layout.top).toBe(300);

    // Back at the bottom, the thread follows again.
    layout.scrollTo(1300);
    await frames();
    layout.grow(1900);
    rerender(<Thread pendingQuestion="Q2" progress={{ ...EMPTY_LIVE_TURN, seq: 2, step: "searching", documents: 34 }} />);
    await frames();
    expect(layout.top).toBe(1500);
  });

  it("brings a reader who scrolled up to the newest turn when they send", async () => {
    layout = threadLayout(1200);
    render(<LiveWorkspace hasTurns onSubmit={vi.fn()} />);
    await frames();
    layout.scrollTo(300);
    await frames();

    layout.grow(1500);
    fireEvent.change(question(), { target: { value: "How long are system logs kept?" } });
    fireEvent.keyDown(question(), { key: "Enter" });
    await frames();
    expect(layout.top).toBe(1100);
  });
});

describe("ChatWorkspace early paragraphs", () => {
  const live = { ...EMPTY_LIVE_TURN, seq: 6, step: "writing" as const, sources: { count: 1, titles: ["Leave Policy"] } };

  it("draws checked paragraphs above the status line, with numbers that open nothing yet, and stays silent", async () => {
    render(
      <Thread
        pendingQuestion="Q"
        progress={{ ...live, paragraphs: [{ text: "Leave lasts sixteen weeks.", citations: ["[4]"] }, { text: "Remote work needs a form.", citations: ["[2]", "[4]"] }] }}
      />,
    );
    const words = await screen.findByText(/Leave lasts sixteen weeks/);
    // The composer has a status of its own, so find the turn's by its words.
    const status = screen.getByText(/^Writing/).closest("[role=status]")!;
    expect(words.compareDocumentPosition(status) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(words.closest("[aria-live]")).toHaveAttribute("aria-live", "off");
    // Numbered by first citation, as the finished answer numbers them.
    await vi.waitFor(() => expect([...document.querySelectorAll(".ub-cite")].map((chip) => chip.textContent)).toEqual(["1", "2", "1"]));
    expect(screen.queryByRole("button", { name: /Citation/ })).toBeNull();
    expect(screen.queryByRole("list", { name: "Sources found" })).toBeNull();
  });
});
