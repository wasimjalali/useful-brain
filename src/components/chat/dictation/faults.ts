import type { EngineFault } from "./engine";

/** Whether the browser or the runtime ran out of memory. Each names it in its own words, so this reads the words. */
export function outOfMemory(error: unknown): boolean {
  return /out of memory|allocat|bad_alloc|memory access out of bounds/i.test(
    error instanceof Error ? `${error.name} ${error.message}` : String(error),
  );
}

/** Why the runtime didn't start. `reachable`: its files can be fetched, so it's this browser that can't run them. */
export function startFault(error: unknown, reachable: boolean): EngineFault {
  if (outOfMemory(error)) return "memory";
  return reachable ? "unable" : "network";
}

/** Why the model didn't load, in a browser whose runtime did start: no memory, or a file that isn't what it was. */
export const loadFault = (error: unknown): EngineFault => (outOfMemory(error) ? "memory" : "damaged");

/** Why a clip gave no text, once the model had loaded. */
export const textFault = (error: unknown): EngineFault => (outOfMemory(error) ? "memory" : "stopped");
