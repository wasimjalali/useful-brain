import { act, render } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const address = vi.hoisted(() => ({ search: "" }));
vi.mock("next/navigation", () => ({ useSearchParams: () => new URLSearchParams(address.search) }));

import { RUNNING_TURN_MAX_AGE_MS } from "@/lib/cf/turn-events";
import type { RecentChat } from "@/lib/contracts/shell";

import { AnsweringSeed } from "../shell/answering-seed";
import { answeringChats, clearAnswering, markAnswering, resetAnswering, seedAnswering, watchUntilDone } from "./answering-store";

/** The browser's event streams: the test plays the server's side. */
class FakeEventSource {
  static all: FakeEventSource[] = [];
  closed = false;
  private readonly listeners = new Map<string, (event: { data?: unknown }) => void>();
  constructor(readonly url: string) {
    FakeEventSource.all.push(this);
  }
  addEventListener(type: string, listener: (event: { data?: unknown }) => void) {
    this.listeners.set(type, listener);
  }
  close() {
    this.closed = true;
  }
  send(type: string, data = "") {
    act(() => this.listeners.get(type)?.({ data }));
  }
  end(kind: string) {
    this.send("turn", JSON.stringify({ kind, seq: 1, at: 1 }));
  }
}

const streams = () => FakeEventSource.all;
const open = () => streams().filter((stream) => !stream.closed);
const dots = () => [...answeringChats()];
const chat = (id: string, runningRequestId?: string): RecentChat => ({
  id,
  title: id,
  createdAt: 1,
  updatedAt: 1,
  ...(runningRequestId ? { runningRequestId } : {}),
});

beforeEach(() => {
  address.search = "";
  FakeEventSource.all = [];
  vi.stubGlobal("EventSource", FakeEventSource);
});
afterEach(() => {
  resetAnswering();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe("dots from the shell's chat list", () => {
  it.each(["done", "failed", "cancelled"])("follows each running turn and clears only its dot when it's %s", (kind) => {
    render(<AnsweringSeed conversations={[chat("c-1", "r-1"), chat("c-2"), chat("c-3", "r-3")]} />);
    expect(dots()).toEqual(["c-1", "c-3"]);
    expect(streams().map((stream) => stream.url)).toEqual([
      "/api/turns/r-1/events?after=0",
      "/api/turns/r-3/events?after=0",
    ]);
    streams()[0].end(kind);
    expect(dots()).toEqual(["c-3"]);
  });

  it("leaves a turn this tab already follows alone", () => {
    markAnswering("c-1", "r-newer");
    seedAnswering([chat("c-1", "r-old")]);
    seedAnswering([chat("c-1", "r-newer")]);
    expect(streams()).toEqual([]);
    clearAnswering("c-1", "r-newer");
    expect(dots()).toEqual([]);
  });

  it("an open chat that starts following after the seed takes over, so its turn is followed once", () => {
    seedAnswering([chat("c-1", "r-1")]);
    markAnswering("c-1", "r-1");
    expect(open()).toEqual([]);
    expect(dots()).toEqual(["c-1"]);
    // Left while still answering: the background picks it up again.
    watchUntilDone("c-1", "r-1");
    expect(open()).toHaveLength(1);
  });

  it("an old list doesn't bring back the dot of a turn that ended", () => {
    seedAnswering([chat("c-1", "r-1")]);
    streams()[0].end("done");
    seedAnswering([chat("c-1", "r-1")]);
    expect(dots()).toEqual([]);
    expect(open()).toEqual([]);
  });

  it("adds none in View as, and none from that old list once View as ends", () => {
    address.search = "viewAs=member-maya";
    const old = [chat("c-1", "r-1")];
    const { rerender } = render(<AnsweringSeed conversations={old} />);
    expect(dots()).toEqual([]);
    address.search = "";
    rerender(<AnsweringSeed conversations={old} />);
    expect(dots()).toEqual([]);
    rerender(<AnsweringSeed conversations={[chat("c-2", "r-2")]} />);
    expect(dots()).toEqual(["c-2"]);
  });

  it("drops the dot of a turn that never says it ended at the running turn's age limit", () => {
    vi.useFakeTimers();
    seedAnswering([chat("c-1", "r-1")]);
    // Pings keep the stream alive, so only the limit can end it.
    for (let waited = 0; waited < RUNNING_TURN_MAX_AGE_MS - 30_000; waited += 30_000) {
      vi.advanceTimersByTime(30_000);
      open()[0].send("ping");
    }
    expect(dots()).toEqual(["c-1"]);
    vi.advanceTimersByTime(30_000);
    expect(dots()).toEqual([]);
    expect(open()).toEqual([]);
  });
});
