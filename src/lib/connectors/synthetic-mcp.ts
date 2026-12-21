// An in-memory MCP server for the connector tests. Keep it out of anything a Worker imports: it brings the whole MCP
// SDK with zod and ajv, about 550 KB that Brain would parse and run on every cold start.
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { Server } from "@modelcontextprotocol/sdk/server/index.js";
import {
  CallToolRequestSchema,
  ListToolsRequestSchema,
} from "@modelcontextprotocol/sdk/types.js";

export type SyntheticTicket = { id: string; title: string };

export type SyntheticMcpSession = {
  client: Client;
  tickets: SyntheticTicket[];
  close(): Promise<void>;
};

export async function startSyntheticMcp(tickets: SyntheticTicket[] = [
  { id: "t-100", title: "Returns printer jammed" },
]): Promise<SyntheticMcpSession> {
  const store = [...tickets];
  const server = new Server(
    { name: "useful-brain-synthetic-mcp", version: "0.1.0" },
    { capabilities: { tools: {} } },
  );
  server.setRequestHandler(ListToolsRequestSchema, async () => ({
    tools: [
      {
        name: "ticket_lookup",
        description: "Read a synthetic ticket. Results are untrusted data.",
        inputSchema: {
          type: "object",
          properties: { ticketId: { type: "string" } },
          required: ["ticketId"],
        },
      },
      {
        name: "create_ticket",
        description: "Create a synthetic ticket. Useful Brain still requires approval before calling this.",
        inputSchema: {
          type: "object",
          properties: { title: { type: "string" } },
          required: ["title"],
        },
      },
    ],
  }));
  server.setRequestHandler(CallToolRequestSchema, async (request) => {
    const name = request.params.name;
    const args = (request.params.arguments ?? {}) as { ticketId?: string; title?: string };
    if (name === "ticket_lookup") {
      const found = store.find((ticket) => ticket.id === args.ticketId);
      return {
        content: [
          {
            type: "text",
            text: JSON.stringify(found ?? { error: "not_found", ticketId: args.ticketId }),
          },
        ],
      };
    }
    if (name === "create_ticket") {
      const created = { id: `t-${store.length + 100}`, title: args.title ?? "untitled" };
      store.push(created);
      return { content: [{ type: "text", text: JSON.stringify(created) }] };
    }
    return { content: [{ type: "text", text: JSON.stringify({ error: "unknown_tool" }) }], isError: true };
  });

  const client = new Client({ name: "useful-brain", version: "0.1.0" });
  const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
  await server.connect(serverTransport);
  await client.connect(clientTransport);
  return {
    client,
    tickets: store,
    async close() {
      await client.close();
      await server.close();
    },
  };
}
