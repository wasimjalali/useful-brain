import { createExecutionContext, waitOnExecutionContext } from "cloudflare:test";
import { env } from "cloudflare:workers";
import { beforeAll, describe, expect, it } from "vitest";

import type { DocumentResponse } from "../../../src/lib/contracts/library";
import { seedCorpusDocuments } from "../../../src/lib/store/corpus-seed";
import worker from "../src";
import { CORPUS_DOCUMENTS, seedCorpus, seedPersonas, seedPrincipals, seedSessionUser, type PersonaId } from "./seed";

const IncomingRequest = Request<unknown, IncomingRequestCfProperties>;
const sessionEnv = { ...env, IDENTITY_MODE: "session", LOOPBACK_RUNTIME: "false", LOOPBACK_SUBJECT: "" };

async function call(
  path: string,
  cookie?: string,
  requestId = "11111111-1111-4111-8111-111111111111",
): Promise<Response> {
  const ctx = createExecutionContext();
  const response = await worker.fetch(
    new IncomingRequest(`https://brain.internal${path}`, {
      headers: { ...(cookie ? { cookie } : {}), "x-request-id": requestId },
    }),
    sessionEnv,
    ctx,
  );
  await waitOnExecutionContext(ctx);
  return response;
}

let cookies: Record<PersonaId, string>;
let generationId: string;

beforeAll(async () => {
  await seedPrincipals();
  cookies = await seedPersonas();
  generationId = (await seedCorpus()).generationId;
});

describe("GET /documents/:id access", () => {
  it("needs a session", async () => {
    expect((await call("/documents/doc-public-handbook")).status).toBe(401);
  });

  it("answers a byte-identical 404 for unreadable, unknown, malformed and cross-department ids", async () => {
    const probes: Array<[string, PersonaId]> = [
      ["doc-eng-runbook", "member-priya"],
      ["doc-private-maya", "member-priya"],
      ["doc-private-maya", "member-jordan"],
      ["doc-finance-policy", "member-maya"],
      ["doc-manager-comp", "member-jordan"],
      ["doc-ops-vendors", "member-maya"],
      ["doc-does-not-exist", "member-maya"],
      ["bad%20id!", "member-maya"],
    ];
    const bodies = new Set<string>();
    for (const [id, persona] of probes) {
      const response = await call(`/documents/${id}`, cookies[persona]);
      expect(response.status, `${id} as ${persona}`).toBe(404);
      bodies.add(await response.text());
    }
    expect(bodies.size).toBe(1);
  });

  it("never serves a draft-only or non-active generation document", async () => {
    await env.CORPUS_DB.batch([
      env.CORPUS_DB.prepare(
        `INSERT INTO corpus_generations (id, state, created_at, updated_at) VALUES ('gen-draft-x', 'draft', 1, 1)`,
      ),
      env.CORPUS_DB.prepare(
        `INSERT INTO document_catalog (document_id, generation_id, title, access_scope, chunk_count, file_name, updated_at)
         VALUES ('doc-draft-only', 'gen-draft-x', 'Draft Only', 'public', 1, 'draft.md', 1)`,
      ),
      env.CORPUS_DB.prepare(
        `INSERT INTO document_bodies (document_id, generation_id, body, reconstructed) VALUES ('doc-draft-only', 'gen-draft-x', '# Draft Only\n\n## A\n\nSecret draft text.', 0)`,
      ),
    ]);
    const response = await call("/documents/doc-draft-only", cookies["member-maya"]);
    expect(response.status).toBe(404);
    expect(await response.text()).not.toContain("Secret draft");
  });

  it("hides a document whose catalog row has no body", async () => {
    await env.CORPUS_DB.prepare(
      `DELETE FROM document_bodies WHERE generation_id = ? AND document_id = 'doc-support-playbook'`,
    ).bind(generationId).run();
    expect((await call("/documents/doc-support-playbook", cookies["member-priya"])).status).toBe(404);
    await env.CORPUS_DB.prepare(
      `INSERT INTO document_bodies (document_id, generation_id, body, reconstructed) VALUES ('doc-support-playbook', ?, '# Support Playbook\n\n## Escalation\n\nEscalate P0 tickets within ten minutes.', 0)`,
    ).bind(generationId).run();
    expect((await call("/documents/doc-support-playbook", cookies["member-priya"])).status).toBe(200);
  });
});

describe("GET /documents/:id?viewAs", () => {
  let admin: string;
  beforeAll(async () => {
    admin = await seedSessionUser({
      id: "admin-eng",
      email: "avery.cole@brightwell.example",
      name: "Avery Cole",
      roles: ["admin"],
      departments: ["engineering"],
    });
  });

  it("answers an admin only for a document the person viewed as can read too", async () => {
    expect((await call("/documents/doc-public-handbook?viewAs=member-priya", admin, crypto.randomUUID())).status).toBe(200);
    // The admin reads it; the person doesn't, so it answers like a document that isn't there.
    expect((await call("/documents/doc-eng-runbook", admin)).status).toBe(200);
    for (const person of ["member-priya", "nobody", "bad%20id!"]) {
      const response = await call(`/documents/doc-eng-runbook?viewAs=${person}`, admin, crypto.randomUUID());
      expect(response.status, person).toBe(404);
      expect(await response.text()).not.toContain("Runbook");
    }
  });

  it("audits each read as the person, refused ones too, and answers nothing when it can't", async () => {
    const rows = async () =>
      (
        await env.OPERATIONS_DB.prepare(
          `SELECT admin_principal_id, assumed_principal_id, answer_type, cited_document_ids_json
           FROM view_as_audits ORDER BY rowid`,
        ).all()
      ).results;
    await env.OPERATIONS_DB.exec("DELETE FROM view_as_audits");
    await call("/documents/doc-public-handbook?viewAs=member-priya", admin);
    // Each read needs its own request id, as each question does.
    await call("/documents/doc-eng-runbook?viewAs=member-priya", admin, "22222222-2222-4222-8222-222222222222");
    const who = { admin_principal_id: "admin-eng", assumed_principal_id: "member-priya" };
    expect(await rows()).toEqual([
      { ...who, answer_type: "document_readable", cited_document_ids_json: '["doc-public-handbook"]' },
      { ...who, answer_type: "document_unreadable", cited_document_ids_json: "[]" },
    ]);
    // The id is taken: nothing is read without a row of its own.
    const repeat = await call("/documents/doc-public-handbook?viewAs=member-priya", admin);
    expect(repeat.status).toBe(400);
    expect(await repeat.text()).not.toContain("Handbook");
  });

  it("never widens the admin's own read rights", async () => {
    expect((await call("/documents/doc-private-maya?viewAs=member-maya", admin)).status).toBe(404);
  });

  it("is refused to anyone but an admin", async () => {
    expect((await call("/documents/doc-public-handbook?viewAs=member-maya", cookies["member-priya"])).status).toBe(403);
  });
});

describe("GET /documents/:id content", () => {
  it("returns metadata, readers and body sections split by headings", async () => {
    const response = await call("/documents/doc-eng-runbook", cookies["member-maya"]);
    expect(response.status).toBe(200);
    const doc = (await response.json()) as DocumentResponse;
    expect(doc).toMatchObject({
      id: "doc-eng-runbook",
      title: "Incident Runbook",
      version: "2.0",
      effectiveDate: null,
      reviewBy: null,
      ownerDepartment: "engineering",
      fileName: "incident-runbook.md",
      readers: { kind: "departments", names: ["engineering"] },
    });
    expect(doc.sections.map((s) => s.heading)).toEqual(["Paging", "Rollback", "Postmortem"]);
    expect(doc.sections[1].text).toContain("Incident Runbook Rollback note 1-0 covers");
    expect(doc.sections[1].text).not.toContain("##");
    expect(doc.spans).toBeUndefined();
  });

  it("names a synced document's file without its repository folders", async () => {
    // A GitHub-synced document's catalog file_name is its repository path.
    const rename = (fileName: string) =>
      env.CORPUS_DB.prepare(
        `UPDATE document_catalog SET file_name = ? WHERE generation_id = ? AND document_id = 'doc-eng-runbook'`,
      )
        .bind(fileName, generationId)
        .run();
    await rename("docs/runbooks/incident-runbook.md");
    try {
      const doc = (await (await call("/documents/doc-eng-runbook", cookies["member-maya"])).json()) as DocumentResponse;
      expect(doc.fileName).toBe("incident-runbook.md");
    } finally {
      await rename("incident-runbook.md");
    }
  });

  it("labels a private document without leaking the owner id", async () => {
    const response = await call("/documents/doc-private-maya", cookies["member-maya"]);
    expect(response.status).toBe(200);
    const text = await response.text();
    expect(JSON.parse(text).readers).toEqual({ kind: "private", names: [] });
    expect(text).not.toContain("member-maya");
  });

  it("rejects a document whose chunks disagree on access (mixed)", async () => {
    await env.CORPUS_DB.prepare(
      `UPDATE chunks SET access_scope = 'department', allowed_departments = '["hr"]'
       WHERE generation_id = ? AND document_id = 'doc-public-handbook' AND chunk_index = 1`,
    ).bind(generationId).run();
    const response = await call("/documents/doc-public-handbook", cookies["member-maya"]);
    expect(response.status).toBe(404);
    await env.CORPUS_DB.prepare(
      `UPDATE chunks SET access_scope = 'public', allowed_departments = '[]'
       WHERE generation_id = ? AND document_id = 'doc-public-handbook' AND chunk_index = 1`,
    ).bind(generationId).run();
    expect((await call("/documents/doc-public-handbook", cookies["member-maya"])).status).toBe(200);
  });
});

describe("GET /documents/:id/original", () => {
  const KEY = "uploads/gen/batch/file-1";
  const BYTES = new Uint8Array([0x25, 0x50, 0x44, 0x46, 0x00, 0xff, 0x0a]);
  const setKey = (documentId: string, key: string) =>
    env.CORPUS_DB.prepare(`UPDATE document_versions SET r2_key = ? WHERE generation_id = ? AND document_id = ?`)
      .bind(key, generationId, documentId)
      .run();
  const setFileName = (name: string) =>
    env.CORPUS_DB.prepare(`UPDATE document_catalog SET file_name = ? WHERE generation_id = ? AND document_id = 'doc-eng-runbook'`)
      .bind(name, generationId)
      .run();
  const hasOriginal = async (id: string) =>
    ((await (await call(`/documents/${id}`, cookies["member-maya"])).json()) as DocumentResponse).hasOriginal;

  beforeAll(async () => {
    await env.SOURCES.put(KEY, BYTES, { httpMetadata: { contentType: "text/html" } });
    await setKey("doc-eng-runbook", KEY);
  });

  it("serves the stored bytes to a reader as an opaque attachment under the file's own name", async () => {
    await setFileName('docs/Résumé "50%" (it\'s).pdf');
    try {
      expect(await hasOriginal("doc-eng-runbook")).toBe(true);
      const response = await call("/documents/doc-eng-runbook/original", cookies["member-maya"]);
      expect(response.status).toBe(200);
      expect(new Uint8Array(await response.arrayBuffer())).toEqual(BYTES);
      expect(Object.fromEntries(response.headers)).toMatchObject({
        "content-type": "application/octet-stream",
        "content-disposition":
          "attachment; filename=\"R_sum_ _50__ (it's).pdf\"; filename*=UTF-8''R%C3%A9sum%C3%A9%20%2250%25%22%20%28it%27s%29.pdf",
        "content-length": String(BYTES.byteLength),
        "x-content-type-options": "nosniff",
        "cache-control": "no-store",
      });
    } finally {
      await setFileName("incident-runbook.md");
    }
  });

  it("needs a session", async () => {
    expect((await call("/documents/doc-eng-runbook/original")).status).toBe(401);
  });

  it("answers one byte-identical 404 for a forbidden, unknown, malformed, seeded or lost original, to an admin too", async () => {
    // A real file behind each document the caller can't read: only the read check stands in the way.
    await setKey("doc-private-maya", KEY);
    await setKey("doc-support-playbook", "uploads/gen/batch/lost");
    const probes: Array<[string, PersonaId]> = [
      ["doc-eng-runbook", "member-priya"],
      ["doc-eng-runbook", "member-jordan"],
      ["doc-private-maya", "member-jordan"],
      ["doc-support-playbook", "member-priya"],
      ["doc-public-handbook", "member-maya"],
      ["doc-does-not-exist", "member-maya"],
      ["bad%20id!", "member-maya"],
    ];
    const bodies = new Set([await (await call("/documents/doc-does-not-exist", cookies["member-maya"])).text()]);
    for (const [id, persona] of probes) {
      const response = await call(`/documents/${id}/original`, cookies[persona]);
      expect(response.status, `${id} as ${persona}`).toBe(404);
      bodies.add(await response.text());
    }
    expect(bodies.size).toBe(1);
    expect(await hasOriginal("doc-public-handbook")).toBe(false);
  });

  it("never takes a file kept beside the documents, like the speech model's, for an original", async () => {
    const model = "dictation-model/v1/LICENSE";
    await env.SOURCES.put(model, "not a document");
    await setKey("doc-public-handbook", model);
    expect(await hasOriginal("doc-public-handbook")).toBe(false);
    expect((await call("/documents/doc-public-handbook/original", cookies["member-maya"])).status).toBe(404);
  });

  it("offers and serves nothing where no file store is bound, as in the demo", async () => {
    const unbound = { ...sessionEnv, SOURCES: undefined };
    const open = (path: string) =>
      worker.fetch(new IncomingRequest(`https://brain.internal${path}`, { headers: { cookie: cookies["member-maya"] } }), unbound);
    expect(((await (await open("/documents/doc-eng-runbook")).json()) as DocumentResponse).hasOriginal).toBe(false);
    expect((await open("/documents/doc-eng-runbook/original")).status).toBe(404);
  });
});

describe("GET /documents/:id chunk count", () => {
  it("tells admins how many chunks the live version has, and members nothing", async () => {
    const [asAdmin, asMember] = await Promise.all(
      (["member-jordan", "member-maya"] as const).map(
        async (persona) => (await (await call("/documents/doc-public-handbook", cookies[persona])).json()) as DocumentResponse,
      ),
    );
    const stored = await env.CORPUS_DB.prepare(
      `SELECT COUNT(*) AS n FROM chunks WHERE generation_id = ? AND document_id = 'doc-public-handbook'`,
    ).bind(generationId).first<{ n: number }>();
    expect(stored!.n).toBeGreaterThan(0);
    expect(asAdmin.chunkCount).toBe(stored!.n);
    expect(asMember).not.toHaveProperty("chunkCount");
  });
});

const SENTENCE = "Incident Runbook Rollback note 1-7 covers the synthetic procedure.";

async function seedMessage(input: {
  conversationId: string;
  messageId: string;
  owner: string;
  citedDocumentId: string | null;
  paragraphText: string;
}): Promise<void> {
  const chunk = await env.CORPUS_DB.prepare(
    `SELECT chunk_id FROM chunks WHERE generation_id = ? AND document_id = 'doc-eng-runbook' AND instr(content, ?) > 0 LIMIT 1`,
  ).bind(generationId, SENTENCE).first<{ chunk_id: string }>();
  expect(chunk).not.toBeNull();
  await env.OPERATIONS_DB.batch([
    env.OPERATIONS_DB.prepare(
      `INSERT OR IGNORE INTO conversations (id, owner_principal_id, title, created_at, updated_at) VALUES (?, ?, 'Spans', 1, 1)`,
    ).bind(input.conversationId, input.owner),
    env.OPERATIONS_DB.prepare(
      `INSERT INTO messages (id, conversation_id, role, content, status, answer_type, structured_paragraphs_json, corpus_generation_id, created_at, updated_at)
       VALUES (?, ?, 'assistant', 'answer', 'completed', 'grounded', ?, ?, 2, 2)`,
    ).bind(
      input.messageId,
      input.conversationId,
      JSON.stringify([{ text: input.paragraphText, citations: ["[1]"] }]),
      generationId,
    ),
    env.OPERATIONS_DB.prepare(
      `INSERT INTO evidence_snapshots (message_id, rank, score, chunk_id, source, section, text, token_estimate, citation_label, document_id, generation_id)
       VALUES (?, 1, 1, ?, 'Incident Runbook', 'Rollback', 'x', 1, '[1]', ?, ?)`,
    ).bind(input.messageId, chunk!.chunk_id, input.citedDocumentId, generationId),
  ]);
}

describe("GET /documents/:id?message= spans", () => {
  const paragraph = `The runbook says: ${SENTENCE}`;

  it("returns spans that locate the relied-on sentence inside its section", async () => {
    await seedMessage({
      conversationId: "conv-maya-spans",
      messageId: "msg-maya-spans",
      owner: "member-maya",
      citedDocumentId: "doc-eng-runbook",
      paragraphText: paragraph,
    });
    const response = await call("/documents/doc-eng-runbook?message=msg-maya-spans", cookies["member-maya"]);
    expect(response.status).toBe(200);
    const doc = (await response.json()) as DocumentResponse;
    expect(doc.spans).toHaveLength(1);
    const span = doc.spans![0];
    expect(doc.sections[span.section].heading).toBe("Rollback");
    expect(doc.sections[span.section].text.slice(span.start, span.end)).toBe(SENTENCE);
    expect(span).toMatchObject({ citation: "[1]", active: true });
  });

  it("answers 404 for a message the caller does not own, with the same body as any other 404", async () => {
    const other = await call("/documents/doc-public-handbook?message=msg-maya-spans", cookies["member-priya"]);
    const unknown = await call("/documents/doc-public-handbook?message=msg-nope", cookies["member-priya"]);
    expect(other.status).toBe(404);
    expect(await other.text()).toBe(await unknown.text());
  });

  it("returns no spans for an own message that cited a different document", async () => {
    await seedMessage({
      conversationId: "conv-maya-other",
      messageId: "msg-maya-other",
      owner: "member-maya",
      citedDocumentId: "doc-public-handbook",
      paragraphText: paragraph,
    });
    const response = await call("/documents/doc-eng-runbook?message=msg-maya-other", cookies["member-maya"]);
    expect(response.status).toBe(200);
    expect(((await response.json()) as DocumentResponse).spans).toBeUndefined();
  });

  it("gives the dates of the version the answer cited beside the live one's, to its owner alone", async () => {
    // The same handbook in an older generation, with the dates it had then.
    const older = await seedCorpusDocuments({
      db: env.CORPUS_DB,
      documents: [{ ...CORPUS_DOCUMENTS[0], metadata: { department: "hr", effective_date: "2024-05-01", review_by: "2025-05-01" } }],
    });
    await seedMessage({
      conversationId: "conv-maya-dates",
      messageId: "msg-maya-dates",
      owner: "member-maya",
      citedDocumentId: "doc-public-handbook",
      paragraphText: paragraph,
    });
    await env.OPERATIONS_DB.prepare("UPDATE evidence_snapshots SET generation_id = ? WHERE message_id = 'msg-maya-dates'")
      .bind(older.generationId)
      .run();
    const open = async (path: string) => (await (await call(path, cookies["member-maya"])).json()) as DocumentResponse;
    expect(await open("/documents/doc-public-handbook?message=msg-maya-dates")).toMatchObject({
      effectiveDate: "2026-01-01",
      reviewBy: "2027-01-01",
      citedDates: { effectiveDate: "2024-05-01", reviewBy: "2025-05-01" },
    });
    // Once that version was emptied (decision 0034) its catalog row is all that's left, and it still says.
    await env.CORPUS_DB.batch([
      env.CORPUS_DB.prepare("UPDATE corpus_generations SET state = 'archived', emptying_since = 1 WHERE id = ?").bind(older.generationId),
      env.CORPUS_DB.prepare("DELETE FROM chunks WHERE generation_id = ?").bind(older.generationId),
      env.CORPUS_DB.prepare("DELETE FROM document_bodies WHERE generation_id = ?").bind(older.generationId),
    ]);
    expect((await open("/documents/doc-public-handbook?message=msg-maya-dates")).citedDates).toEqual({ effectiveDate: "2024-05-01", reviewBy: "2025-05-01" });
    // Without the message, or for a document it didn't cite, there is no cited version.
    expect((await open("/documents/doc-public-handbook")).citedDates).toBeUndefined();
    expect((await open("/documents/doc-eng-runbook?message=msg-maya-dates")).citedDates).toBeUndefined();
    // A cited version the caller can't read now keeps its dates to itself.
    await env.CORPUS_DB.prepare(
      `UPDATE document_catalog SET access_scope = 'department', allowed_departments = '["finance"]' WHERE generation_id = ?`,
    ).bind(older.generationId).run();
    expect((await open("/documents/doc-public-handbook?message=msg-maya-dates")).citedDates).toBeUndefined();
  });

  it("returns no spans when the body is reconstructed", async () => {
    await env.CORPUS_DB.prepare(
      `UPDATE document_bodies SET reconstructed = 1 WHERE generation_id = ? AND document_id = 'doc-eng-runbook'`,
    ).bind(generationId).run();
    const response = await call("/documents/doc-eng-runbook?message=msg-maya-spans", cookies["member-maya"]);
    expect(response.status).toBe(200);
    expect(((await response.json()) as DocumentResponse).spans).toBeUndefined();
  });
});
