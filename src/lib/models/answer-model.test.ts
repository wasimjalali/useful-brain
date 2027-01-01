import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { liveRuntime } from "../brain/execute-turn";
import { answerConfigVersion, answerReasoningEffort } from "./answer-model";
import { EVAL_CHAT_MODELS } from "./eval-override";
import { ANSWER_REASONING_EFFORT, CHAT_MODEL_ID, EVAL_REASONING_EFFORTS } from "./selection";

/** Another model on the eval list, as a comparison would add one. */
const CANDIDATE = "z-ai/glm-5.3-flash";
beforeEach(() => void (EVAL_CHAT_MODELS as string[]).push(CANDIDATE));
afterEach(() => void (EVAL_CHAT_MODELS as string[]).pop());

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
    expect(loop).toMatchObject({ reasoning: { effort: ANSWER_REASONING_EFFORT } });
    expect(repair).toMatchObject({ reasoning: { effort: "none" } });
  });

  it.each(EVAL_REASONING_EFFORTS)("sends the eval's effort %s instead", async (evalReasoningEffort) => {
    const [loop, repair] = await sent({ evalReasoningEffort });
    expect(loop.reasoning).toEqual({ effort: evalReasoningEffort });
    expect(repair.reasoning).toEqual({ effort: "none" });
  });

  it("sends none to another eval candidate: its own default is what past evals measured", async () => {
    const [loop] = await sent({ evalModelOverride: CANDIDATE });
    expect(loop).not.toHaveProperty("reasoning");
  });

  it("records the effort the calls run at, so two efforts never share a configuration version", () => {
    const versions = EVAL_REASONING_EFFORTS.map((evalReasoningEffort) => answerConfigVersion({ evalReasoningEffort }));
    expect(new Set(versions).size).toBe(EVAL_REASONING_EFFORTS.length);
    expect(answerConfigVersion({})).toMatch(/^real-stack\|.*\|effort-high$/);
    expect(answerConfigVersion({ evalModelOverride: CANDIDATE })).toMatch(/\|effort-default$/);
    expect(answerReasoningEffort({ evalModelOverride: CHAT_MODEL_ID })).toBe("high");
  });
});
