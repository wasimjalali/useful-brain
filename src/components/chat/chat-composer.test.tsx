import { fireEvent, render, screen } from "@testing-library/react";
import { useState, type ComponentProps } from "react";
import { describe, expect, it, vi } from "vitest";

import { ChatComposer } from "./chat-composer";

type ComposerProps = ComponentProps<typeof ChatComposer>;

/** The composer with its value in state, as the workspace holds it. */
function Composer({ initial = "", ...props }: Partial<ComposerProps> & { initial?: string }) {
  const [value, setValue] = useState(initial);
  return (
    <ChatComposer
      onChange={setValue}
      onSend={vi.fn()}
      pending={false}
      placeholder="Ask"
      value={value}
      {...props}
    />
  );
}

/** A busy composer whose Stop marks it stopping, as the chat page does. */
function BusyComposer({ onStop }: { onStop: () => void }) {
  const [stopping, setStopping] = useState(false);
  return (
    <Composer
      onStop={() => {
        onStop();
        setStopping(true);
      }}
      pending
      stopping={stopping}
    />
  );
}

const field = () => screen.getByRole("textbox", { name: "Question" });
const paste = (text: string) => fireEvent.paste(field(), { clipboardData: { getData: () => text } });

describe("ChatComposer keys", () => {
  it("sends on Enter and leaves Shift+Enter to add a line", () => {
    const onSend = vi.fn();
    render(<Composer initial="How long are logs kept?" onSend={onSend} />);
    // fireEvent returns false when a handler called preventDefault, which would swallow the new line.
    expect(fireEvent.keyDown(field(), { key: "Enter", shiftKey: true })).toBe(true);
    expect(onSend).not.toHaveBeenCalled();
    fireEvent.keyDown(field(), { key: "Enter" });
    expect(onSend).toHaveBeenCalledTimes(1);
  });

  it.each([
    ["isComposing is set", { isComposing: true }],
    // WebKit fires the Enter that confirms a candidate after compositionend, with isComposing false.
    ["the key code is 229", { keyCode: 229 }],
  ])("doesn't send on an IME Enter when %s", (_, init) => {
    const onSend = vi.fn();
    render(<Composer initial="日本" onSend={onSend} />);
    fireEvent.keyDown(field(), { key: "Enter", ...init });
    expect(onSend).not.toHaveBeenCalled();
  });

  it.each(["", "   ", "\n\n\t"])("never sends empty or whitespace text (%j)", (text) => {
    const onSend = vi.fn();
    render(<Composer initial={text} onSend={onSend} />);
    fireEvent.keyDown(field(), { key: "Enter" });
    fireEvent.click(screen.getByRole("button", { name: "Send" }));
    expect(screen.getByRole("button", { name: "Send" })).toBeDisabled();
    expect(onSend).not.toHaveBeenCalled();
  });

  it("is disabled until sources are ready", () => {
    const onSend = vi.fn();
    render(<Composer disabled initial="How long are logs kept?" onSend={onSend} />);
    expect(field()).toBeDisabled();
    expect(screen.getByRole("button", { name: "Send" })).toBeDisabled();
    fireEvent.keyDown(field(), { key: "Enter" });
    expect(onSend).not.toHaveBeenCalled();
  });
});

describe("ChatComposer busy state", () => {
  it("turns Send into Stop on the same button", () => {
    const { rerender } = render(<ChatComposer onChange={vi.fn()} onSend={vi.fn()} onStop={vi.fn()} pending={false} placeholder="Ask" value="" />);
    const send = screen.getByRole("button", { name: "Send" });
    rerender(<ChatComposer onChange={vi.fn()} onSend={vi.fn()} onStop={vi.fn()} pending placeholder="Ask" value="" />);
    expect(screen.getByRole("button", { name: "Stop" })).toBe(send);
  });

  it("calls onStop once and is disabled while stopping", () => {
    const onStop = vi.fn();
    render(<BusyComposer onStop={onStop} />);
    const stop = screen.getByRole("button", { name: "Stop" });
    fireEvent.click(stop);
    fireEvent.click(stop);
    expect(onStop).toHaveBeenCalledTimes(1);
    expect(stop).toBeDisabled();
  });

  it("neither sends nor stops on Enter while an answer runs", () => {
    const onSend = vi.fn();
    const onStop = vi.fn();
    render(<Composer initial="Next question" onSend={onSend} onStop={onStop} pending />);
    fireEvent.keyDown(field(), { key: "Enter" });
    expect(onSend).not.toHaveBeenCalled();
    expect(onStop).not.toHaveBeenCalled();
  });

  it("moves focus to the field when a focused Stop is pressed", () => {
    render(<BusyComposer onStop={vi.fn()} />);
    const stop = screen.getByRole("button", { name: "Stop" });
    stop.focus();
    fireEvent.click(stop);
    expect(field()).toHaveFocus();
  });

  it("keeps focus in the composer when the answer ends on a focused Stop", () => {
    const props = { onChange: vi.fn(), onSend: vi.fn(), onStop: vi.fn(), placeholder: "Ask", value: "" };
    const { rerender } = render(<ChatComposer {...props} pending />);
    screen.getByRole("button", { name: "Stop" }).focus();
    rerender(<ChatComposer {...props} pending={false} />);
    expect(field()).toHaveFocus();
  });
});

describe("ChatComposer paste and length", () => {
  it("turns pasted control characters into spaces", () => {
    render(<Composer />);
    // A form feed and a NUL, as text copied from a PDF can carry. Brain refuses a question holding either.
    paste("Leave\fpolicy\u0000summary");
    expect(field()).toHaveValue("Leave policy summary");
  });

  it("caps the field at 2,000 characters and says when a paste was cut", () => {
    render(<Composer initial="Start " />);
    expect(field()).toHaveAttribute("maxLength", "2000");
    // The status region is on the page, empty, before the paste: screen readers miss one that mounts already filled.
    expect(screen.getByRole("status")).toBeEmptyDOMElement();
    (field() as HTMLTextAreaElement).setSelectionRange(6, 6);
    paste("x".repeat(2500));
    expect(field()).toHaveValue(`Start ${"x".repeat(1994)}`);
    expect(screen.getByRole("status")).toHaveTextContent("Your paste was cut to fit 2,000 characters.");
  });

  it("shows a count near the limit and none before it", () => {
    const { unmount } = render(<Composer initial={"x".repeat(1799)} />);
    expect(screen.queryByText(/of 2,000/)).toBeNull();
    unmount();
    render(<Composer initial={"x".repeat(1900)} />);
    expect(screen.getByText("1,900 of 2,000")).toBeInTheDocument();
  });
});

it("the chip shows that its document counts for one question, apart from the title, which is cut first", () => {
  render(<Composer scope={{ title: "Travel Policy", onDrop: vi.fn() }} />);
  const once = screen.getByText(/^· this question/);
  expect(once).toHaveTextContent("· this question only");
  expect(once).toHaveClass("shrink-0");
});

it("the chip's x has a 44px target on a touch screen of any width", () => {
  render(<Composer scope={{ title: "Travel Policy", onDrop: vi.fn() }} />);
  // 20px, and 12px on each side.
  expect(screen.getByRole("button", { name: "Ask about every document instead" })).toHaveClass(
    "size-5",
    "max-md:after:-inset-3",
    "pointer-coarse:after:-inset-3",
  );
});
