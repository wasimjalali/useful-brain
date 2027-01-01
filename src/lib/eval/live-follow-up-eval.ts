/**
 * The live follow-up eval: short Brightwell conversations asked of a running Brain as saved conversations of its
 * loopback user. No `assumePrincipal` is sent, because an assumed person's history is empty on purpose. Before each
 * follow-up the harness reads the conversation back and stops unless Brain holds every earlier answer.
 *
 *   npx wrangler dev --config workers/brain/wrangler.jsonc --port 8789 --persist-to <fresh dir>
 *   npx jiti src/lib/eval/live-follow-up-eval.ts --live http://127.0.0.1:8789                   # the 8 locked conversations
 *   npx jiti src/lib/eval/live-follow-up-eval.ts --live http://127.0.0.1:8789 \
 *     --questions content/brightwell/tuning-follow-up-questions.json                            # the 4 tuning ones
 *
 * A turn passes on citing a gold document and stating every expected fact; an unanswerable one passes only by
 * abstaining. `--model`, `--expect-model`, `--effort` and `--pace` work as in live-brightwell-eval.ts.
 */
import { createHash } from "node:crypto";
import path from "node:path";

import type { FailedTurnRef } from "../rag/app-errors";
import type { Conversation } from "../rag/chat-history";
import { CHAT_MODEL_ID, type ReasoningEffort } from "../models/selection";
import {
  FOLLOW_UP_LOCKED_FILE,
  TURN_KINDS,
  loadBrightwellConversations,
  type BrightwellConversation,
  type ConversationTurn,
  type TurnKind,
} from "./brightwell-conversations";
import { brightwellSeedDocuments } from "./brightwell-seed";
import {
  assertBrightwellCorpus,
  brightwellOutputPaths,
  parseBrightwellArgs,
  scoreBrightwellAnswer,
  summarizeBrightwell,
  toEvalQuestion,
  writeJson,
  type BrightwellAnswerScore,
} from "./live-brightwell-eval";
import {
  assertNoFailedCalls,
  brainJson,
  confirmedPipelineVersion,
  ensureSeeded,
  harnessProvenance,
  latencySummary,
  liveTurn,
  questionSetDigest,
  toEvalAnswer,
  waitForPace,
} from "./live-northwind-eval";

export type FollowUpRow = BrightwellAnswerScore & {
  conversationId: string;
  kind: TurnKind;
  query: string;
  /** The answer as the person reads it, so a missing fact can be judged by eye. */
  answer: string;
  latencyMs: number;
};

type SavedTurn = { question: string; assistantMessageId: string };

/** Stops the run unless Brain's saved conversation holds exactly the earlier turns, each one answered. */
async function assertSavedHistory(brainUrl: string, turnId: string, savedId: string, earlier: SavedTurn[]): Promise<void> {
  const saved = await brainJson<Conversation>(brainUrl, `/conversations/${savedId}`);
  const answered = saved.turns.map((turn) => ({
    question: turn.question,
    assistantMessageId: turn.answer?.assistantMessageId ?? null,
  }));
  if (JSON.stringify(answered) !== JSON.stringify(earlier)) {
    throw new Error(`${turnId}: the saved conversation doesn't hold the ${earlier.length} earlier answer(s), so this isn't a follow-up`);
  }
}

/** Asks one saved turn. A failed attempt is stored in Brain, so the next attempt retries that turn, as the app does. */
async function askSavedTurn(
  brainUrl: string,
  turn: ConversationTurn,
  savedId: string | undefined,
  override: { model?: string; effort?: ReasoningEffort },
) {
  const requestId = `eval-${turn.questionId}-${Date.now()}`;
  let retries = 0;
  let startedAt = Date.now();
  const attempt = (failedTurn: FailedTurnRef | undefined) => ({
    method: "POST",
    body: JSON.stringify({
      ...(failedTurn
        ? { retryOfMessageId: failedTurn.assistantMessageId, requestId: `${requestId}-r${(retries += 1)}` }
        : { question: turn.query, requestId, persistConversation: true, ...(savedId ? { conversationId: savedId } : {}) }),
      ...(override.model ? { evalModel: override.model } : {}),
      ...(override.effort ? { evalReasoningEffort: override.effort } : {}),
    }),
  });
  const response = await liveTurn(brainUrl, turn.questionId, (failedTurn) => {
    startedAt = Date.now();
    return attempt(failedTurn);
  });
  // The attempt that answered: a retry's backoff is not the Brain's latency.
  return { response, startedAt, latencyMs: Date.now() - startedAt };
}

/** Asks every conversation in order. `onRow` sees the rows so far after each turn, so a stopped run keeps its answers. */
export async function runConversations(
  conversations: BrightwellConversation[],
  options: {
    brainUrl: string;
    model?: string;
    expectedModel: string;
    effort?: ReasoningEffort;
    paceMs?: number;
    onRow?: (rows: FollowUpRow[]) => void;
  },
): Promise<{ rows: FollowUpRow[]; pipelineVersion: string | undefined }> {
  const { brainUrl, model, expectedModel, effort } = options;
  const rows: FollowUpRow[] = [];
  let pipelineVersion: string | undefined;
  let lastStartedAt: number | undefined;
  for (const conversation of conversations) {
    let savedId: string | undefined;
    const earlier: SavedTurn[] = [];
    for (const turn of conversation.turns) {
      await waitForPace(lastStartedAt, options.paceMs ?? 0);
      process.stderr.write(`live ${turn.questionId}\n`);
      if (savedId) {
        await assertSavedHistory(brainUrl, turn.questionId, savedId, earlier);
      }
      const { response, startedAt, latencyMs } = await askSavedTurn(brainUrl, turn, savedId, { model, effort });
      lastStartedAt = startedAt;
      if (response.assumedPrincipal) {
        throw new Error(`${turn.questionId}: Brain answered as an assumed person, who has no history`);
      }
      if (!response.conversationId || !response.assistantMessageId || (savedId && response.conversationId !== savedId)) {
        throw new Error(`${turn.questionId}: Brain didn't save the turn in its conversation`);
      }
      pipelineVersion = confirmedPipelineVersion(turn.questionId, response, expectedModel, pipelineVersion, effort);
      assertNoFailedCalls(turn.questionId, response);
      savedId = response.conversationId;
      earlier.push({ question: turn.query, assistantMessageId: response.assistantMessageId });
      rows.push({
        ...scoreBrightwellAnswer(toEvalQuestion(turn), toEvalAnswer(response)),
        category: turn.category,
        conversationId: conversation.conversationId,
        kind: turn.kind,
        query: turn.query,
        answer: response.answer,
        latencyMs,
      });
      options.onRow?.(rows);
    }
  }
  return { rows, pipelineVersion };
}

export function summarizeFollowUps(rows: FollowUpRow[], conversations: BrightwellConversation[]) {
  const tally = (some: FollowUpRow[]) => ({ scored: some.length, passed: some.filter((row) => row.status === "pass").length });
  return {
    ...summarizeBrightwell(rows, conversations.flatMap((conversation) => conversation.turns)),
    followUps: tally(rows.filter((row) => row.kind !== "opening")),
    byKind: Object.fromEntries(TURN_KINDS.map((kind) => [kind, tally(rows.filter((row) => row.kind === kind))])),
    conversations: {
      total: conversations.length,
      // Every turn of it passed.
      passed: conversations.filter((conversation) =>
        conversation.turns.every((turn) => rows.some((row) => row.questionId === turn.questionId && row.status === "pass")),
      ).length,
    },
    failures: rows
      .filter((row) => row.status === "fail")
      .map(({ questionId, kind, detail, query, answer }) => ({ questionId, kind, detail, query, answer })),
  };
}

export function parseFollowUpArgs(argv: string[]) {
  const { brainUrl, model, expectModel, effort, firstSearch, paceMs, sideBySide, questionsFile, resume, goOn, scoreUnavailable } = parseBrightwellArgs(
    argv,
    FOLLOW_UP_LOCKED_FILE,
  );
  if (firstSearch) {
    throw new Error("--first-search is for unsaved turns and follow-up turns are stored: drop it");
  }
  if (sideBySide > 1) {
    throw new Error("a conversation's turns follow each other: drop --side-by-side");
  }
  if (resume || goOn || scoreUnavailable) {
    throw new Error("a follow-up run always starts over and stops on an unavailable turn: drop --resume, --go-on and --score-unavailable");
  }
  return { brainUrl, model, expectModel, effort, paceMs, questionsFile };
}

async function main() {
  const args = parseFollowUpArgs(process.argv.slice(2));
  const conversations = loadBrightwellConversations(args.questionsFile ?? FOLLOW_UP_LOCKED_FILE);
  const model = args.model ?? args.expectModel ?? CHAT_MODEL_ID;
  const paths = brightwellOutputPaths(model, args.questionsFile, "follow-up-locked", args.effort);
  const seed = brightwellSeedDocuments();
  const seedIds = seed.map((document) => document.documentId);
  await assertBrightwellCorpus(args.brainUrl, seedIds);
  const generationId = await ensureSeeded(args.brainUrl, async () => seed);
  const { rows, pipelineVersion } = await runConversations(conversations, {
    brainUrl: args.brainUrl,
    model: args.model,
    expectedModel: model,
    effort: args.effort,
    paceMs: args.paceMs,
    onRow: (soFar) => writeJson(paths.checkpoint, { model, generationId, results: soFar }),
  });
  await assertBrightwellCorpus(args.brainUrl, seedIds);
  const provenance = {
    corpus: "brightwell",
    model,
    questionsFile: path.relative(process.cwd(), args.questionsFile ?? FOLLOW_UP_LOCKED_FILE),
    ...harnessProvenance(),
    seedDigest: createHash("sha256").update(JSON.stringify(seed)).digest("hex"),
    questionSetDigest: questionSetDigest(conversations.flatMap((conversation) => conversation.turns.map(toEvalQuestion))),
    pipelineVersion: pipelineVersion ?? null,
    generationId,
    latency: latencySummary(Object.fromEntries(rows.map((row) => [row.questionId, row.latencyMs])), rows.length, 0),
  };
  writeJson(paths.summary, { ...provenance, results: rows });
  const findings = { ...provenance, live: summarizeFollowUps(rows, conversations) };
  writeJson(paths.findings, findings);
  process.stdout.write(`${JSON.stringify(findings, null, 2)}\n`);
}

const entry = process.argv[1]?.replace(/\\/g, "/");
if (entry?.endsWith("live-follow-up-eval.ts") || entry?.endsWith("live-follow-up-eval.js")) {
  main().catch((error) => {
    process.stderr.write(`${error instanceof Error ? error.message : String(error)}\n`);
    process.exitCode = 1;
  });
}
