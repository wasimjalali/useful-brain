import { BoundedIdError, parseBoundedId } from "../../../../src/lib/cf/bounded-id";
import { writeOperationalLog } from "../../../../src/lib/cf/operational-log";
import { withRequestId } from "../../../../src/lib/cf/request-id";
import { WorkerForbiddenError, WorkerNotFoundError, WorkerValidationError } from "../../../../src/lib/cf/worker-errors";
import { isAdminPrincipal } from "../../../../src/lib/auth/admin";
import {
  beginViewAsAudit,
  completeViewAsAudit,
  loadAssumedPerson,
} from "../../../../src/lib/brain/view-as";
import type { DirectoryRecord } from "../../../../src/lib/auth/principal";
import type { SearchResponse } from "../../../../src/lib/contracts/library";
import { activeGenerationId, type SqlExecutor } from "../../../../src/lib/store/corpus-d1";
import type { OperationsDatabase } from "../../../../src/lib/store/conversations";
import { attachmentDisposition } from "../../../../src/lib/store/originals";
import {
  documentResponse,
  loadCitedDates,
  listLibrary,
  loadReadableDocument,
  loadReliedOnSpans,
  searchChats,
  searchDocuments,
  findDocumentsByContent,
} from "../../../../src/lib/store/library-queries";
import { correctQuery } from "../../../../src/lib/store/search-typos";
import { searchTerms } from "../../../../src/lib/search/match";
import { suspectWords, type SuspectWord } from "../../../../src/lib/search/typos";

type LibraryEnv = {
  CORPUS_DB?: unknown;
  OPERATIONS_DB: unknown;
  /** Not bound in the demo, which stores no files. */
  SOURCES?: { get(key: string): Promise<{ body: ReadableStream; size: number } | null> };
};

const MIN_QUERY = 2;
const MAX_QUERY = 200;

function json(body: unknown, requestId: string): Response {
  const response = Response.json(body, { headers: withRequestId(new Headers(), requestId) });
  response.headers.set("cache-control", "no-store");
  return response;
}

/**
 * The stored file as a download that no browser opens or runs in the app's origin: always an attachment of an opaque
 * type. The body is R2's own stream, never read here.
 */
function originalResponse(object: { body: ReadableStream; size: number }, fileName: string, requestId: string): Response {
  const headers = withRequestId(new Headers(), requestId);
  headers.set("content-type", "application/octet-stream");
  headers.set("content-disposition", attachmentDisposition(fileName));
  headers.set("content-length", String(object.size));
  headers.set("x-content-type-options", "nosniff");
  headers.set("cache-control", "no-store");
  return new Response(object.body, { headers });
}

/**
 * View as: throws unless the person viewed as can read the document too. Each such read is audited like a question
 * asked as them, refused or not, and answers only once its row is complete.
 */
async function requireViewedPersonReads(input: {
  operations: OperationsDatabase;
  corpus: SqlExecutor;
  generationId: string;
  adminPrincipalId: string;
  viewAs: string;
  documentId: string;
  requestId: string;
}): Promise<void> {
  const { operations, documentId, requestId } = input;
  let person;
  try {
    person = (await loadAssumedPerson(operations, input.viewAs)).record;
  } catch (error) {
    if (error instanceof BoundedIdError) {
      throw new WorkerNotFoundError();
    }
    throw error;
  }
  await beginViewAsAudit(operations, {
    requestId,
    adminPrincipalId: input.adminPrincipalId,
    assumedPrincipalId: person.id,
    question: "",
    scopeDocumentId: documentId,
    now: Date.now(),
  });
  let answerType = "error";
  let failure: unknown;
  try {
    const reader = { userId: person.id, roles: person.roles, departments: person.departments };
    await loadReadableDocument(input.corpus, input.generationId, reader, documentId);
    answerType = "document_readable";
  } catch (error) {
    if (error instanceof WorkerNotFoundError) answerType = "document_unreadable";
    failure = error;
  }
  const audited = await completeViewAsAudit(operations, {
    requestId,
    answerType,
    citedDocumentIds: answerType === "document_readable" ? [documentId] : [],
    diagnosticShown: false,
  });
  if (failure) {
    throw failure;
  }
  if (!audited) {
    throw new Error("view_as_audit_incomplete");
  }
}

/**
 * Library list, document reader with its original file, and global search. Returns null for paths it
 * does not own. Every corpus read applies the caller's ACL in SQL against the
 * active generation, so an unreadable id is indistinguishable from an unknown one.
 */
export async function handleLibraryRoute(input: {
  request: Request;
  path: string;
  env: LibraryEnv;
  principal: DirectoryRecord;
  requestId: string;
  started: number;
}): Promise<Response | null> {
  const { request, path, env, principal, requestId, started } = input;
  if (request.method !== "GET") {
    return null;
  }
  const documentMatch = path.match(/^\/documents\/([^/]+?)(\/original)?$/);
  if (path !== "/library" && path !== "/search" && !documentMatch) {
    return null;
  }
  const url = new URL(request.url);
  const operations = env.OPERATIONS_DB as OperationsDatabase;
  const corpus = env.CORPUS_DB as SqlExecutor | undefined;
  const generationId = corpus ? await activeGenerationId(corpus) : null;
  const reader = {
    userId: principal.id,
    roles: principal.roles,
    departments: principal.departments,
  };
  const done = (operation: string) =>
    writeOperationalLog({
      requestId,
      principalKind: principal.kind,
      operation,
      status: "ok",
      durationMs: Date.now() - started,
    });

  if (path === "/library") {
    const documents = corpus && generationId ? await listLibrary(corpus, generationId, reader) : [];
    done("library");
    return json({ documents }, requestId);
  }

  if (path === "/search") {
    const query = (url.searchParams.get("q") ?? "").trim();
    if (query.length < MIN_QUERY || query.length > MAX_QUERY) {
      throw new WorkerValidationError();
    }
    // The Library narrows its own list by these: every match, no chats and no typo correction.
    if (url.searchParams.get("for") === "library") {
      const documents =
        corpus && generationId ? await findDocumentsByContent(corpus, generationId, reader, searchTerms(query)) : [];
      done("search");
      return json({ documents }, requestId);
    }
    const find = async (text: string, suspects: SuspectWord[]) => {
      const terms = searchTerms(text);
      const [chats, found] = await Promise.all([
        searchChats(operations, principal.id, terms),
        corpus && generationId
          ? searchDocuments(corpus, generationId, reader, terms, suspects)
          : { documents: [], unmatched: [] },
      ]);
      return { chats, ...found };
    };
    // `exact=1` asks for the words as typed.
    const exact = await find(query, url.searchParams.get("exact") === "1" ? [] : suspectWords(query));
    let response: SearchResponse = { chats: exact.chats, documents: exact.documents };
    if (corpus && generationId && exact.unmatched.length > 0) {
      const correctedQuery = await correctQuery(corpus, generationId, reader, query, exact.unmatched);
      // Whatever the typed words found stays: a real word the documents lack can look like a typo of one they hold.
      if (correctedQuery && (exact.documents.length > 0 || exact.chats.length > 0)) {
        response.suggestedQuery = correctedQuery;
      } else if (correctedQuery) {
        const { chats, documents } = await find(correctedQuery, []);
        response = { chats, documents, correctedQuery };
      }
    }
    done("search");
    return json(response, requestId);
  }

  let documentId: string;
  try {
    documentId = parseBoundedId(decodeURIComponent(documentMatch![1]), "document id");
  } catch (error) {
    if (error instanceof BoundedIdError || error instanceof URIError) {
      throw new WorkerNotFoundError();
    }
    throw error;
  }
  if (!corpus || !generationId) {
    throw new WorkerNotFoundError();
  }
  const loaded = await loadReadableDocument(corpus, generationId, reader, documentId);
  // View as: answered only when the person viewed as can read it too, so the page never names one they can't. It only
  // narrows what the admin, checked above with their own rights, may already read.
  const viewAs = url.searchParams.get("viewAs");
  if (viewAs !== null) {
    if (!isAdminPrincipal(principal)) {
      throw new WorkerForbiddenError();
    }
    await requireViewedPersonReads({
      operations,
      corpus,
      generationId,
      adminPrincipalId: principal.id,
      viewAs,
      documentId,
      requestId,
    });
  }
  if (documentMatch![2]) {
    const object = loaded.originalKey && env.SOURCES ? await env.SOURCES.get(loaded.originalKey) : null;
    if (!object) {
      throw new WorkerNotFoundError();
    }
    const { fileName } = documentResponse(loaded);
    done("document-original");
    return originalResponse(object, fileName, requestId);
  }
  const response = documentResponse(loaded);
  // Offered only where this worker can serve it.
  response.hasOriginal &&= env.SOURCES !== undefined;
  if (isAdminPrincipal(principal)) {
    response.chunkCount = loaded.row.chunk_count;
  }
  const messageParam = url.searchParams.get("message");
  if (messageParam !== null) {
    let messageId: string;
    try {
      messageId = parseBoundedId(messageParam, "message id");
    } catch {
      throw new WorkerNotFoundError();
    }
    const spans = await loadReliedOnSpans(
      operations,
      corpus,
      generationId,
      reader,
      loaded,
      messageId,
      url.searchParams.get("citation"),
    );
    if (spans) {
      response.spans = spans;
    }
    const citedDates = await loadCitedDates(operations, corpus, reader, documentId, messageId);
    if (citedDates) {
      response.citedDates = citedDates;
    }
  }
  done("document");
  return json(response, requestId);
}
