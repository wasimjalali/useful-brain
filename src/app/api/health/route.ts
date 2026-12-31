import { getCloudflareContext } from "@opennextjs/cloudflare";

import { VERSION_HEADER } from "@/lib/cf/version-header";

type HealthEnv = {
  BRAIN?: { fetch(input: Request | string, init?: RequestInit): Promise<Response> };
  /** This version's own details. Its tag is the commit CI deployed; unbound in development. */
  CF_VERSION_METADATA?: { tag: string };
};

/** Public. Says which commit the web Worker and Brain are running, so a deploy can tell its own version from the last one. */
export async function GET(): Promise<Response> {
  const { env } = await getCloudflareContext({ async: true });
  const { BRAIN: brain, CF_VERSION_METADATA: version } = env as HealthEnv;
  if (!brain) {
    return Response.json(
      { code: "UNAVAILABLE", message: "Brain is not bound to this web worker." },
      { status: 503 },
    );
  }
  const answer = await brain.fetch("https://brain.internal/health");
  if (!answer.ok) {
    return answer;
  }
  return Response.json(
    { version: version?.tag ?? "", brain: answer.headers.get(VERSION_HEADER) ?? "" },
    { headers: { "cache-control": "no-store" } },
  );
}
