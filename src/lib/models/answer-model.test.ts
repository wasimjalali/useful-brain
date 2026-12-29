import { describe, expect, it } from "vitest";

import { liveRuntime } from "../brain/execute-turn";
import { answerConfigVersion, answerReasoningEffort } from "./answer-model";
import type { ChatBackendConfig } from "./chat-backend";
import { GLM_5_3_FLASH_ID } from "./glm-5-3-flash";
import { ANSWER_REASONING_EFFORT, CHAT_MODEL_ID, EVAL_REASONING_EFFORTS } from "./selection";

const VERTEX = { backend: "vertex-gateway", gateway: {} } as ChatBackendConfig;

/** The payload of one agent-loop call and of one citation-repair call. */
async function sent(choice: Parameters<typeof answerReasoningEffort>[0]) {
  const payloads: Array<Record<string, unknown>> = [];
  const ai = {
    run: async (_model: string, input: Record<string, unknown>) => {
      payloads.push(input);
      return { choices: [{ finish_reason: "stop", message: { content: "ok" } }] };
    },
  };
  const runtime = liveRuntime(ai, choice)!;
  await runtime.stream(runtime.model, { messages: [{ role: "user", content: "hi", timestamp: 1 }] }).result();
  await runtime.repairGroundedAnswer!({ question: "What is the refund window?", evidence: [] });
  return payloads;
}

describe("the answer model's reasoning effort", () => {
  it("sends production's effort with the agent loop, and leaves the repair call with thinking off", async () => {
    expect(ANSWER_REASONING_EFFORT).toBe("high");
    const [loop, repair] = await sent({});
    expect(loop).toMatchObject({ reasoning_effort: ANSWER_REASONING_EFFORT });
    expect(repair).toMatchObject({ chat_template_kwargs: { enable_thinking: false } });
    expect(repair).not.toHaveProperty("reasoning_effort");
  });

  it.each(EVAL_REASONING_EFFORTS)("sends the eval's effort %s instead", async (evalReasoningEffort) => {
    const [loop, repair] = await sent({ evalReasoningEffort });
    expect(loop.reasoning_effort).toBe(evalReasoningEffort);
    expect(repair).not.toHaveProperty("reasoning_effort");
  });

  it("sends none to another eval candidate: its own default is what past evals measured", async () => {
    const [loop] = await sent({ evalModelOverride: GLM_5_3_FLASH_ID });
    expect(loop).not.toHaveProperty("reasoning_effort");
  });

  it("runs Inkling 2 Small at its default, and never sends its repair the toggle that puts reasoning in the answer", async () => {
    const [loop, repair] = await sent({ evalModelOverride: "@cf/thinkingmachines/inkling-2-small" });
    expect(loop).not.toHaveProperty("reasoning_effort");
    expect(loop).not.toHaveProperty("chat_template_kwargs");
    expect(repair).toMatchObject({ reasoning_effort: "low", max_completion_tokens: 4096 });
    expect(repair).not.toHaveProperty("chat_template_kwargs");
  });

  it("records the effort the calls run at, so two efforts never share a configuration version", () => {
    const versions = EVAL_REASONING_EFFORTS.map((evalReasoningEffort) => answerConfigVersion({ evalReasoningEffort }));
    expect(new Set(versions).size).toBe(EVAL_REASONING_EFFORTS.length);
    expect(answerConfigVersion({})).toMatch(/^real-stack\|.*\|effort-high$/);
    expect(answerConfigVersion({ chatBackend: VERTEX })).toMatch(/\|effort-low$/);
    expect(answerConfigVersion({ evalModelOverride: GLM_5_3_FLASH_ID })).toMatch(/\|effort-default$/);
    // An override runs on Workers AI even when the backend is Vertex.
    expect(answerReasoningEffort({ chatBackend: VERTEX, evalModelOverride: CHAT_MODEL_ID })).toBe("high");
  });
});
