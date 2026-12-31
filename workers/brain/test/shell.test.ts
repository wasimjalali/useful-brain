import { env } from "cloudflare:workers";
import { beforeAll, describe, expect, it } from "vitest";

import type { CorpusStatus, ShellResponse } from "../../../src/lib/contracts/shell";
import { listRecentConversations } from "../../../src/lib/store/conversation-queries";
import { loadCorpusStatus, loadKnowledgeInventory } from "../../../src/lib/store/knowledge-inventory";
import { call, personaCookies, seedTurn } from "./admin-helpers";
import { seedCorpus, type PersonaId } from "./seed";

let cookies: Record<PersonaId, string>;

beforeAll(async () => {
  cookies = await personaCookies();
  await seedTurn({ id: "shell-turn", owner: "member-maya", question: "Where is the VPN guide?", at: Date.now() - 1000 });
});

async function json<T>(path: string, cookie: string): Promise<T> {
  const response = await call(path, cookie);
  expect(response.status, path).toBe(200);
  return (await response.json()) as T;
}

/** Everything but the time the status was read, which differs between two calls. */
function withoutClock<T extends { embeddingStorageStatus: { lastEmbeddedAt: number | null } }>(value: T) {
  return { ...value, embeddingStorageStatus: { ...value.embeddingStorageStatus, lastEmbeddedAt: null } };
}

// Runs first: its first case needs a corpus database with nothing seeded yet.
describe("loadCorpusStatus", () => {
  it("matches the inventory's status with no corpus, an active generation and a newer ready one", async () => {
    const same = async () => {
      const status = await loadCorpusStatus(env.CORPUS_DB, "keyword");
      const inventory = await loadKnowledgeInventory(env.CORPUS_DB, "keyword");
      expect(withoutClock(status)).toEqual(
        withoutClock({ embeddingStorageStatus: inventory.embeddingStorageStatus, retrievalMode: inventory.retrievalMode }),
      );
    };
    await same();
    const { generationId } = await seedCorpus();
    await same();
    await env.CORPUS_DB.prepare(
      `INSERT INTO corpus_generations (id, state, created_at, updated_at) VALUES ('g-ready-later', 'ready', ?, ?)`,
    )
      .bind(Date.now() + 1, Date.now() + 1)
      .run();
    await same();
    // The live documents still answer while a draft waits, so chat stays open.
    expect((await loadCorpusStatus(env.CORPUS_DB, "keyword")).embeddingStorageStatus).toMatchObject({
      activeVersionId: generationId,
      readyVersionId: "g-ready-later",
      corpusStatus: "active",
    });
  });
});

describe("GET /shell", () => {
  it("is refused without a session", async () => {
    expect((await call("/shell")).status).toBe(401);
  });

  it("returns what /whoami and /workspace return, the recent conversations, and no corpus state for a member", async () => {
    const cookie = cookies["member-maya"];
    const shell = await json<ShellResponse>("/shell", cookie);
    expect(shell.identity).toEqual(await json("/whoami", cookie));
    expect(shell.conversations).toEqual(await listRecentConversations(env.OPERATIONS_DB, "member-maya"));
    expect(shell.workspace).toEqual(await json("/workspace", cookie));
    expect(shell.conversations.map((conversation) => conversation.id)).toContain("conv-shell-turn");
    expect(shell.corpus).toBeNull();
    expect(shell.canInvite).toBe(false);
  });

  it("gives an admin the same corpus status /knowledge reports, without the inventory", async () => {
    await seedCorpus();
    const cookie = cookies["member-jordan"];
    const shell = await json<ShellResponse>("/shell", cookie);
    const knowledge = await json<CorpusStatus>("/knowledge", cookie);
    expect(shell.corpus).not.toBeNull();
    expect(shell.canInvite).toBe(true);
    expect(withoutClock(shell.corpus!)).toEqual(
      withoutClock({ embeddingStorageStatus: knowledge.embeddingStorageStatus, retrievalMode: knowledge.retrievalMode }),
    );
    expect(Object.keys(shell.corpus!).sort()).toEqual(["embeddingStorageStatus", "retrievalMode"]);
  });
});
