import { getCloudflareContext } from "@opennextjs/cloudflare";

import type { BrainService } from "@/lib/cf/service-binding-identity";

/** The scheduled health check (.github/workflows/health.yml). Brain checks its token, so only that header goes along. */
export async function GET(request: Request): Promise<Response> {
  const { env } = await getCloudflareContext({ async: true });
  const brain = (env as { BRAIN?: BrainService }).BRAIN;
  if (!brain) {
    return Response.json({ code: "UNAVAILABLE", message: "Brain is not bound to this web worker." }, { status: 503 });
  }
  const authorization = request.headers.get("authorization");
  return brain.fetch("https://brain.internal/health/deep", { headers: authorization ? { authorization } : {} });
}
