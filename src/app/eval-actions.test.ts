import { beforeEach, describe, expect, it, vi } from "vitest";

import { AppError } from "@/lib/rag/app-errors";

const brainJson = vi.fn();

vi.mock("@/lib/cf/brain-client", () => ({
  brainJson: (...args: unknown[]) => brainJson(...args),
}));

describe("runEvalsAction", () => {
  beforeEach(() => {
    brainJson.mockReset();
  });

  it("starts a background run on Brain and forwards the started run", async () => {
    const payload = { run: { id: "eval-1", status: "running", total: 10, done: 0 } };
    brainJson.mockResolvedValue(payload);
    const { runEvalsAction } = await import("./eval-actions");

    await expect(runEvalsAction()).resolves.toEqual({ ok: true, data: payload });
    expect(brainJson).toHaveBeenCalledWith("/admin/evals/runs", { method: "POST", json: {} });
  });

  it("serializes a Brain failure as a stable action error", async () => {
    brainJson.mockRejectedValue(
      new AppError("INTERNAL_ERROR", "The evaluation result could not be saved.", true),
    );
    const { runEvalsAction } = await import("./eval-actions");

    const result = await runEvalsAction();

    expect(result).toEqual({
      ok: false,
      error: {
        code: "INTERNAL_ERROR",
        message: "The evaluation result could not be saved.",
        retryable: true,
      },
    });
  });
});
