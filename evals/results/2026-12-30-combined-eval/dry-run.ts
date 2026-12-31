/**
 * The whole eval without a paid call or a server: the driver and the report as they'll run, against executeTurn of the
 * three patched checkouts in this process, on the real documents in SQLite and a scripted model. It proves the trace,
 * the reasons of unsaved failed turns, the money count, the stop, the resume and the report. It can't show that
 * wrangler starts or that Workers AI sends usage: the three smoke turns of run.sh do that first.
 * Usage: jiti dry-run.ts <folder with brain-main, brain-a6 and brain-old>
 */
import assert from "node:assert/strict";
import { appendFileSync, mkdtempSync, readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import path from "node:path";

import type { WorkersAiRunner } from "../../../src/lib/embeddings/workers-ai-embed";
import { brightwellSeedDocuments } from "../../../src/lib/eval/brightwell-seed";
import { LOOPBACK_DEPARTMENTS, LOOPBACK_PRINCIPAL_ID, LOOPBACK_ROLES } from "../../../src/lib/store/loopback-principal";
import { drive, finishedUnits, Incomplete, LOCKED_USD, readLines, readTrace, spentUsd, SpendLimit, TOTAL_USD, type Transport } from "./drive";
import { unitsOf, type Arm, type Unit } from "./plan";
import { repairGuessed, report } from "./report";

type Sqlite = {
  exec(sql: string): void;
  prepare(sql: string): { all(...values: unknown[]): unknown[]; run(...values: unknown[]): { changes: number | bigint }; columns(): unknown[] };
};
const { DatabaseSync } = createRequire(__filename)("node:sqlite") as { DatabaseSync: new (file: string) => Sqlite };

/** D1's calls on an in-memory SQLite database made by a checkout's own migrations. */
function d1(migrations: string) {
  const db = new DatabaseSync(":memory:");
  for (const name of readdirSync(migrations).filter((each) => each.endsWith(".sql")).sort()) db.exec(readFileSync(path.join(migrations, name), "utf8"));
  const statement = (sql: string, values: unknown[] = []) => {
    const run = () => {
      const prepared = db.prepare(sql);
      if (prepared.columns().length > 0) {
        const results = prepared.all(...values);
        return { results, success: true, meta: { changes: results.length } };
      }
      return { results: [], success: true, meta: { changes: Number(prepared.run(...values).changes) } };
    };
    return {
      bind: (...bound: unknown[]) => statement(sql, bound),
      all: async () => run(),
      run: async () => run(),
      first: async () => run().results[0] ?? null,
      now: run,
    };
  };
  return {
    prepare: (sql: string) => statement(sql),
    batch: async (statements: Array<{ now(): unknown }>) => {
      db.exec("BEGIN");
      try {
        const results = statements.map((each) => each.now());
        db.exec("COMMIT");
        return results;
      } catch (error) {
        db.exec("ROLLBACK");
        throw error;
      }
    },
  };
}

const NOT_FOUND = "I do not have enough evidence in the indexed documents to answer that.";
const quotes = new Map<string, string[]>();
for (const [step, arm] of [["tuning", "main"], ["first-search", "main"], ["follow-ups", "main"]] as const) {
  for (const { turns } of unitsOf(step, arm, 1)) for (const { query, question } of turns) quotes.set(query, question?.evidence.map(({ quote }) => quote) ?? []);
}

type Message = { role: string; content?: unknown };
const USAGE = { prompt_tokens: 3000, completion_tokens: 100, prompt_tokens_details: { cached_tokens: 1000 }, completion_tokens_details: { reasoning_tokens: 40 } };

/** What the scripted model does instead of answering, by question id. Each entry is used up by one turn. */
type Trouble = "capacity" | "uncited" | "searches on" | "hang" | "crash";

function scriptedModel(trouble: () => Trouble | undefined): WorkersAiRunner {
  const reply = (message: object, finish = "stop") => ({ choices: [{ finish_reason: finish, message }], usage: USAGE });
  const search = (query: string) =>
    reply({ content: null, tool_calls: [{ id: `s${Math.random()}`, type: "function", function: { name: "search_knowledge", arguments: JSON.stringify({ query }) } }] }, "tool_calls");
  return {
    run: async (_model, input) => {
      if ("contexts" in input) return { response: (input.contexts as unknown[]).map((_, id) => ({ id, score: 0.9 - id / 100 })) };
      if (!("messages" in input)) throw new Error("the dry run has no embeddings");
      const messages = input.messages as Message[];
      const system = JSON.stringify(messages[0]);
      const said = (message: Message) => (typeof message.content === "string" ? message.content : JSON.stringify(message.content ?? ""));
      if (system.includes("You check whether a draft answer covers")) return reply({ content: '{"quotes":[],"unanswered":[]}' });
      if (system.includes("You repair citation formatting")) return reply({ content: '{"quotes":[]}' });
      if (trouble() === "capacity") throw new Error("3040: Capacity temporarily exceeded, please try again.");
      const lastUser = messages.findLastIndex(({ role }) => role === "user");
      const asked = said(messages[lastUser]);
      const results = messages.slice(lastUser).filter(({ role }) => role === "tool").map(said);
      if (results.length === 0 || trouble() === "searches on") return search(asked.slice(0, 200));
      if (trouble() === "uncited") return reply({ content: "Refunds are escalated to the chief astronaut on Mars within nine parsecs.[1]" });
      // The key's own quotes, each behind the label of the passage it stands in.
      const passages = results.join("\n\n").split(/\n\n(?=\[\d+\] )/);
      const wanted = [...quotes].find(([query]) => asked.includes(query))?.[1] ?? [];
      const found = wanted.flatMap((quote) => {
        const label = passages.find((passage) => passage.includes(quote))?.match(/\[\d+\]/)?.[0];
        return label ? [`${quote} ${label}`] : [];
      });
      if (found.length === 0) return reply({ content: NOT_FOUND });
      return reply({ content: [...found, ...(found.length < wanted.length ? [NOT_FOUND] : [])].join("\n\n") });
    },
  };
}

const realNow = Date.now;
let skipped = 0;
// Waiting only moves the clock, for the driver and the app alike.
Date.now = () => realNow() + skipped;

class Crash extends Error {}

async function brain(work: string, arm: Arm, log: string): Promise<{ transport: Transport; trouble: Map<string, Trouble[]> }> {
  const checkout = path.join(work, `brain-${arm}`);
  const from = async <Module>(file: string) => (await import(path.join(checkout, file))) as Module;
  const { executeTurn } = await from<typeof import("../../../src/lib/brain/execute-turn")>("src/lib/brain/execute-turn");
  const { seedCorpusDocuments } = await from<typeof import("../../../src/lib/store/corpus-seed")>("src/lib/store/corpus-seed");
  const { promoteGeneration } = await from<typeof import("../../../src/lib/store/corpus-d1")>("src/lib/store/corpus-d1");
  const { ensureLoopbackPrincipal } = await from<typeof import("../../../src/lib/store/loopback-principal")>("src/lib/store/loopback-principal");
  const { resolveTurnRepeat } = await from<typeof import("../../../workers/brain/src/routes/chat")>("workers/brain/src/routes/chat");
  const seed = await from<{ brightwellSeedDocuments: typeof brightwellSeedDocuments }>("src/lib/eval/brightwell-seed");
  const corpus = d1(path.join(checkout, "migrations/corpus")) as never;
  const operations = d1(path.join(checkout, "migrations/operations")) as never;
  await ensureLoopbackPrincipal(operations, "dev@localhost");
  const { generationId } = await seedCorpusDocuments({ db: corpus, documents: seed.brightwellSeedDocuments() });
  await promoteGeneration(corpus, generationId);

  const trouble = new Map<string, Trouble[]>();
  let current: Trouble | undefined;
  const ai = scriptedModel(() => current);
  const principal = { id: LOOPBACK_PRINCIPAL_ID, subject: "dev@localhost", kind: "user" as const, roles: [...LOOPBACK_ROLES], departments: [...LOOPBACK_DEPARTMENTS] };
  const lock = { acquire: async (runId: string) => ({ ok: true, runId }), cancelled: async () => false, release: async () => ({ ok: true }) };
  const transport: Transport = {
    post: async (body) => {
      const requestId = String(body.requestId);
      current = [...trouble].find(([id]) => requestId.includes(`-${id}-`))?.[1].shift();
      if (current === "crash") throw new Crash("the machine went down");
      if (current === "hang") throw Object.assign(new Error("too slow"), { name: "TimeoutError" });
      const env = { OPERATIONS_DB: operations, CORPUS_DB: corpus } as never;
      const repeat = body.repeatOfMessageId ? await resolveTurnRepeat(env, principal, body.repeatOfMessageId, body.conversationId, requestId) : null;
      try {
        const answer = await executeTurn({
          operations,
          corpus,
          ai,
          lockFor: () => lock,
          principal,
          assumedPrincipal: body.assumePrincipal as never,
          evalReasoningEffort: body.evalReasoningEffort as never,
          evalFirstSearch: body.evalFirstSearch as never,
          question: repeat?.question ?? String(body.question),
          conversationId: body.conversationId as string | undefined,
          repeatOfUserMessageId: repeat?.repeatOfUserMessageId,
          historyBeforeUserMessageId: repeat?.repeatOfUserMessageId,
          requestId,
          persistConversation: body.persistConversation as boolean,
        });
        return { status: 200, body: JSON.parse(JSON.stringify(answer)) as Record<string, unknown> };
      } catch (error) {
        if ((error as Error).name !== "WorkerUnavailableError") throw error;
        return { status: 503, body: null };
      }
    },
    logSize: () => statSync(log).size,
    trace: (from, requestId) => readTrace(log, from, requestId),
    sleep: async (ms) => void (skipped += ms),
    now: Date.now,
  };
  return { transport, trouble };
}

async function main() {
  const work = path.resolve(process.argv[2] ?? "");
  const folder = mkdtempSync(path.join(tmpdir(), "combined-eval-dry-"));
  const file = path.join(folder, "turns.jsonl");
  const said: string[] = [];
  const say = (text: string) => void said.push(text);
  const print = console.log;
  let log = "";
  for (const level of ["log", "warn", "error"] as const) console[level] = (...args: unknown[]) => appendFileSync(log, `${args.map(String).join(" ")}\n`);
  const capUsd = TOTAL_USD - LOCKED_USD;
  const asked = () => [...finishedUnits(readLines(file)).values()].flat();
  const row = (arm: Arm, id: string) => asked().find((each) => each.arm === arm && each.id === id)!;
  const failures = () => readLines(file).filter((line) => line.kind === "failed").map((line) => `${line.arm} ${line.id} ${line.reason}`);

  const start = async (arm: Arm) => {
    log = path.join(folder, `brain-${arm}.txt`);
    writeFileSync(log, "");
    return brain(work, arm, log);
  };
  const main = await start("main");
  const run = (units: Unit[], transport = main.transport, cap = capUsd) => drive(units, { file, transport, capUsd: cap, say });

  // A crash in the middle: the turn counts as spent, and the next start goes on from there.
  main.trouble.set("cq003", ["capacity", "hang"]);
  main.trouble.set("bh018", ["uncited"]);
  main.trouble.set("refunds", ["uncited"]);
  main.trouble.set("cq009", ["searches on"]);
  main.trouble.set("bp002", ["crash"]);
  const tuning = unitsOf("tuning", "main", 1);
  const post = main.transport.post;
  const crashing: Transport = {
    ...main.transport,
    post: async (...args) => {
      try {
        return await post(...args);
      } catch (error) {
        // The process is gone, so nothing is written after "started".
        if (error instanceof Crash) await new Promise((_, reject) => setImmediate(() => reject(error))).catch(() => (crashed = true));
        throw error;
      }
    },
    logSize: () => {
      if (crashed) throw new Crash("gone");
      return main.transport.logSize();
    },
    trace: (...args) => {
      if (crashed) throw new Crash("gone");
      return main.transport.trace(...args);
    },
  };
  let crashed = false;
  await assert.rejects(run(tuning, crashing), Crash);
  crashed = false;
  const before = finishedUnits(readLines(file)).size;
  const spentAtCrash = spentUsd(readLines(file));
  assert.ok(before > 0 && before < tuning.length);
  const crashedTurns = readLines(file).filter((line) => line.kind === "started").length - readLines(file).filter((line) => line.kind === "asked" || line.kind === "failed").length;
  assert.equal(crashedTurns, 1, "the crashed turn has a start and no end");
  await run(tuning);
  assert.equal(finishedUnits(readLines(file)).size, tuning.length);
  assert.ok(spentUsd(readLines(file)) > spentAtCrash);
  const startedOnce = readLines(file).filter((line) => line.kind === "started" && line.id === "cq001");
  assert.equal(startedOnce.length, 1, "a finished question isn't asked again");
  assert.deepEqual(failures(), ["main cq003 model_error", "main cq003 timeout"], "a call that failed and a turn with no answer are asked again");
  // An unsupported draft: the app shows the passage with the most words of the question when the repair finds nothing.
  assert.deepEqual([row("main", "bh018").answerType, repairGuessed(row("main", "bh018"))], ["grounded", true]);
  // With no two words to go by it refuses, and says that the draft was at fault.
  const aside = path.join(folder, "aside.jsonl");
  const refunds: Unit = { key: "smoke/main/9/refunds", step: "smoke", arm: "main", run: 9, saved: false, turns: [{ id: "refunds", query: "Refunds?", ticket: { answer: true } }] };
  await drive([refunds], { file: aside, transport: main.transport, capUsd, say });
  assert.equal([...finishedUnits(readLines(aside)).values()][0][0].reason, "invalid_draft");
  const partial = row("main", "cq006");
  assert.deepEqual([partial.right, partial.stated, partial.missingPart], [false, true, true], "a right part with the missing-part line");
  assert.equal(row("main", "cq013").reason, "model_abstained_with_evidence");
  // The one the response never tells: an unsaved turn that failed.
  const failed = row("main", "cq009");
  assert.deepEqual([failed.answerType, failed.right], ["unavailable", false]);
  assert.match(failed.reason!, /_limit$/);
  assert.ok(asked().every((each) => each.estimated === 0 && each.calls.length > 0));

  await run(unitsOf("smoke", "main", 1));
  await run(unitsOf("follow-ups", "main", 1));
  const again = row("main", "fu01-again");
  assert.equal(again.response.conversationId, row("main", "fu01-t1").response.conversationId);
  main.trouble.set("ticket3-t1", ["searches on"]);
  await run(unitsOf("tickets", "main", 1));
  assert.match(row("main", "ticket3-t1").reason!, /_limit$/, "a stored failed turn's reason comes from D1");
  await run(unitsOf("first-search", "main", 1).slice(0, 20));
  const pair = asked().filter((each) => each.step === "first-search" && each.unit.endsWith(asked().find(({ step }) => step === "first-search")!.id));
  assert.deepEqual(new Set(pair.map(({ firstSearch }) => firstSearch)), new Set(["model", "host"]));

  const a6 = await start("a6");
  await run(unitsOf("tuning", "a6", 1), a6.transport);
  assert.equal(row("a6", "cq006").response.promptVersion, "grounded-answer.v20-a6");
  const old = await start("old");
  old.trouble.set("cq009", ["searches on"]);
  await run(unitsOf("tuning", "old", 1), old.transport);
  assert.equal(row("old", "cq009").reason, "unknown (old code)");
  assert.equal(row("old", "cq001").response.promptVersion, "grounded-answer.v18");

  // The money stop, and a service that stays down.
  const now = await start("main");
  const openBefore = finishedUnits(readLines(file)).size;
  await assert.rejects(run(unitsOf("tuning", "main", 2), now.transport, spentUsd(readLines(file)) + 0.065), SpendLimit);
  const spent = spentUsd(readLines(file));
  await assert.rejects(run(unitsOf("tuning", "main", 2), now.transport, spent), SpendLimit);
  assert.equal(spentUsd(readLines(file)), spent, "nothing is asked at the limit");
  assert.ok(finishedUnits(readLines(file)).size > openBefore);
  const down: Transport = { ...now.transport, post: async () => ({ status: 503, body: null }) };
  await assert.rejects(run(unitsOf("tuning", "main", 3), down), Incomplete);
  // The locked questions stay unread here: only their number is checked.
  assert.equal(unitsOf("locked", "main", 1).length, 120);

  const text = report(readLines(file), new Map(brightwellSeedDocuments().map(({ documentId, body }) => [documentId, body])));
  for (const title of ["By kind of question", "Why turns were refused", "Tables", "Spreadsheet rows", "A6 (#551)", "First search by the app"]) assert.ok(text.includes(title), title);
  const out = path.join(work, "dry-report.md");
  writeFileSync(out, text);
  console.log = print;
  print(`dry run passed: ${asked().length} turns kept of ${readLines(file).filter((line) => line.kind === "started").length} asked, no paid call. The report's shape: ${out}`);
  print(`Its lines: ${file}`);
}

main().catch((error: Error) => {
  process.stderr.write(`dry run failed: ${error.stack ?? error.message}\n`);
  process.exitCode = 1;
});
