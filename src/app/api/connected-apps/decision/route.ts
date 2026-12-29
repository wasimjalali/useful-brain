import { brainJson } from "@/lib/cf/brain-client";
import { isSameOriginJsonRequest } from "@/lib/cf/same-origin";
import type { ConnectDecision } from "@/lib/contracts/connected-apps";
import { AppError } from "@/lib/rag/app-errors";

export const dynamic = "force-dynamic";

const HEADERS = { "cache-control": "no-store" };
const STATUS: Partial<Record<AppError["code"], number>> = { AUTH_REQUIRED: 401, FORBIDDEN: 403, VALIDATION_FAILED: 400, NOT_FOUND: 404 };

/**
 * POST /api/connected-apps/decision: the answer from the consent page, and only from it. Another site can't send it
 * (the origin check here, and the session cookie is SameSite) and can't frame the page (src/proxy.ts).
 */
export async function POST(request: Request): Promise<Response> {
  if (!isSameOriginJsonRequest(request)) {
    return Response.json({ code: "FORBIDDEN" }, { status: 403, headers: HEADERS });
  }
  let body: { query?: unknown; accountId?: unknown; approve?: unknown } | null;
  try {
    body = await request.json();
  } catch {
    body = null;
  }
  try {
    const { query, accountId, approve } = body ?? {};
    return Response.json(
      await brainJson<ConnectDecision>("/connected-apps/decision", { json: { query, accountId, approve } }),
      { headers: HEADERS },
    );
  } catch (error) {
    if (!(error instanceof AppError)) {
      console.error("connected_app_decision_failed", error instanceof Error ? error.name : "unknown");
    }
    const code = error instanceof AppError ? error.code : "INTERNAL_ERROR";
    return Response.json({ code }, { status: STATUS[code] ?? 503, headers: HEADERS });
  }
}
