/** Resolves once `signal` has aborted: what a fake model call that is stopped, or a deadline, really waits for. */
export function aborted(signal: AbortSignal | undefined): Promise<void> {
  if (!signal) throw new Error("the call was given no abort signal");
  return new Promise((resolve) => {
    if (signal.aborted) resolve();
    else signal.addEventListener("abort", () => resolve(), { once: true });
  });
}
