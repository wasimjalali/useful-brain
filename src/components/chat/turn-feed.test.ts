import { describe, expect, it } from "vitest";

import type { TurnEvent } from "@/lib/cf/turn-events";

import {
  FEED_MAX_FAILURES,
  FEED_SILENCE_MS,
  FEED_WAIT_MIN_MS,
  POLL_INTERVAL_MS,
  POLL_NOT_FOUND_LIMIT,
  followTurn,
  pollTurn,
  type EventSourceLike,
} from "./turn-feed";

/** Timers a test moves by hand, and sources it drives. */
function harness() {
  let now = 0;
  const timers = new Map<number, { at: number; fn: () => void }>();
  let nextId = 1;
  const sources: Array<{ url: string; closed: boolean; emit(type: string, data?: unknown): void }> = [];
  return {
    sources,
    after: (fn: () => void, ms: number) => {
      const id = nextId++;
      timers.set(id, { at: now + ms, fn });
      return id;
    },
    cancel: (id: unknown) => void timers.delete(id as number),
    open: (url: string): EventSourceLike => {
      const listeners = new Map<string, Array<(event: { data?: unknown }) => void>>();
      const source = {
        url,
        closed: false,
        emit(type: string, data?: unknown) {
          if (!source.closed) for (const fn of listeners.get(type) ?? []) fn({ data });
        },
      };
      sources.push(source);
      return {
        addEventListener: (type, fn) => listeners.set(type, [...(listeners.get(type) ?? []), fn]),
        close: () => {
          source.closed = true;
        },
      };
    },
    advance(ms: number) {
      const end = now + ms;
      for (;;) {
        const due = [...timers.entries()].filter(([, t]) => t.at <= end).sort((a, b) => a[1].at - b[1].at)[0];
        if (!due) break;
        timers.delete(due[0]);
        now = due[1].at;
        due[1].fn();
      }
      now = end;
    },
  };
}

const turn = (seq: number, kind: TurnEvent["kind"] = "writing") => JSON.stringify({ kind, seq, at: seq });

describe("followTurn", () => {
  it("delivers each step once, in order, and ends after a terminal step", () => {
    const h = harness();
    const seen: number[] = [];
    let fellBack = false;
    followTurn("req-1", { ...h, onEvent: (e) => seen.push(e.seq), onFallback: () => (fellBack = true) });
    expect(h.sources[0].url).toBe("/api/turns/req-1/events?after=0");
    h.sources[0].emit("turn", turn(1, "started"));
    h.sources[0].emit("turn", turn(2));
    h.sources[0].emit("turn", turn(2));
    h.sources[0].emit("turn", "{not json");
    h.sources[0].emit("turn", JSON.stringify({ kind: "token", text: "x", seq: 3, at: 3 }));
    h.sources[0].emit("turn", turn(3, "done"));
    expect(seen).toEqual([1, 2, 3]);
    expect(h.sources[0].closed).toBe(true);
    h.advance(FEED_SILENCE_MS * 2);
    expect(h.sources).toHaveLength(1);
    expect(fellBack).toBe(false);
  });

  it("reopens from the last seq after a drop, waiting longer each time, and replays nothing twice", () => {
    const h = harness();
    const seen: number[] = [];
    followTurn("req-2", { ...h, onEvent: (e) => seen.push(e.seq), onFallback: () => {} });
    h.sources[0].emit("turn", turn(1, "started"));
    h.sources[0].emit("turn", turn(2));
    h.sources[0].emit("error");
    expect(h.sources[0].closed).toBe(true);
    h.advance(FEED_WAIT_MIN_MS - 1);
    expect(h.sources).toHaveLength(1);
    h.advance(1);
    expect(h.sources[1].url).toBe("/api/turns/req-2/events?after=2");
    h.sources[1].emit("turn", turn(2));
    h.sources[1].emit("turn", turn(3));
    expect(seen).toEqual([1, 2, 3]);
  });

  it("a ping keeps a quiet turn alive; silence past the limit counts as a drop", () => {
    const h = harness();
    followTurn("req-3", { ...h, onEvent: () => {}, onFallback: () => {} });
    for (let i = 0; i < 5; i += 1) {
      h.advance(FEED_SILENCE_MS - 1);
      h.sources[0].emit("ping");
    }
    expect(h.sources).toHaveLength(1);
    h.advance(FEED_SILENCE_MS);
    expect(h.sources[0].closed).toBe(true);
    h.advance(FEED_WAIT_MIN_MS);
    expect(h.sources).toHaveLength(2);
  });

  it("falls back after drops in a row with nothing between them", () => {
    const h = harness();
    let fellBack = 0;
    followTurn("req-4", { ...h, onEvent: () => {}, onFallback: () => (fellBack += 1) });
    for (let i = 0; i < FEED_MAX_FAILURES; i += 1) {
      h.sources[i].emit("error");
      h.advance(60_000);
    }
    expect(fellBack).toBe(1);
    expect(h.sources).toHaveLength(FEED_MAX_FAILURES);
    expect(h.sources.every((source) => source.closed)).toBe(true);
  });

  it("a message between drops starts the count over", () => {
    const h = harness();
    let fellBack = 0;
    followTurn("req-5", { ...h, onEvent: () => {}, onFallback: () => (fellBack += 1) });
    for (let i = 0; i < FEED_MAX_FAILURES * 2; i += 1) {
      h.sources[i].emit("ping");
      h.sources[i].emit("error");
      h.advance(FEED_WAIT_MIN_MS);
    }
    expect(fellBack).toBe(0);
  });

  it("stop closes the stream and cancels a pending reconnect", () => {
    const h = harness();
    const stop = followTurn("req-6", { ...h, onEvent: () => {}, onFallback: () => {} });
    h.sources[0].emit("error");
    stop();
    h.advance(60_000);
    expect(h.sources).toHaveLength(1);
  });
});

describe("pollTurn", () => {
  it("polls until the turn ends and keeps going through a failed poll", async () => {
    const h = harness();
    const bodies = [new Error("offline"), { stage: "searching", readableDocuments: 3 }, { stage: "done" }];
    const seen: unknown[] = [];
    const fetcher = async () => {
      const next = bodies.shift();
      if (next instanceof Error) throw next;
      return new Response(JSON.stringify(next));
    };
    pollTurn("req-7", {
      ...h,
      fetcher,
      onBody: (body) => {
        seen.push(body);
        return (body as { stage: string }).stage === "done";
      },
    });
    for (let i = 0; i < 4; i += 1) {
      await new Promise((resolve) => setTimeout(resolve, 0));
      h.advance(POLL_INTERVAL_MS);
    }
    expect(seen).toEqual([{ stage: "searching", readableDocuments: 3 }, { stage: "done" }]);
    expect(bodies).toEqual([]);
  });

  it.each([403, 404])("ends the turn as failed after %i answers in a row, and stops", async (status) => {
    const h = harness();
    let polls = 0;
    const fetcher = async () => {
      polls += 1;
      return new Response(JSON.stringify({ code: "NOT_FOUND" }), { status });
    };
    const seen: unknown[] = [];
    pollTurn("req-8", {
      ...h,
      fetcher,
      // Like the chat's onBody: only a done or failed stage ends the turn.
      onBody: (body) => {
        seen.push(body);
        const stage = (body as { stage?: string }).stage;
        return stage === "done" || stage === "failed";
      },
    });
    for (let i = 0; i < POLL_NOT_FOUND_LIMIT + 3; i += 1) {
      await new Promise((resolve) => setTimeout(resolve, 0));
      h.advance(POLL_INTERVAL_MS);
    }
    expect(seen).toEqual([{ stage: "failed" }]);
    expect(polls).toBe(POLL_NOT_FOUND_LIMIT);
  });

  it("rides out a 404 that races the turn's creation", async () => {
    const h = harness();
    const answers: Array<[number, unknown]> = [
      [404, { code: "NOT_FOUND" }],
      [404, { code: "NOT_FOUND" }],
      [200, { stage: "searching", readableDocuments: 3 }],
      [404, { code: "NOT_FOUND" }],
      [200, { stage: "done" }],
    ];
    const seen: unknown[] = [];
    pollTurn("req-9", {
      ...h,
      fetcher: async () => {
        const [status, body] = answers.shift()!;
        return new Response(JSON.stringify(body), { status });
      },
      onBody: (body) => {
        seen.push(body);
        return (body as { stage: string }).stage === "done";
      },
    });
    for (let i = 0; i < 6; i += 1) {
      await new Promise((resolve) => setTimeout(resolve, 0));
      h.advance(POLL_INTERVAL_MS);
    }
    expect(seen).toEqual([{ stage: "searching", readableDocuments: 3 }, { stage: "done" }]);
    expect(answers).toEqual([]);
  });
});
