import { AsyncLocalStorage } from "node:async_hooks";

import { writeOperationalLog } from "../../../../src/lib/cf/operational-log";

/** The request the OAuth library is working on, if it is. */
const working = new AsyncLocalStorage<string>();
const warn = console.warn.bind(console);

// Our logs carry codes. The OAuth library writes warnings as text, with no option for that, so while it works each one
// becomes a coded line. Every other warning goes through as it was.
console.warn = (...args: unknown[]) => {
  const requestId = working.getStore();
  if (requestId === undefined) {
    warn(...args);
    return;
  }
  writeOperationalLog({
    requestId,
    operation: "oauth-library",
    status: "error",
    durationMs: 0,
    errorCode: "LIBRARY_WARNING",
  });
};

/** Runs a call into the OAuth library with its warnings written as codes. */
export function withLibraryWarnings<T>(requestId: string, call: () => Promise<T>): Promise<T> {
  return working.run(requestId, call);
}
