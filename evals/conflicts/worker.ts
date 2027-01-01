// Eval-only Worker: forwards one model call to OpenRouter, with the OPENROUTER_API_KEY of its environment.
// Run it locally with `wrangler dev -c evals/conflicts/wrangler.jsonc`; it is never deployed.
import { EMBEDDING_MODEL } from "../../src/lib/embeddings/instructions";
import { createOpenRouterRunner } from "../../src/lib/models/openrouter";
import { CHAT_MODEL_ID } from "../../src/lib/models/selection";

const MODELS = new Set<string>([CHAT_MODEL_ID, EMBEDDING_MODEL]);

type Env = { OPENROUTER_API_KEY: string };

const worker = {
  async fetch(request: Request, env: Env): Promise<Response> {
    if (request.method !== "POST" || new URL(request.url).pathname !== "/run") {
      return new Response("not found", { status: 404 });
    }
    const body = (await request.json()) as { model?: unknown; input?: unknown };
    if (typeof body.model !== "string" || !MODELS.has(body.model)) {
      return new Response("model not allowed", { status: 400 });
    }
    if (!body.input || typeof body.input !== "object") {
      return new Response("input required", { status: 400 });
    }
    try {
      return Response.json(await createOpenRouterRunner({ apiKey: env.OPENROUTER_API_KEY }).run(body.model, body.input as Record<string, unknown>));
    } catch (error) {
      return new Response(error instanceof Error ? error.message : "model call failed", { status: 502 });
    }
  },
};

export default worker;
