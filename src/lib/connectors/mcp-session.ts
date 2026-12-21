const UNTRUSTED_MCP_PREFIX = "UNTRUSTED_MCP_RESULT";

export function frameMcpResult(text: string): string {
  return `${UNTRUSTED_MCP_PREFIX}\n${text}`;
}

export function toolText(result: unknown, maxBytes = 1024 * 1024): string {
  if (!result || typeof result !== "object" || !("content" in result) || !Array.isArray(result.content)) {
    return JSON.stringify({ error: "empty_mcp_result" });
  }
  const encoder = new TextEncoder();
  const parts: string[] = [];
  let bytes = 0;
  for (const part of result.content) {
    const text =
      part && typeof part === "object" && "type" in part && part.type === "text" && "text" in part
        ? String(part.text)
        : "";
    bytes += encoder.encode(text).byteLength;
    if (bytes > maxBytes) {
      throw new Error(`MCP result exceeds ${maxBytes} bytes`);
    }
    parts.push(text);
  }
  return parts.join("");
}
