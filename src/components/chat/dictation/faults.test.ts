import { describe, expect, it } from "vitest";

import { loadFault, startFault } from "./faults";

describe("why the model didn't start", () => {
  it.each([
    new RangeError("Array buffer allocation failed"),
    new RangeError("WebAssembly.Memory(): could not allocate memory"),
    new WebAssembly.RuntimeError("Aborted(OOM). Out of memory"),
    "std::bad_alloc",
  ])("reads %s as no memory, never as a broken file", (error) => {
    expect(startFault(error, true)).toBe("memory");
    expect(loadFault(error)).toBe("memory");
  });
  it("tells a browser that can't run it from a connection that dropped", () => {
    const error = new Error("no available backend found");
    expect(startFault(error, true)).toBe("unable");
    expect(startFault(error, false)).toBe("network");
  });
  it("blames the files once the runtime runs", () => {
    expect(loadFault(new Error("A dictation file is shorter than its list says."))).toBe("damaged");
    expect(loadFault(new Error("Failed to load model: Protobuf parsing failed."))).toBe("damaged");
  });
});
