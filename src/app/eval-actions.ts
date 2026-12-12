"use server";

import { brainJson } from "@/lib/cf/brain-client";
import type { EvalRunStartResponse } from "@/lib/contracts/admin-metrics";
import {
  actionSuccess,
  toPublicAppError,
  type ActionResult,
} from "@/lib/rag/app-errors";

/** Starts a background eval run. Brain refuses while another run is running. */
export async function runEvalsAction(): Promise<ActionResult<EvalRunStartResponse>> {
  try {
    return actionSuccess(await brainJson<EvalRunStartResponse>("/admin/evals/runs", { method: "POST", json: {} }));
  } catch (error) {
    return {
      ok: false,
      error: toPublicAppError(error, {
        code: "INTERNAL_ERROR",
        message: "The eval run couldn't start.",
        retryable: true,
      }),
    };
  }
}
