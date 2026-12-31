import { readableCatalogRow, type Principal } from "../acl/access";
import type { FeedbackReason } from "../contracts/chat";
import {
  TO_FIX_DAYS,
  TO_FIX_MAX,
  type ConflictSideView,
  type ToFixConflict,
  type ToFixDocument,
  type ToFixItem,
  type ToFixOverdue,
  type ToFixQuestion,
  type ToFixSummaryResponse,
} from "../contracts/to-fix";
import { sha256Hex } from "../ingest/digests";
import { citedBy, latestAttempt, missesPart } from "./admin-metrics";
import { adminAuditStatement } from "./admin-audit";
import type { OperationsDatabase } from "./conversations";
import type { AdminChange, SqlExecutor } from "./corpus-d1";
import { loadConflicts, openConflicts, type FoundConflict, type FoundSide } from "./conflicts";
import { fileNameOf } from "./document-catalog";
import { listOpenRequestRows, normalizeRequestQuestion, type OpenRequestRow } from "./document-requests";

const DAY_MS = 24 * 60 * 60 * 1000;
/** The newest turns read, settled ones included: a busy month's refusals and down votes. */
const TURNS_MAX = 2000;
/** The newest answered questions read. One past it isn't seen, so what it settled stays listed: nothing is lost. */
const ANSWERED_MAX = 20_000;

type TurnRow = {
  message_id: string;
  question: string;
  person: string;
  created_at: number;
  no_answer: number;
  down_at: number | null;
  reason: FeedbackReason | null;
  cited_json: string;
  /** The person's own file it was asked with, by id alone. */
  file_id: string | null;
};

/** The vote of the one who asked, when it's down. `m` is the turn, `c` its conversation. */
const ASKER_DOWN = `message_feedback f WHERE f.message_id = m.id AND f.principal_id = c.owner_principal_id AND f.value = 'down'`;

/** A turn (`m`, in conversation `c`) that ended with no answer, or that its asker voted down. */
export const BAD_TURN = `m.role = 'assistant' AND m.status = 'completed'
         AND (m.answer_type = 'insufficient_evidence' OR EXISTS (SELECT 1 FROM ${ASKER_DOWN}))`;

/** One that didn't answer the whole question: a bad turn, or an answer that only found a part. */
export const UNSETTLED_TURN = `(${BAD_TURN} OR (m.role = 'assistant' AND m.status = 'completed' AND ${missesPart("m")}))`;

/**
 * A question (`q`) asked without a file of the person's own. With one, no admin sees what the file said, so a down vote on
 * the answer can't be judged here, and the answer says nothing about the same words asked without that file.
 */
const ABOUT_DOCUMENTS = `q.chat_file_id IS NULL`;

/** The latest attempt at each question that was a bad turn, the newest first. A retry that only found a part doesn't count. */
async function loadBadTurns(db: OperationsDatabase, since: number, owner: string | null): Promise<TurnRow[]> {
  const { results } = await db
    .prepare(
      `SELECT m.id AS message_id, q.content AS question, c.owner_principal_id AS person, m.created_at AS created_at,
              m.answer_type = 'insufficient_evidence' AS no_answer,
              (SELECT f.created_at FROM ${ASKER_DOWN}) AS down_at,
              (SELECT f.reason FROM ${ASKER_DOWN}) AS reason,
              (SELECT json_group_array(document_id) FROM (
                 SELECT DISTINCT e.document_id FROM evidence_snapshots e
                 WHERE e.message_id = m.id AND e.document_id IS NOT NULL AND ${citedBy("m")})) AS cited_json,
              q.chat_file_id AS file_id
       FROM messages m
       JOIN messages q ON q.id = m.parent_user_message_id AND q.role = 'user'
       JOIN conversations c ON c.id = m.conversation_id
       WHERE ${BAD_TURN} AND m.created_at >= ? AND (${ABOUT_DOCUMENTS} OR m.answer_type = 'insufficient_evidence')
         AND ${latestAttempt("m", `AND NOT ${missesPart("n")}`)}
         AND (? IS NULL OR c.owner_principal_id = ?)
       ORDER BY m.created_at DESC, m.id DESC LIMIT ?`,
    )
    .bind(since, owner, owner, TURNS_MAX)
    .all<TurnRow>();
  return results;
}

/** By person, question and the file it was asked with, when they last got an answer they didn't vote down: a whole one, or one that only found a part. */
type Answered = { whole: Map<string, number>; part: Map<string, number> };

/**
 * The answers of everyone with a bad turn or an open request. The words are compared here,
 * not in SQL: SQLite has no NFKC, lowers only ASCII and keeps double spaces.
 */
async function loadAnswered(db: OperationsDatabase, since: number, owner: string | null): Promise<Answered> {
  const { results } = await db
    .prepare(
      `SELECT q.content AS question, c.owner_principal_id AS person, q.chat_file_id AS file_id, ${missesPart("m")} AS part, MAX(m.created_at) AS at
       FROM messages m
       JOIN messages q ON q.id = m.parent_user_message_id AND q.role = 'user'
       JOIN conversations c ON c.id = m.conversation_id
       WHERE m.role = 'assistant' AND m.status = 'completed' AND m.answer_type = 'grounded' AND m.created_at >= ?
         AND (? IS NULL OR c.owner_principal_id = ?)
         AND NOT EXISTS (SELECT 1 FROM ${ASKER_DOWN})
         AND c.owner_principal_id IN (
           SELECT c.owner_principal_id FROM messages m JOIN conversations c ON c.id = m.conversation_id
           WHERE ${BAD_TURN} AND m.created_at >= ?
           UNION SELECT principal_id FROM document_requests WHERE status = 'open')
       GROUP BY c.owner_principal_id, q.content, q.chat_file_id, part
       ORDER BY at DESC LIMIT ?`,
    )
    .bind(since, owner, owner, since, ANSWERED_MAX)
    .all<{ question: string; person: string; file_id: string | null; part: number; at: number }>();
  const answered: Answered = { whole: new Map(), part: new Map() };
  // Newest first, so the first spelling of a question holds its latest answer.
  for (const { question, person, file_id: fileId, part, at } of results) {
    const latest = part === 1 ? answered.part : answered.whole;
    const key = answerKey(normalizeRequestQuestion(question), person, fileId);
    if (!latest.has(key)) {
      latest.set(key, at);
    }
  }
  return answered;
}

/** A whole answer its asker got after sending a request. `standalone`: nothing else was asked before it in its chat. */
type RequestAnswer = { chat: string; at: number; standalone: number };

/**
 * Whether an answer to the same words can be relied on to answer a request. In its own chat it can. Elsewhere, "And
 * in Dublin?" may be about something else, so both have to stand on their own, about no one document.
 */
const answers = (answer: RequestAnswer, request: OpenRequestRow) =>
  answer.at > request.createdAt &&
  (answer.chat === request.chat ||
    (answer.standalone === 1 && request.askedAfter === null && request.scopeDocumentId === null));

/**
 * By person and question, the whole answers newer than a request of theirs that's still open. An open request
 * can be months old, so the window follows the oldest: it isn't the 30 days the rest of the list looks back.
 */
async function loadRequestAnswers(db: OperationsDatabase, owner: string | null): Promise<Map<string, RequestAnswer[]>> {
  const { results } = await db
    .prepare(
      `SELECT q.content AS question, c.owner_principal_id AS person, m.conversation_id AS chat, m.created_at AS at,
              q.scope_document_id IS NULL AND NOT EXISTS (
                SELECT 1 FROM messages e WHERE e.conversation_id = q.conversation_id AND e.role = 'user'
                  AND e.created_at < q.created_at AND e.content <> q.content
              ) AS standalone
       FROM messages m
       JOIN messages q ON q.id = m.parent_user_message_id AND q.role = 'user'
       JOIN conversations c ON c.id = m.conversation_id
       WHERE m.role = 'assistant' AND m.status = 'completed' AND m.answer_type = 'grounded'
         AND m.created_at > (SELECT MIN(created_at) FROM document_requests WHERE status = 'open')
         AND EXISTS (SELECT 1 FROM document_requests r WHERE r.status = 'open'
                       AND r.principal_id = c.owner_principal_id AND r.created_at < m.created_at)
         AND ${ABOUT_DOCUMENTS}
         AND (? IS NULL OR c.owner_principal_id = ?)
         AND NOT ${missesPart("m")}
         AND NOT EXISTS (SELECT 1 FROM ${ASKER_DOWN})
       ORDER BY m.created_at DESC LIMIT ?`,
    )
    .bind(owner, owner, ANSWERED_MAX)
    .all<RequestAnswer & { question: string; person: string }>();
  const found = new Map<string, RequestAnswer[]>();
  for (const { question, person, ...answer } of results) {
    const key = personKey(normalizeRequestQuestion(question), person);
    found.set(key, [...(found.get(key) ?? []), answer]);
  }
  return found;
}

/** Up to when each question is settled: for one person by the outcome they were given, for everyone by a dismissal. */
async function loadClosed(db: OperationsDatabase, since: number, dismissals: boolean): Promise<Map<string, number>> {
  const { results } = await db
    .prepare(
      `SELECT question_normalized AS key, principal_id AS person, resolved_at AS through FROM document_requests
       WHERE status <> 'open' AND resolved_at >= ?
       UNION ALL
       SELECT problem_key, '', through FROM dismissed_problems WHERE kind = 'question' AND through >= ? AND ?`,
    )
    .bind(since, since, dismissals ? 1 : 0)
    .all<{ key: string; person: string; through: number }>();
  return new Map(results.map((row) => [personKey(row.key, row.person), row.through]));
}

const personKey = (question: string, person: string) => `${person}\n${question}`;
/** With another file, or none, the same words are another question. */
const answerKey = (question: string, person: string, fileId: string | null) => `${fileId ?? ""}\n${personKey(question, person)}`;

async function loadWaiting(db: OperationsDatabase): Promise<Set<string>> {
  const { results } = await db
    .prepare(`SELECT question_normalized AS key FROM question_fixes WHERE status = 'waiting'
       UNION SELECT question_normalized FROM question_marks WHERE status = 'waiting'`)
    .all<{ key: string }>();
  return new Set(results.map((row) => row.key));
}

/** How many different people an answer cited each document to. */
async function loadReach(db: OperationsDatabase, since: number, owner: string | null): Promise<Map<string, number>> {
  const { results } = await db
    .prepare(
      `SELECT e.document_id AS id, COUNT(DISTINCT c.owner_principal_id) AS people
       FROM messages m
       JOIN conversations c ON c.id = m.conversation_id
       JOIN evidence_snapshots e ON e.message_id = m.id AND e.document_id IS NOT NULL
       WHERE m.role = 'assistant' AND m.status = 'completed' AND m.created_at >= ?
         AND (? IS NULL OR c.owner_principal_id = ?) AND ${citedBy("m")}
       GROUP BY e.document_id`,
    )
    .bind(since, owner, owner)
    .all<{ id: string; people: number }>();
  return new Map(results.map((row) => [row.id, row.people]));
}

/** The turn that speaks for a person on a question, and when they last got a bad answer to it, in any turn. */
export type AskedTurn = { messageId: string; wording: string; askedAt: number; lastAskedAt: number };

export type Group = {
  key: string;
  wordings: string[];
  askedAfter: string[];
  /** By person, their turns without a file of their own. Only the newest counts. */
  turns: Map<string, AskedTurn>;
  /** By person, their newest turn with a file of their own: another question than the same words without it. */
  fileTurns: Map<string, { fileId: string; lastAskedAt: number }>;
  /** When someone it affects last got an answer that only found a part, with no whole one since. */
  partAt: Map<string, number>;
  noAnswer: Set<string>;
  votes: Map<string, FeedbackReason | null>;
  requestIds: string[];
  /** The open requests behind `requestIds`. */
  requests: OpenRequestRow[];
  /** Only requests are left on it, and each was reliably answered after it was sent. */
  answeredSince: boolean;
  lastAt: number;
  /** Cited by answers voted down for what they said, with how many of those cite each. */
  cited: Map<string, number>;
};

/** One group per question: who it affects, how, and which documents its bad answers cited. */
async function loadQuestions(
  db: OperationsDatabase,
  since: number,
  owner: string | null,
  dismissals = true,
): Promise<{ groups: Group[]; waiting: Set<string> }> {
  const [turns, answered, requests, requestAnswers, closed, waiting] = await Promise.all([
    loadBadTurns(db, since, owner),
    loadAnswered(db, since, owner),
    listOpenRequestRows(db, owner),
    loadRequestAnswers(db, owner),
    loadClosed(db, since, dismissals),
    loadWaiting(db),
  ]);
  const groups = new Map<string, Group>();
  const groupOf = (question: string, at: number): Group | null => {
    const key = normalizeRequestQuestion(question);
    if (!key) {
      return null;
    }
    let group = groups.get(key);
    if (!group) {
      group = { key, wordings: [], askedAfter: [], turns: new Map(), fileTurns: new Map(), partAt: new Map(), noAnswer: new Set(), votes: new Map(), requestIds: [], requests: [], answeredSince: false, lastAt: at, cited: new Map() };
      groups.set(key, group);
    }
    const wording = question.trim().replace(/\s+/g, " ");
    if (!group.wordings.includes(wording)) {
      group.wordings.push(wording);
    }
    group.lastAt = Math.max(group.lastAt, at);
    return group;
  };

  // Both lists read newest first, so the newest wording leads.
  const events = [
    ...turns.map((turn) => ({ at: Math.max(turn.created_at, turn.down_at ?? 0), turn, request: null })),
    ...requests.map((request) => ({ at: request.createdAt, turn: null, request })),
  ].sort((left, right) => right.at - left.at);
  for (const { at, turn, request } of events) {
    if (request) {
      const group = groupOf(request.wording, at);
      if (group) {
        group.requestIds.push(request.id);
        group.requests.push(request);
        group.noAnswer.add(request.principalId);
        if (request.askedAfter !== null && !group.askedAfter.includes(request.askedAfter)) {
          group.askedAfter.push(request.askedAfter);
        }
      }
      continue;
    }
    const key = normalizeRequestQuestion(turn.question);
    if ((answered.whole.get(answerKey(key, turn.person, turn.file_id)) ?? 0) > turn.created_at) {
      continue;
    }
    const through = Math.max(closed.get(personKey(key, turn.person)) ?? 0, closed.get(personKey(key, "")) ?? 0);
    const group = at <= through ? null : groupOf(turn.question, at);
    if (!group) {
      continue;
    }
    if (turn.file_id !== null) {
      group.noAnswer.add(turn.person);
      const newest = group.fileTurns.get(turn.person);
      if (!newest || newest.lastAskedAt < turn.created_at) {
        group.fileTurns.set(turn.person, { fileId: turn.file_id, lastAskedAt: turn.created_at });
      }
      continue;
    }
    // A person's newest event speaks for them. That can be a late vote on an old answer, with a newer refusal behind it.
    const earlier = group.turns.get(turn.person);
    if (earlier) {
      earlier.lastAskedAt = Math.max(earlier.lastAskedAt, turn.created_at);
      continue;
    }
    group.turns.set(turn.person, {
      messageId: turn.message_id,
      wording: turn.question,
      askedAt: turn.created_at,
      lastAskedAt: turn.created_at,
    });
    if (turn.no_answer === 1) {
      group.noAnswer.add(turn.person);
      continue;
    }
    group.votes.set(turn.person, turn.reason);
    // "Missing a source" says the document isn't there, not that the cited one is wrong.
    if (turn.reason !== "missing_source") {
      for (const id of JSON.parse(turn.cited_json) as string[]) {
        group.cited.set(id, (group.cited.get(id) ?? 0) + 1);
      }
    }
  }
  for (const group of groups.values()) {
    group.answeredSince =
      group.turns.size === 0 &&
      group.fileTurns.size === 0 &&
      group.requests.length > 0 &&
      group.requests.every((request) =>
        (requestAnswers.get(personKey(group.key, request.principalId)) ?? []).some((answer) => answers(answer, request)),
      );
    for (const person of peopleOf(group)) {
      for (const fileId of new Set([null, group.fileTurns.get(person)?.fileId ?? null])) {
        const key = answerKey(group.key, person, fileId);
        const at = answered.part.get(key);
        if (at !== undefined && at > (answered.whole.get(key) ?? 0)) {
          group.partAt.set(person, Math.max(at, group.partAt.get(person) ?? 0));
        }
      }
    }
  }
  return { groups: [...groups.values()], waiting };
}

/** `rewritten`: the open draft holds a new version of it, not only new dates or readers. */
type CatalogDocument = { document: ToFixDocument; reviewBy: string | null; rewritten: boolean };

/**
 * Documents of one generation (null: the active one) that this admin can read and that are past Review by or named.
 * Private ones can't be changed here.
 */
async function loadDocuments(
  corpus: SqlExecutor,
  principal: Principal,
  today: string,
  named: string[],
  generationId: string | null,
): Promise<CatalogDocument[]> {
  const readable = readableCatalogRow(principal);
  const { results } = await corpus
    .prepare(
      `SELECT c.document_id AS id, c.title, c.file_name, c.review_by,
              EXISTS (
                SELECT 1 FROM documents d JOIN synced_sources x ON x.source_id = d.source_id
                WHERE d.id = c.document_id AND x.connected = 1
              ) AS synced,
              EXISTS (
                SELECT 1 FROM drafts o JOIN upload_batches b ON b.generation_id = o.generation_id
                JOIN upload_files f ON f.batch_id = b.id AND f.stage <> 'failed'
                WHERE o.closed_at IS NULL AND f.document_id = c.document_id
              ) AS rewritten,
              EXISTS (
                SELECT 1 FROM drafts o JOIN draft_actions a ON a.generation_id = o.generation_id
                WHERE o.closed_at IS NULL AND a.document_id = c.document_id
              ) AS edited
       FROM document_catalog c
       WHERE c.generation_id = COALESCE(?, (SELECT active_generation_id FROM corpus_state WHERE singleton = 1))
         AND c.access_scope <> 'private'
         AND (c.review_by < ? OR c.document_id IN (SELECT value FROM json_each(?)))
         AND ${readable.sql}`,
    )
    .bind(generationId, today, JSON.stringify(named), ...readable.params)
    .all<{ id: string; title: string; file_name: string; review_by: string | null; synced: number; rewritten: number; edited: number }>();
  return results.map((row) => ({
    document: {
      id: row.id,
      title: row.title,
      fileName: fileNameOf(row.file_name),
      synced: row.synced === 1,
      inDraft: row.rewritten === 1 || row.edited === 1,
    },
    reviewBy: row.review_by,
    rewritten: row.rewritten === 1,
  }));
}

async function questionItem(group: Group, documents: Map<string, CatalogDocument>, waiting: boolean): Promise<ToFixQuestion> {
  const reasons = new Map<FeedbackReason | null, number>();
  for (const reason of group.votes.values()) {
    reasons.set(reason, (reasons.get(reason) ?? 0) + 1);
  }
  const cited = [...group.cited]
    .filter(([id]) => documents.has(id))
    .sort(([left, a], [right, b]) => b - a || left.localeCompare(right))[0];
  const document = cited ? documents.get(cited[0])! : null;
  return {
    kind: "question",
    id: await questionId(group.key),
    wordings: group.wordings,
    askedAfter: group.askedAfter,
    people: new Set([...group.noAnswer, ...group.votes.keys()]).size,
    noAnswer: group.noAnswer.size,
    withFile: group.fileTurns.size,
    requestIds: group.requestIds,
    votes: [...reasons].map(([reason, people]) => ({ reason, people })).sort((a, b) => b.people - a.people),
    lastAt: group.lastAt,
    document: document?.document ?? null,
    rewritten: document?.rewritten ?? false,
    waiting,
    answeredSince: group.answeredSince,
  };
}

export const questionId = async (key: string) => `q-${(await sha256Hex(key)).slice(0, 24)}`;

function isWaiting(item: ToFixItem): boolean {
  switch (item.kind) {
    case "question":
      return item.waiting;
    case "overdue":
      return item.document.inDraft;
    case "conflict":
      return item.a.document.inDraft || item.b.document.inDraft;
  }
}

/** Pairs of passages an admin said don't disagree. */
async function loadDismissedConflicts(db: OperationsDatabase): Promise<Set<string>> {
  const { results } = await db
    .prepare(`SELECT problem_key AS id FROM dismissed_problems WHERE kind = 'conflict'`)
    .bind()
    .all<{ id: string }>();
  return new Set(results.map((row) => row.id));
}

const documentIdsOf = (conflicts: FoundConflict[]) =>
  conflicts.flatMap(({ a, b }) => [a.passage.documentId, b.passage.documentId]);

/** The ones between two documents this admin can read. Any other isn't shown, counted or hinted at. */
function conflictItems(
  conflicts: FoundConflict[],
  documents: Map<string, ToFixDocument>,
  reach: Map<string, number>,
): ToFixConflict[] {
  const sideView = ({ passage, quote, effectiveDate }: FoundSide): ConflictSideView | null => {
    const document = documents.get(passage.documentId);
    const start = passage.content.indexOf(quote);
    return document
      ? { document, effectiveDate, section: passage.sectionHeading, text: passage.content, start, end: start + quote.length }
      : null;
  };
  return conflicts.flatMap(({ id, difference, foundAt, a, b }): ToFixConflict[] => {
    const [left, right] = [sideView(a), sideView(b)];
    const people = Math.max(reach.get(a.passage.documentId) ?? 0, reach.get(b.passage.documentId) ?? 0);
    return left && right ? [{ kind: "conflict", id, difference, a: left, b: right, people, foundAt }] : [];
  });
}

/** What an admin sees of the disagreements between a generation's documents. */
export async function loadConflictItems(input: {
  operations: OperationsDatabase;
  corpus: SqlExecutor;
  principal: Principal;
  generationId: string;
}): Promise<ToFixConflict[]> {
  const { operations, corpus, principal, generationId } = input;
  const [found, dismissed] = await Promise.all([loadConflicts(corpus, generationId), loadDismissedConflicts(operations)]);
  const open = openConflicts(found, dismissed);
  const documents = await loadDocuments(corpus, principal, "", documentIdsOf(open), generationId);
  return conflictItems(open, new Map(documents.map(({ document }) => [document.id, document])), new Map());
}

/**
 * Everything wrong with the knowledge that this admin may know about, one item per problem, the ones that affect most
 * people first. `owner` limits the questions to one person's own (the public demo).
 */
export async function loadToFix(input: {
  operations: OperationsDatabase;
  corpus: SqlExecutor;
  principal: Principal;
  owner: string | null;
  now: number;
}): Promise<ToFixItem[]> {
  const { operations, corpus, principal, owner, now } = input;
  const since = now - TO_FIX_DAYS * DAY_MS;
  const today = new Date(now).toISOString().slice(0, 10);
  const [{ groups, waiting }, reach, found, dismissed] = await Promise.all([
    loadQuestions(operations, since, owner),
    loadReach(operations, since, owner),
    loadConflicts(corpus, null),
    loadDismissedConflicts(operations),
  ]);
  const conflicts = openConflicts(found, dismissed);
  const named = [...new Set([...groups.flatMap((group) => [...group.cited.keys()]), ...documentIdsOf(conflicts)])];
  // Passages and readers come from one generation: a promotion in between must not show an old passage to the new
  // version's readers. With no passage to show there's nothing to match.
  const documents = await loadDocuments(corpus, principal, today, named, found[0]?.generationId ?? null);
  const byId = new Map(documents.map(({ document }) => [document.id, document]));
  const catalog = new Map(documents.map((item) => [item.document.id, item]));
  const overdue = documents.flatMap(({ document, reviewBy }): ToFixOverdue[] =>
    reviewBy !== null && reviewBy < today
      ? [{ kind: "overdue", id: document.id, document, reviewBy, people: reach.get(document.id) ?? 0 }]
      : [],
  );
  const questions = await Promise.all(groups.map((group) => questionItem(group, catalog, waiting.has(group.key))));
  const at = (item: ToFixItem) =>
    item.kind === "question" ? item.lastAt : item.kind === "conflict" ? item.foundAt : Date.parse(item.reviewBy);
  return [...questions, ...overdue, ...conflictItems(conflicts, byId, reach)].sort(
    (left, right) =>
      Number(isWaiting(left)) - Number(isWaiting(right)) ||
      right.people - left.people ||
      at(right) - at(left) ||
      left.id.localeCompare(right.id),
  );
}

export function summarizeToFix(items: ToFixItem[]): ToFixSummaryResponse {
  const open = items.filter((item) => !isWaiting(item));
  const count = (kind: ToFixItem["kind"]) => open.filter((item) => item.kind === kind).length;
  return { questions: count("question"), documents: count("overdue"), conflicts: count("conflict") };
}

export const pageOfToFix = (items: ToFixItem[]) => items.slice(0, TO_FIX_MAX);

/** Puts a question aside for everyone up to `through`. Asked again after that, it's a problem again. */
export async function dismissQuestion(
  db: OperationsDatabase,
  input: { question: string; through: number; by: AdminChange; now: number },
): Promise<void> {
  const key = normalizeRequestQuestion(input.question);
  await dismissProblem(db, { ...input, kind: "question", key, targetId: await questionId(key) });
}

/** Puts a pair of passages aside for everyone. Its id comes from their digests, so a changed passage is a new pair. */
export async function dismissConflict(
  db: OperationsDatabase,
  input: { id: string; by: AdminChange; now: number },
): Promise<void> {
  await dismissProblem(db, { ...input, kind: "conflict", key: input.id, targetId: input.id, through: input.now });
}

async function dismissProblem(
  db: OperationsDatabase,
  input: { kind: "question" | "conflict"; key: string; targetId: string; through: number; by: AdminChange; now: number },
): Promise<void> {
  const { kind, key, targetId } = input;
  const audit = adminAuditStatement(
    db,
    {
      adminPrincipalId: input.by.adminPrincipalId,
      action: `${kind}.dismiss`,
      targetType: kind,
      targetId,
      before: null,
      after: { through: input.through },
      requestId: input.by.requestId,
    },
    undefined,
    input.now,
  );
  await db.batch([
    audit.statement,
    db
      .prepare(
        `INSERT INTO dismissed_problems (kind, problem_key, through, dismissed_by, dismissed_at)
         VALUES (?, ?, ?, ?, ?)
         ON CONFLICT (kind, problem_key) DO UPDATE SET
           through = MAX(dismissed_problems.through, excluded.through),
           dismissed_by = excluded.dismissed_by, dismissed_at = excluded.dismissed_at`,
      )
      .bind(kind, key, input.through, input.by.adminPrincipalId, input.now),
  ]);
}

/**
 * Every question that's a problem now, by its normalized words, with who it affects. For the server only. Without
 * `dismissals`, the ones that would be a problem if nobody had put them aside are in it too.
 */
export async function loadQuestionGroups(
  db: OperationsDatabase,
  now: number,
  { dismissals = true }: { dismissals?: boolean } = {},
): Promise<Map<string, Group>> {
  const { groups } = await loadQuestions(db, now - TO_FIX_DAYS * DAY_MS, null, dismissals);
  return new Map(groups.map((group) => [group.key, group]));
}

export const findQuestion = async (db: OperationsDatabase, question: string, now: number): Promise<Group | undefined> =>
  (await loadQuestionGroups(db, now)).get(normalizeRequestQuestion(question));

export const peopleOf = (group: Group): string[] => [...new Set([...group.noAnswer, ...group.votes.keys()])];

/** Why people voted a question's answers down: each different reason once. */
export async function loadReasons(db: OperationsDatabase, question: string, now: number): Promise<FeedbackReason[]> {
  const group = await findQuestion(db, question, now);
  return [...new Set(group?.votes.values())].filter((reason) => reason !== null);
}

/** What each of these people can read by. Removed accounts are left out. */
export async function loadGrants(db: OperationsDatabase, people: string[]): Promise<Principal[]> {
  const { results } = await db
    .prepare(
      `SELECT p.id, (SELECT json_group_array(role) FROM roles WHERE principal_id = p.id) AS roles,
              (SELECT json_group_array(department) FROM departments WHERE principal_id = p.id) AS departments
       FROM principals p
       WHERE p.id IN (SELECT value FROM json_each(?))
         AND NOT EXISTS (SELECT 1 FROM auth_users u WHERE u.id = p.id AND u.disabled_at IS NOT NULL)
       ORDER BY p.id`,
    )
    .bind(JSON.stringify(people))
    .all<{ id: string; roles: string; departments: string }>();
  return results.map((row) => ({
    userId: row.id,
    roles: JSON.parse(row.roles) as string[],
    departments: JSON.parse(row.departments) as string[],
  }));
}

/** What each person a question affects can read by, with no names: how many of them a new document would reach. */
export async function loadAskers(
  db: OperationsDatabase,
  question: string,
  now: number,
): Promise<{ roles: string[]; departments: string[] }[]> {
  const group = await findQuestion(db, question, now);
  const grants = group ? await loadGrants(db, peopleOf(group)) : [];
  return grants.map(({ roles, departments }) => ({ roles, departments }));
}

/** Notes that the open draft holds a fix for a question, so its row waits instead of asking for another. */
export async function recordQuestionFix(
  db: OperationsDatabase,
  input: { id: string; question: string; generationId: string; documentId: string; createdBy: string; now: number },
): Promise<void> {
  await db
    .prepare(
      `INSERT INTO question_fixes (id, question_normalized, generation_id, document_id, created_by, created_at)
       VALUES (?, ?, ?, ?, ?, ?) ON CONFLICT (id) DO NOTHING`,
    )
    .bind(input.id, normalizeRequestQuestion(input.question), input.generationId, input.documentId, input.createdBy, input.now)
    .run();
}

/** How long the words of a settled or dismissed question are kept: twice what To fix looks back. */
const QUESTION_WORDS_MS = 2 * TO_FIX_DAYS * DAY_MS;
/** Rows deleted per run from each table. */
const QUESTION_WORDS_PER_RUN = 500;

/**
 * Deletes settled fixes and marks, and dismissed questions, once they're old. They hold the question's words, and once
 * its asker deleted the chat, an erase can't find them. Nothing here changes with it: no list reads a settled fix or
 * mark, and a dismissal this old puts nothing aside any more (`loadClosed`). One that waits in a draft stays.
 */
export async function pruneQuestionWords(db: OperationsDatabase, now: number): Promise<void> {
  await db.batch(
    [
      ["question_fixes", `settled_at < ?`],
      ["question_marks", `settled_at < ?`],
      ["dismissed_problems", `kind = 'question' AND through < ?`],
    ].map(([table, old]) =>
      db
        .prepare(`DELETE FROM ${table} WHERE rowid IN (SELECT rowid FROM ${table} WHERE ${old} LIMIT ?)`)
        .bind(now - QUESTION_WORDS_MS, QUESTION_WORDS_PER_RUN),
    ),
  );
}
