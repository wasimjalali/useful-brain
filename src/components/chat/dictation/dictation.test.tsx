// The mic in the composer, on the scripted engine: every state, and that nothing a person wrote is ever lost or sent.
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { useState } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { ChatComposer } from "../chat-composer";

import type { DictationEngine } from "./engine";
import { makeScriptedEngine, type DictationScript } from "./scripted-engine";

const track = { stop: vi.fn(), onended: null as (() => void) | null };
const getUserMedia = vi.fn();
let permission: PermissionState;
let reduced: boolean;

beforeEach(() => {
  track.stop.mockClear();
  getUserMedia.mockReset().mockImplementation(async () => ({ getTracks: () => [track] }));
  permission = "granted";
  reduced = true;
  vi.stubGlobal("matchMedia", (query: string) => ({
    matches: reduced && query.includes("reduced-motion"),
    addEventListener() {},
    removeEventListener() {},
  }));
  vi.stubGlobal("AudioWorkletNode", class {});
  vi.stubGlobal("Worker", class {});
  vi.stubGlobal(
    "ResizeObserver",
    class {
      observe() {}
      disconnect() {}
      unobserve() {}
    },
  );
  vi.stubGlobal(
    "DOMMatrixReadOnly",
    class {
      m41 = 0;
    },
  );
  for (const [name, value] of Object.entries({
    mediaDevices: { getUserMedia },
    storage: {
      getDirectory: async () => {
        throw new DOMException("x", "NotFoundError");
      },
    },
    locks: {},
    permissions: { query: async () => ({ state: permission }) },
    onLine: true,
  }))
    Object.defineProperty(navigator, name, { configurable: true, value });
  // jsdom has no animations. Each one here is over at once.
  Element.prototype.animate = function () {
    const animation = { cancel() {}, onfinish: null as (() => void) | null };
    queueMicrotask(() => animation.onfinish?.());
    return animation as unknown as Animation;
  };
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

const onSend = vi.fn();
const onStop = vi.fn();
const notify = vi.fn();
type Props = { script?: DictationScript; draft?: string; pending?: boolean; titles?: string[]; scope?: boolean };

/** The composer as the chat page holds it. `set` changes the draft from outside, as a question that comes back does. */
function show({ script = {}, draft = "", pending = false, titles = [], scope = false }: Props = {}) {
  onSend.mockClear();
  onStop.mockClear();
  notify.mockClear();
  let engine: DictationEngine | null = null;
  const make = async () => (engine ??= makeScriptedEngine({ finishMs: 0, ...script }));
  const option = { notify, titles: () => titles, engine: make };
  let set!: (value: string) => void;
  function Page() {
    const [value, setValue] = useState(draft);
    set = setValue;
    return (
      <ChatComposer
        dictation={option}
        onChange={setValue}
        onSend={onSend}
        onStop={onStop}
        pending={pending}
        placeholder="Ask anything"
        scope={scope ? { title: "Travel Policy", onDrop: () => {} } : undefined}
        value={value}
      />
    );
  }
  const view = render(<Page />);
  return { ...view, set: (value: string) => act(() => set(value)), form: view.container.querySelector("form")! };
}

const field = () => screen.getByRole<HTMLTextAreaElement>("textbox", { name: "Question" });
const mic = () => document.querySelector<HTMLButtonElement>("[data-composer-mic]")!;
const press = async (name = "Dictate") => {
  fireEvent.click(screen.getByRole("button", { name }));
  await act(async () => {});
};
/** Presses the mic and waits until it's Finish. */
async function start() {
  await press();
  await screen.findByRole("button", { name: "Finish" });
}
const key = (name: string, at: Element = document.activeElement ?? document.body, more: KeyboardEventInit = {}) =>
  fireEvent.keyDown(at, { key: name, ...more });
const idle = () => waitFor(() => expect(document.querySelector("[data-dictation]")).toBeNull());
const off = () => expect(track.stop).toHaveBeenCalled();

describe("the mic", () => {
  it("isn't there without the option, or in a browser that can't dictate", () => {
    const { unmount } = render(
      <ChatComposer onChange={() => {}} onSend={() => {}} pending={false} placeholder="Ask" value="" />,
    );
    expect(mic()).toBeNull();
    unmount();
    vi.stubGlobal("AudioWorkletNode", undefined);
    show();
    expect(mic()).toBeNull();
  });
});

describe("a dictation", () => {
  it("records, says so, and writes the text into the empty field with the caret after it", async () => {
    const { form } = show();
    await start();
    expect(form).toHaveAttribute("data-dictation", "recording");
    expect(form).toHaveTextContent("Listening. Enter to finish, Esc to cancel");
    expect(screen.getByRole("timer")).toHaveTextContent("0:00");
    expect(mic()).toHaveFocus();
    await press("Finish");
    await idle();
    expect(field()).toHaveValue("What does section 7.3(b) of the data retention policy say?");
    expect(field()).toHaveFocus();
    expect(field().selectionStart).toBe(field().value.length);
    off();
    expect(screen.getByRole("status")).toHaveTextContent("Text added.");
    expect(onSend).not.toHaveBeenCalled();
  });

  it("goes in at the cursor, replaces a selection and stays inside the sentence", async () => {
    const { form } = show({ draft: "Compare the old plan and the new one", script: { text: "The travel policy." } });
    field().focus();
    field().setSelectionRange(8, 20);
    await start();
    // The box opens for the words beside the trace, and the draft is still drawn.
    expect(form).toHaveAttribute("data-boxed");
    expect(form.querySelector(".dictation-selected")).toHaveTextContent("the old plan");
    await press("Finish");
    await idle();
    expect(field()).toHaveValue("Compare the travel policy and the new one");
  });

  it("puts near misses of a title right, as the browser's own edits, so Undo brings back what was heard", async () => {
    const typed: string[] = [];
    // What a browser does: it replaces the selection and tells the page.
    document.execCommand = vi.fn((_: string, __?: boolean, text = "") => {
      const area = document.activeElement as HTMLTextAreaElement;
      const next = area.value.slice(0, area.selectionStart) + text + area.value.slice(area.selectionEnd);
      const caret = area.selectionStart + text.length;
      Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!.call(area, next);
      area.setSelectionRange(caret, caret);
      typed.push(next);
      return fireEvent.input(area);
    });
    show({ draft: "Is it in", titles: ["Subprocessor Register"], script: { text: "The subprocesser register?" } });
    field().focus();
    field().setSelectionRange(8, 8);
    await start();
    await press("Finish");
    await idle();
    expect(typed).toEqual(["Is it in the subprocesser register?", "Is it in the subprocessor register?"]);
    expect(field()).toHaveValue("Is it in the subprocessor register?");
    // @ts-expect-error jsdom has none.
    delete document.execCommand;
  });

  it("is cut to the limit, and says so", async () => {
    const draft = "a ".repeat(995).trim();
    show({ draft, script: { text: "one two three four five" } });
    field().setSelectionRange(draft.length, draft.length);
    await start();
    await press("Finish");
    await idle();
    expect(field().value.endsWith(" a one two th")).toBe(true);
    expect(field().value).toHaveLength(2000);
    expect(document.querySelector("form")).toHaveTextContent("Your dictation was cut to fit 2,000 characters");
  });

  it("doesn't record when there's no room left", async () => {
    show({ draft: "a".repeat(2000) });
    await press();
    await waitFor(() =>
      expect(document.querySelector("[data-dictation-row]")).toHaveTextContent("already 2,000 characters"),
    );
    expect(getUserMedia).not.toHaveBeenCalled();
  });
});

describe("the keys", () => {
  it("Enter finishes and never sends, nor does a held or a quick second one", async () => {
    show();
    await start();
    key("Enter");
    await idle();
    expect(field().value).not.toBe("");
    key("Enter", field(), { repeat: true });
    key("Enter", field());
    expect(onSend).not.toHaveBeenCalled();
    await new Promise((resolve) => setTimeout(resolve, 450));
    key("Enter", field());
    expect(onSend).toHaveBeenCalledTimes(1);
  });

  it.each(["Escape", "Cancel"])("%s brings back the draft and its selection", async (how) => {
    show({ draft: "Compare the plans" });
    field().focus();
    field().setSelectionRange(8, 11);
    await start();
    if (how === "Escape") key("Escape");
    else await press("Cancel dictation");
    await idle();
    off();
    expect(field()).toHaveValue("Compare the plans");
    expect(field()).toHaveFocus();
    expect([field().selectionStart, field().selectionEnd]).toEqual([8, 11]);
  });

  it("leaves the keys of a window over the page alone, and its focus", async () => {
    show();
    await start();
    const search = document.body.appendChild(document.createElement("div"));
    search.setAttribute("role", "dialog");
    const input = search.appendChild(document.createElement("input"));
    input.focus();
    expect(key("Enter", input)).toBe(true);
    expect(key("Escape", input)).toBe(true);
    expect(mic()).toHaveAccessibleName("Finish");
    await press("Finish");
    await idle();
    expect(field().value).toContain("7.3(b)");
    expect(input).toHaveFocus();
    search.remove();
  });
});

describe("while an answer runs", () => {
  it("Stop keeps working, and Send waits for the dictation", async () => {
    show({ pending: true });
    await start();
    fireEvent.click(screen.getByRole("button", { name: "Stop" }));
    expect(onStop).toHaveBeenCalledTimes(1);
    expect(mic()).toHaveAccessibleName("Finish");
    await press("Finish");
    await idle();
    expect(field().value).not.toBe("");
  });

  it("a question that comes back into the field stays there, and the speech goes after it", async () => {
    const { set } = show({ script: { text: "And since when?" } });
    await start();
    set("What's the refund window?");
    await press("Finish");
    await idle();
    expect(field()).toHaveValue("What's the refund window? And since when?");
  });

  it("Send is off until the text is in", async () => {
    show({ draft: "Half a question" });
    await start();
    expect(screen.getByRole("button", { name: "Send" })).toBeDisabled();
    key("Escape");
    await idle();
    expect(screen.getByRole("button", { name: "Send" })).toBeEnabled();
  });
});

describe("the microphone", () => {
  it.each([
    ["NotAllowedError", /microphone is blocked/],
    ["NotFoundError", /Couldn't find a microphone/],
    ["NotReadableError", /in use by another app/],
  ])("%s is told, and the draft stays", async (name, words) => {
    getUserMedia.mockRejectedValue(new DOMException("x", name));
    show({ draft: "My draft" });
    await press();
    expect(await screen.findByRole("alert")).toHaveTextContent(words);
    expect(field()).toHaveValue("My draft");
    fireEvent.click(screen.getByRole("button", { name: "Dismiss" }));
    expect(screen.queryByRole("alert")).toBeNull();
    expect(field()).toHaveFocus();
  });

  it("goes off when the composer leaves the page", async () => {
    const { unmount } = show();
    await start();
    unmount();
    off();
  });

  it("that goes away by itself finishes the dictation", async () => {
    show();
    await start();
    await act(async () => track.onended!());
    await idle();
    expect(field().value).not.toBe("");
  });
});

describe("what goes wrong", () => {
  it.each([
    ["error", /Couldn't turn that into text/],
    ["slow", /Try again with a shorter question/],
    ["loading", /too long to load/],
    ["stopped", /stopped working/],
    ["memory", /Close some tabs/],
    ["damaged", /were damaged/],
    ["unable", /can't run dictation/],
    ["network", /Check your connection/],
  ] as const)("a dictation that fails (%s) says why and keeps the draft", async (fails, words) => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    show({ draft: "My draft", script: { fails } });
    await start();
    await press("Finish");
    expect(await screen.findByRole("alert")).toHaveTextContent(words);
    expect(field()).toHaveValue("My draft");
    fireEvent.change(field(), { target: { value: "My draft goes on" } });
    expect(screen.queryByRole("alert")).toBeNull();
    vi.restoreAllMocks();
  });

  it("a model that can't load is told while they talk, with the microphone off", async () => {
    show({ script: { loadFails: { afterMs: 20, fault: "memory" } } });
    await start();
    expect(await screen.findByRole("alert")).toHaveTextContent(/Close some tabs/);
    off();
    expect(mic()).toHaveAccessibleName("Dictate");
  });

  it("nothing heard isn't an error", async () => {
    show({ script: { silent: true } });
    await start();
    await press("Finish");
    expect(await screen.findAllByText(/Didn't hear anything/)).not.toHaveLength(0);
    expect(screen.queryByRole("alert")).toBeNull();
  });
});

describe("the clock", () => {
  it("counts the last ten seconds down, then finishes by itself and says so", async () => {
    show();
    vi.useFakeTimers({ toFake: ["setInterval", "clearInterval", "setTimeout", "clearTimeout", "performance"] });
    fireEvent.click(mic());
    await act(async () => vi.advanceTimersByTimeAsync(100));
    expect(mic()).toHaveAccessibleName("Finish");
    await act(async () => vi.advanceTimersByTimeAsync(4_200));
    expect(screen.getByRole("timer")).toHaveTextContent("0:04");
    expect(document.querySelector("form")).toHaveTextContent("Enter to finish, Esc to cancel");
    await act(async () => vi.advanceTimersByTimeAsync(47_000));
    expect(screen.getByRole("timer")).toHaveTextContent(/^\ds left$/);
    await act(async () => vi.advanceTimersByTimeAsync(10_000));
    expect(field().value).not.toBe("");
    expect(document.querySelector("form")).toHaveTextContent("Stopped at one minute");
  });

  it("asks about the microphone after four silent seconds", async () => {
    show({ script: { silent: true } });
    vi.useFakeTimers({ toFake: ["setInterval", "clearInterval", "setTimeout", "clearTimeout", "performance"] });
    fireEvent.click(mic());
    await act(async () => vi.advanceTimersByTimeAsync(4_300));
    expect(document.querySelector("form")).toHaveTextContent("No sound yet. Is your microphone on?");
  });
});

describe("setting it up", () => {
  const panel = () => screen.getByRole("group", { name: "Set up dictation" });
  const setUp = (script: DictationScript = {}, more: Props = {}) =>
    show({ ...more, script: { model: "none", downloadMs: 100, loadMs: 20, ...script } });

  it("asks first and downloads nothing until then", async () => {
    setUp();
    await press();
    expect(panel()).toHaveTextContent("284 MB, one time. Your voice never leaves this computer.");
    expect(within(panel()).getByRole("button", { name: "Download and start" })).toHaveFocus();
    expect(within(panel()).getByRole("link", { name: "Licence" })).toHaveAttribute(
      "href",
      "/api/dictation/model/LICENSE",
    );
    expect(getUserMedia).not.toHaveBeenCalled();
    fireEvent.click(within(panel()).getByRole("button", { name: "Not now" }));
    expect(screen.queryByRole("group", { name: "Set up dictation" })).toBeNull();
    expect(field()).toHaveFocus();
  });

  it("downloads, says Ready and starts by itself for someone who waited", async () => {
    setUp();
    await press();
    fireEvent.click(screen.getByRole("button", { name: "Download and start" }));
    await waitFor(() => expect(within(panel()).getByRole("progressbar")).toBeInTheDocument());
    await waitFor(() => expect(panel()).toHaveTextContent("Just start talking"));
    await waitFor(() => expect(mic()).toHaveAccessibleName("Finish"), { timeout: 2000 });
    expect(document.querySelector("form")).toHaveTextContent("Start talking.");
  });

  it("never opens the microphone for someone who typed meanwhile: the mic waits, tinted", async () => {
    setUp();
    await press();
    fireEvent.click(screen.getByRole("button", { name: "Download and start" }));
    await waitFor(() => expect(panel()).toHaveTextContent("Downloading"));
    fireEvent.change(field(), { target: { value: "Typing on" } });
    await waitFor(() => expect(mic()).toHaveAttribute("data-armed"));
    expect(getUserMedia).toHaveBeenCalledTimes(1);
    expect(screen.queryByRole("group", { name: "Set up dictation" })).toBeNull();
    expect(field()).toHaveValue("Typing on");
  });

  it("carries on behind a press outside, shown on the mic", async () => {
    setUp({ downloadMs: 60_000 });
    await press();
    fireEvent.click(screen.getByRole("button", { name: "Download and start" }));
    await waitFor(() => expect(panel()).toHaveTextContent("Downloading"));
    fireEvent.pointerDown(document.body);
    expect(screen.queryByRole("group", { name: "Set up dictation" })).toBeNull();
    expect(mic().getAttribute("aria-label")).toMatch(/^Setting up, \d+%$/);
    await press(mic().getAttribute("aria-label")!);
    fireEvent.click(within(panel()).getByRole("button", { name: "Cancel" }));
    expect(mic()).toHaveAccessibleName("Dictate");
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it.each([
    ["failed", "50% is saved, so it won't start over"],
    ["full", "Dictation needs 284 MB. Free some up, then try again."],
  ] as const)("a download that stops (%s) says so, and trying again carries on", async (as, words) => {
    setUp({ stopAt: { share: 0.5, as } });
    await press();
    fireEvent.click(screen.getByRole("button", { name: "Download and start" }));
    await waitFor(() => expect(panel()).toHaveTextContent(words));
    fireEvent.click(within(panel()).getByRole("button", { name: "Try again" }));
    await waitFor(() => expect(mic()).toHaveAccessibleName("Finish"), { timeout: 2000 });
  });

  it("a browser that can't start the model says so before it downloads it", async () => {
    setUp({ stopAt: { share: 0, as: "unable" } });
    await press();
    fireEvent.click(screen.getByRole("button", { name: "Download and start" }));
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "This browser can't run dictation. Use a current Chrome or Edge.",
    );
    await press();
    expect(screen.getByRole("alert")).toHaveTextContent("can't run dictation");
  });

  it.each([
    ["in the panel", false],
    ["after a press outside it", true],
  ])("files that turn out damaged say so %s, and setting it up again works", async (_, outside) => {
    setUp({ stopAt: { share: 1, as: "none" } });
    await press();
    fireEvent.click(screen.getByRole("button", { name: "Download and start" }));
    await waitFor(() => expect(panel()).toHaveTextContent("Downloading"));
    if (outside) fireEvent.pointerDown(document.body);
    expect(await screen.findByRole("alert")).toHaveTextContent("Press the mic to set it up again.");
    expect(screen.queryByRole("group", { name: "Set up dictation" })).toBeNull();
    expect(mic()).toHaveAccessibleName("Dictate");
    await press();
    expect(panel()).toHaveTextContent("284 MB, one time.");
  });

  it("tells a screen reader each step, in a place that was there before the words", async () => {
    setUp({ stopAt: { share: 0.5, as: "full" } });
    await press();
    const says = within(panel()).getByRole("status");
    expect(says).toHaveTextContent(/^Set up dictation$/);
    fireEvent.click(screen.getByRole("button", { name: "Download and start" }));
    await waitFor(() => expect(says).toHaveTextContent(/^Downloading dictation$/));
    await waitFor(() => expect(says).toHaveTextContent(/^Not enough space on this computer$/));
    expect(within(panel()).getByRole("status")).toBe(says);
  });

  it("needs a connection once", async () => {
    Object.defineProperty(navigator, "onLine", { configurable: true, value: false });
    setUp();
    await press();
    expect(await screen.findByRole("alert")).toHaveTextContent("Connect to the internet once");
  });

  it("a toast says it's ready when the composer that asked is gone", async () => {
    const first = setUp({ downloadMs: 200 });
    await press();
    fireEvent.click(screen.getByRole("button", { name: "Download and start" }));
    await waitFor(() => expect(panel()).toHaveTextContent("Downloading"));
    first.unmount();
    await waitFor(() => expect(notify).toHaveBeenCalledWith("Dictation is ready"));
  });
});

it("moves with motion on, and ends in the same place", async () => {
  reduced = false;
  show({ draft: "Compare", script: { text: "The plans." } });
  await start();
  await press("Finish");
  await idle();
  expect(field()).toHaveValue("Compare the plans.");
  await waitFor(() => expect(document.querySelector("[data-layered], [data-morphing]")).toBeNull());
});
