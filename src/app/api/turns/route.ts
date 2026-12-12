import { askGroundedQuestion } from "@/app/actions";
import { parseAskInput } from "@/lib/chat/ask-input";
import { isSameOriginJsonRequest } from "@/lib/cf/same-origin";
import { actionFailure, AppError } from "@/lib/rag/app-errors";

export const dynamic = "force-dynamic";

/**
 * POST /api/turns: ask a question. The same path as the ask action (Brain
 * POST /turns with the caller's identity), as a route handler: Next runs
 * server actions one at a time per page, so an answer that takes 15 s would
 * hold Stop, feedback and every other action behind it. The body is the ask
 * action's input; the answer is its ActionResult.
 */
export async function POST(request: Request): Promise<Response> {
  if (!isSameOriginJsonRequest(request)) {
    return Response.json(actionFailure(new AppError("FORBIDDEN", "This request isn't allowed.", false)), {
      status: 403,
      headers: { "cache-control": "no-store" },
    });
  }
  let body: unknown;
  try {
    body = await request.json();
  } catch {
    body = null;
  }
  const input = parseAskInput(body);
  if (!input) {
    return Response.json(
      actionFailure(new AppError("VALIDATION_FAILED", "The question could not be read.", false)),
      { status: 400, headers: { "cache-control": "no-store" } },
    );
  }
  return Response.json(await askGroundedQuestion(input), { headers: { "cache-control": "no-store" } });
}
