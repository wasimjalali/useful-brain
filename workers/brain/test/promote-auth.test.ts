import { createExecutionContext, waitOnExecutionContext } from "cloudflare:test";
import { env } from "cloudflare:workers";
import { beforeEach, describe, expect, it } from "vitest";

import worker from "../src";
import { seedCorpusDocuments } from "../../../src/lib/store/corpus-seed";
import { CORPUS_DOCUMENTS, seedPrincipals, seedSessionUser } from "./seed";

const IncomingRequest = Request<unknown, IncomingRequestCfProperties>;

async function fetchWorker(request: Request, workerEnv: typeof env = env): Promise<Response> {
  const ctx = createExecutionContext();
  const response = await worker.fetch(request, workerEnv, ctx);
  await waitOnExecutionContext(ctx);
  return response;
}

const sessionEnv = {
  ...env,
  IDENTITY_MODE: "session",
  LOOPBACK_RUNTIME: "false",
  LOOPBACK_SUBJECT: "",
};

describe("knowledge promote authorization", () => {
  beforeEach(async () => {
    await seedPrincipals();
  });

  it("forbids a session user from promoting a nonexistent or foreign generation", async () => {
    const cookie = await seedSessionUser({
      id: "p-promo-user",
      email: "promo-user@example.com",
      name: "Promo User",
      roles: [],
      departments: [],
    });
    const missing = await fetchWorker(
      new IncomingRequest("https://brain.internal/knowledge/promote", {
        method: "POST",
        headers: {
          "content-type": "application/json",
          cookie,
        },
        body: JSON.stringify({ generationId: "g-missing" }),
      }),
      sessionEnv,
    );
    expect(missing.status).toBe(400);
    const foreign = await fetchWorker(
      new IncomingRequest("https://brain.internal/knowledge/promote", {
        method: "POST",
        headers: {
          "content-type": "application/json",
          cookie,
        },
        body: JSON.stringify({ generationId: "g-1" }),
      }),
      {
        ...sessionEnv,
        CORPUS_DB: {
          prepare() {
            const statement = {
              bind() {
                return statement;
              },
              async first() {
                return { id: "g-1", state: "ready" };
              },
              async all() {
                return {
                  results: [
                    {
                      document_id: "upl-p-other-nw_test",
                      path: "users/p-other/nw_test.md",
                      content: "body",
                      chunk_index: 0,
                      access_scope: "private",
                      allowed_roles: "[]",
                      allowed_departments: "[]",
                      metadata: JSON.stringify({ owner_user_id: "p-other" }),
                    },
                  ],
                };
              },
              async run() {
                return { meta: { changes: 0 } };
              },
            };
            return statement;
          },
          async batch() {
            return [];
          },
        },
      },
    );
    expect(foreign.status).toBe(403);
  });

  it("records an admin's promotion, and none for an operator service", async () => {
    const cookie = await seedSessionUser({
      id: "p-promo-admin",
      email: "promo-admin@example.com",
      name: "Promo Admin",
      roles: ["admin"],
      departments: [],
    });
    const operator = await seedSessionUser({
      id: "p-promo-operator",
      email: "promo-operator@example.com",
      name: "Promo Operator",
      roles: ["operator"],
      departments: [],
    });
    const promoted: string[] = [];
    for (const session of [cookie, operator]) {
      const { generationId } = await seedCorpusDocuments({ db: env.CORPUS_DB, documents: CORPUS_DOCUMENTS });
      const response = await fetchWorker(
        new IncomingRequest("https://brain.internal/knowledge/promote", {
          method: "POST",
          headers: { "content-type": "application/json", cookie: session },
          body: JSON.stringify({ generationId }),
        }),
        sessionEnv,
      );
      expect(response.status).toBe(200);
      promoted.push(generationId);
    }
    const { results } = await env.CORPUS_DB.prepare("SELECT action, target_id, admin_principal_id FROM admin_audit").all();
    expect(results).toEqual([{ action: "generation.promote", target_id: promoted[0], admin_principal_id: "p-promo-admin" }]);
  });
});
