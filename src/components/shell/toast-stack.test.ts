import { describe, expect, it } from "vitest";

import { seededRandom } from "@/test/seeded-random";

import { dropToast, MAX_TOASTS, pushToast, type Toast } from "./toast-stack";

const RUNS = 300;
const KEYS = [undefined, undefined, "saved", "chat-delete-c1", "chat-delete-c2"];

describe("the toast stack", () => {
  it("never holds more than four, keeps keys unique, always shows the newest and loses nothing silently", () => {
    for (let seed = 1; seed <= RUNS; seed += 1) {
      const random = seededRandom(seed);
      let toasts: Toast[] = [];
      let nextId = 1;
      const left = new Set<number>();
      const added = new Set<number>();
      for (let step = 0; step < 30; step += 1) {
        const before = toasts;
        if (random.chance(0.75) || toasts.length === 0) {
          const toast: Toast = {
            id: nextId++,
            text: "t",
            ms: 7000,
            key: random.pick(KEYS),
            ...(random.chance(0.5) ? { onUndo: () => {} } : {}),
          };
          const change = pushToast(toasts, toast);
          toasts = change.toasts;
          added.add(toast.id);
          change.removed.forEach((item) => left.add(item.id));
          expect(toasts.some((item) => item.id === toast.id), `seed ${seed}`).toBe(true);
          expect(toasts.length, `seed ${seed}`).toBeLessThanOrEqual(MAX_TOASTS);
        } else {
          const target = random.pick(toasts);
          const change = dropToast(toasts, random.chance(0.5) || !target.key ? target.id : target.key);
          toasts = change.toasts;
          change.removed.forEach((item) => left.add(item.id));
          expect(change.removed.map((item) => item.id), `seed ${seed}`).toContain(target.id);
        }
        const keys = toasts.map((item) => item.key).filter((key) => key !== undefined);
        expect(new Set(keys).size, `seed ${seed}`).toBe(keys.length);
        // Every toast that was on the stack is either still there or reported as removed, exactly once.
        for (const item of before) {
          expect(toasts.some((next) => next.id === item.id) !== left.has(item.id), `seed ${seed}`).toBe(true);
        }
      }
      for (const id of added) {
        expect(toasts.some((item) => item.id === id) || left.has(id), `seed ${seed}`).toBe(true);
      }
    }
  });

  it("replaces a toast with the same key in place and reports the old one", () => {
    const first: Toast = { id: 1, text: "Saved", key: "saved", ms: 7000 };
    const other: Toast = { id: 2, text: "Chat deleted", ms: 7000 };
    const again: Toast = { id: 3, text: "Saved", key: "saved", ms: 7000 };
    const change = pushToast([first, other], again);
    expect(change.toasts).toEqual([again, other]);
    expect(change.removed).toEqual([first]);
  });

  it("over four, the oldest notice leaves before any toast with Undo", () => {
    const undo = () => {};
    const stack: Toast[] = [
      { id: 1, text: "a", ms: 1, onUndo: undo },
      { id: 2, text: "b", ms: 1 },
      { id: 3, text: "c", ms: 1, onUndo: undo },
      { id: 4, text: "d", ms: 1 },
    ];
    const change = pushToast(stack, { id: 5, text: "e", ms: 1, onUndo: undo });
    expect(change.toasts.map((item) => item.id)).toEqual([1, 3, 4, 5]);
    expect(change.removed.map((item) => item.id)).toEqual([2]);
  });

  it("over four toasts that all have Undo, the oldest leaves", () => {
    const undo = () => {};
    const stack: Toast[] = [1, 2, 3, 4].map((id) => ({ id, text: "x", ms: 1, onUndo: undo }));
    const change = pushToast(stack, { id: 5, text: "y", ms: 1 });
    expect(change.toasts.map((item) => item.id)).toEqual([2, 3, 4, 5]);
    expect(change.removed.map((item) => item.id)).toEqual([1]);
  });
});
