import { env } from "cloudflare:workers";
import { fauxAssistantMessage, fauxProvider, fauxText, fauxToolCall } from "@earendil-works/pi-ai";
import { beforeAll, beforeEach, describe, expect, it } from "vitest";

import { canAccessChunk } from "../../../src/lib/acl/access";
import type { DirectoryRecord } from "../../../src/lib/auth/principal";
import { executeTurn } from "../../../src/lib/brain/execute-turn";
import { runViewAsTurn } from "../../../src/lib/brain/view-as-turn";
import { turnChannelName } from "../../../src/lib/cf/turn-events";
import type { PeopleResponse } from "../../../src/lib/contracts/people";
import { promoteGeneration } from "../../../src/lib/store/corpus-d1";
import { seedCorpusDocuments, type SeedDocumentInput } from "../../../src/lib/store/corpus-seed";
import type { OperationsDatabase } from "../../../src/lib/store/conversations";
import { call, MAYA } from "./chat-helpers";
import { CORPUS_DOCUMENTS, seedPersonas, seedPrincipals, type PersonaId } from "./seed";

const JORDAN: DirectoryRecord = {
  id: "member-jordan",
  subject: "jordan.ellis@brightwell.example",
  kind: "user",
  roles: ["admin"],
  departments: ["operations"],
};
const PEOPLE: Record<PersonaId, { roles: string[]; departments: string[] }> = {
  "member-maya": { roles: ["standard"], departments: ["engineering"] },
  "member-priya": { roles: ["standard"], departments: ["support"] },
  "member-jordan": { roles: ["admin"], departments: ["operations"] },
};
const NOTE = "The spring offsite is in Lisbon.";
/** One private document each, and one everyone reads, that all match the same words. */
const DOCUMENTS: SeedDocumentInput[] = [
  ...CORPUS_DOCUMENTS,
  ...Object.keys(PEOPLE).map((owner) => note(`doc-note-${owner}`, `Offsite Note of ${owner}`, "private", owner)),
  note("doc-note-everyone", "Offsite Note for Everyone", "public"),
];
const QUERY = "offsite Lisbon";

function note(documentId: string, title: string, accessScope: "public" | "private", owner?: string): SeedDocumentInput {
  return {
    documentId,
    title,
    sourceName: title,
    sourcePath: `uploads/${documentId}.md`,
    accessScope,
    allowedRoles: [],
    allowedDepartments: [],
    body: `# ${title}\n\n## Offsite\n\n${NOTE}`,
    metadata: owner ? { owner_user_id: owner } : {},
  };
}

/** What a person reads through public, department and role grants, by the ACL oracle: owned by no one, so nothing private. */
const shared = (person: PersonaId) =>
  DOCUMENTS.filter(
    (document) => canAccessChunk({ userId: "", ...PEOPLE[person] }, document).allowed,
  ).map((document) => document.documentId);

let cookies: Record<PersonaId, string>;

beforeAll(async () => {
  await seedPrincipals();
  cookies = await seedPersonas();
  const { generationId } = await seedCorpusDocuments({ db: env.CORPUS_DB, documents: DOCUMENTS });
  await promoteGeneration(env.CORPUS_DB, generationId);
});

/** One search, then a paragraph quoting the first passage. `seen` collects what the model was shown. */
function turn(requestId: string, seen: unknown[] = []) {
  const faux = fauxProvider({ provider: "view-as-private-faux" });
  faux.setResponses([
    fauxAssistantMessage([fauxToolCall("search_knowledge", { query: QUERY })], { stopReason: "toolUse" }),
    fauxAssistantMessage([fauxText(`${NOTE} [1]`)], { stopReason: "stop" }),
  ]);
  return {
    operations: env.OPERATIONS_DB as OperationsDatabase,
    corpus: env.CORPUS_DB as never,
    lockFor: (id: string) => env.CONVERSATION.getByName(id),
    eventsFor: (id: string) => env.CONVERSATION.getByName(turnChannelName(JORDAN.id, id)),
    question: "Where is the spring offsite?",
    requestId,
    runtime: {
      model: faux.getModel(),
      stream: ((model: never, context: unknown, options: never) => {
        seen.push(structuredClone((context as { messages: unknown }).messages));
        return faux.provider.streamSimple(model, context as never, options);
      }) as never,
    },
  };
}

const audits = async () =>
  (
    await env.OPERATIONS_DB.prepare(
      `SELECT admin_principal_id, assumed_principal_id, answer_type, cited_document_ids_json FROM view_as_audits ORDER BY rowid`,
    ).all()
  ).results;

describe("View as and private documents", () => {
  beforeEach(() => env.OPERATIONS_DB.exec("DELETE FROM view_as_audits"));

  it("gives the owner their own private document when they ask for themselves", async () => {
    const answer = await executeTurn({ ...turn("vp-own"), principal: MAYA });
    expect(answer.retrieval.results.map((item) => item.documentId).sort()).toEqual([
      "doc-note-everyone",
      "doc-note-member-maya",
    ]);
  });

  it.each(Object.keys(PEOPLE) as PersonaId[])(
    "as %s: no private document, theirs or the admin's, reaches the search, the model, the steps or the answer",
    async (person) => {
      const seen: unknown[] = [];
      const requestId = `vp-${person}`;
      const answer = await runViewAsTurn({ ...turn(requestId, seen), admin: JORDAN, assumePrincipalId: person });
      expect(answer.structuredAnswer).toEqual({
        answerType: "grounded",
        paragraphs: [{ text: NOTE, citations: ["[1]"] }],
      });
      expect(answer.retrieval.results.map((item) => item.documentId)).toEqual(["doc-note-everyone"]);
      const steps = await env.CONVERSATION.getByName(turnChannelName(JORDAN.id, requestId)).turnEvents();
      expect(steps.find((step) => step.kind === "sources")).toMatchObject({ titles: ["Offsite Note for Everyone"], count: 1 });
      expect(steps.find((step) => step.kind === "searching")).toMatchObject({ documents: shared(person).length });
      expect(answer.assumedPerson?.readableDocuments).toBe(shared(person).length);
      expect(seen).toHaveLength(2);
      for (const shown of [answer, steps, seen]) {
        expect(JSON.stringify(shown)).not.toMatch(/Offsite Note of|doc-note-member/);
      }
      expect(await audits()).toEqual([
        {
          admin_principal_id: JORDAN.id,
          assumed_principal_id: person,
          answer_type: "grounded",
          cited_document_ids_json: '["doc-note-everyone"]',
        },
      ]);
    },
  );

  it.each(["member-maya", "member-jordan"] as PersonaId[])(
    "asking about one private document as its owner %s answers like one that doesn't exist, and says nothing of it",
    async (person) => {
      const ask = (scopeDocumentId: string) =>
        call("/turns", cookies["member-jordan"], {
          json: { question: QUERY, requestId: `vp-scope-${person}-${scopeDocumentId}`, assumePrincipalId: person, scopeDocumentId },
        });
      const owned = await ask(`doc-note-${person}`);
      const unknown = await ask("doc-nowhere");
      expect(owned.status).toBe(404);
      expect(await owned.json()).toEqual({ ...((await unknown.json()) as object), requestId: expect.any(String) });
      expect((await ask("doc-note-everyone")).status).toBe(200);
    },
  );

  it("opening the admin's own private document for the chip while viewing as themselves is refused and audited", async () => {
    const path = `/documents/doc-note-${JORDAN.id}`;
    expect((await call(path, cookies["member-jordan"])).status).toBe(200);
    const response = await call(`${path}?viewAs=${JORDAN.id}`, cookies["member-jordan"]);
    expect(response.status).toBe(404);
    expect(await response.text()).not.toContain("Offsite");
    expect(await audits()).toEqual([
      {
        admin_principal_id: JORDAN.id,
        assumed_principal_id: JORDAN.id,
        answer_type: "document_unreadable",
        cited_document_ids_json: "[]",
      },
    ]);
  });

  it("a refusal names no private document to the admin", async () => {
    const response = await call("/turns", cookies["member-jordan"], {
      json: { question: "Which offsite?", requestId: "vp-diagnostic", assumePrincipalId: "member-maya" },
    });
    expect(response.status).toBe(200);
    expect(await response.text()).not.toMatch(/Offsite Note of|doc-note-member/);
  });

  it("the People list counts what View as reads, so the two never differ for someone with private documents", async () => {
    const { people } = (await (await call("/admin/people", cookies["member-jordan"])).json()) as PeopleResponse;
    for (const person of Object.keys(PEOPLE) as PersonaId[]) {
      expect(people.find((row) => row.id === person)?.readableDocuments, person).toBe(shared(person).length);
    }
  });
});
