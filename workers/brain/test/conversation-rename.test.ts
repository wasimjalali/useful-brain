import { env } from "cloudflare:workers";
import { beforeAll, describe, expect, it } from "vitest";

import { CHAT_TITLE_MAX } from "../../../src/lib/chat/chat-title";
import { call, seedChatCorpus } from "./chat-helpers";
import { seedPersonas, seedPrincipals, type PersonaId } from "./seed";

let cookies: Record<PersonaId, string>;
let chat: string;

beforeAll(async () => {
  await seedPrincipals();
  cookies = await seedPersonas();
  await seedChatCorpus();
  const turn = await call("/turns", cookies["member-maya"], { json: { question: "How does leave work?", requestId: "rename-1" } });
  chat = ((await turn.json()) as { conversationId: string }).conversationId;
});

const stored = () =>
  env.OPERATIONS_DB.prepare(`SELECT title, updated_at FROM conversations WHERE id = ?`)
    .bind(chat)
    .first<{ title: string; updated_at: number }>();
const rename = (title: unknown, cookie?: string, id = chat) => call(`/conversations/${id}`, cookie, { method: "PATCH", json: { title } });

describe("PATCH /conversations/:id", () => {
  it("renames the owner's chat, cleaned, without moving it up the rail", async () => {
    const before = await stored();
    const response = await rename("  Leave\n in \u0007Lisbon ", cookies["member-maya"]);
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ title: "Leave in Lisbon" });
    expect(await stored()).toEqual({ title: "Leave in Lisbon", updated_at: before!.updated_at });
  });

  it("keeps the name through a later answer", async () => {
    await rename("My name for it", cookies["member-maya"]);
    const turn = await call("/turns", cookies["member-maya"], {
      json: { question: "And sick leave?", conversationId: chat, requestId: "rename-2" },
    });
    expect(turn.status).toBe(200);
    expect((await stored())!.title).toBe("My name for it");
  });

  it("refuses anyone else, an admin too, with the same answer as a chat that isn't there", async () => {
    await rename("Maya's", cookies["member-maya"]);
    const others = [await rename("Mine now", cookies["member-priya"]), await rename("Mine now", cookies["member-jordan"])];
    const missing = await rename("Mine now", cookies["member-priya"], "c-none");
    for (const response of [...others, missing]) expect(response.status).toBe(403);
    expect((await rename("Mine now")).status).toBe(401);
    expect((await stored())!.title).toBe("Maya's");
  });

  it("refuses a name that's empty, too long or not text, and a body that isn't JSON", async () => {
    await rename("Still this", cookies["member-maya"]);
    for (const title of ["", " \u0000 ", "x".repeat(CHAT_TITLE_MAX + 1), 7, null, undefined]) {
      expect((await rename(title, cookies["member-maya"])).status).toBe(400);
    }
    const broken = await call(`/conversations/${chat}`, cookies["member-maya"], { method: "PATCH", rawBody: "{nope" });
    expect(broken.status).toBe(400);
    expect((await stored())!.title).toBe("Still this");
  });
});
