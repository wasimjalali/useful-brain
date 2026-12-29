import { forwardToBrain } from "@/lib/mcp/forward";

export const dynamic = "force-dynamic";

export const GET = (request: Request) => forwardToBrain(request, "/.well-known/oauth-protected-resource/mcp");
