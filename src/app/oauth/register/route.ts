import { forwardToBrain } from "@/lib/mcp/forward";

export const dynamic = "force-dynamic";

export const POST = (request: Request) => forwardToBrain(request, "/oauth/register");
