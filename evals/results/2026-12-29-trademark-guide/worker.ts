/** Eval-only Worker, never deployed: one POST runs one recorded search. An entry file may only export its handler. */
import { recordSearch, type Env, type SearchJob } from "./record";

const worker = {
  async fetch(request: Request, env: Env): Promise<Response> {
    if (request.method === "GET") return new Response("ok");
    try {
      return Response.json(await recordSearch(env, (await request.json()) as SearchJob));
    } catch (error) {
      return Response.json({ error: error instanceof Error ? error.message : String(error) }, { status: 502 });
    }
  },
};

export default worker;
