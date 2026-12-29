import { forwardToBrain } from "@/lib/mcp/forward";

export const dynamic = "force-dynamic";

/** The read-only MCP server Claude and ChatGPT connect to. Brain checks the token and answers (docs/decisions/0023). */
const forward = (request: Request) => forwardToBrain(request, "/mcp");

export { forward as DELETE, forward as GET, forward as POST };
