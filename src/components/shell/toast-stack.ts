/** One toast. `onUndo` puts back what it announced; `onDone` runs once it leaves any other way. */
export type Toast = {
  id: number;
  text: string;
  /** A toast with the same key replaces this one in place. */
  key?: string;
  /** How long it stays, in ms, not counting time paused. */
  ms: number;
  tone?: "info" | "error";
  onUndo?: () => void;
  onDone?: () => void;
};

export const MAX_TOASTS = 4;

export type StackChange = { toasts: Toast[]; removed: Toast[] };

/**
 * Adds a toast at the bottom. The same key replaces that toast in place. Over MAX_TOASTS the oldest toast without Undo
 * leaves, else the oldest: the stack never grows past MAX_TOASTS. `removed` lists what left, so its `onDone` runs.
 */
export function pushToast(toasts: readonly Toast[], toast: Toast): StackChange {
  const same = toast.key === undefined ? -1 : toasts.findIndex((item) => item.key === toast.key);
  if (same >= 0) {
    return { toasts: toasts.map((item, index) => (index === same ? toast : item)), removed: [toasts[same]] };
  }
  const list = [...toasts, toast];
  const removed: Toast[] = [];
  while (list.length > MAX_TOASTS) {
    const older = list.slice(0, -1);
    const out = Math.max(0, older.findIndex((item) => !item.onUndo));
    removed.push(...list.splice(out, 1));
  }
  return { toasts: list, removed };
}

/** Removes the toast with this id or key, if it's still there. */
export function dropToast(toasts: readonly Toast[], idOrKey: number | string): StackChange {
  const removed = toasts.filter((item) => item.id === idOrKey || item.key === idOrKey);
  return { toasts: toasts.filter((item) => !removed.includes(item)), removed };
}
