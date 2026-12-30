import { DurableObject } from "cloudflare:workers";

import { BoundedIdError, parseBoundedId } from "../../../src/lib/cf/bounded-id";
import { acquireRunLock, releaseRunLock } from "../../../src/lib/cf/run-lock";
import {
  isTerminalTurnEvent,
  MAX_TURN_EVENTS,
  parseTurnEventStep,
  RUNNING_TURN_MAX_AGE_MS,
  type TurnEvent,
} from "../../../src/lib/cf/turn-events";
import {
  canAdvanceTurnStage,
  normalizeTurnStage,
  turnStageCount,
  type TurnStage,
} from "../../../src/lib/cf/turn-progress";

export type ConversationLockResult =
  | { ok: true; runId: string }
  | { ok: false; status: 400 | 409 };

export type TurnStageWriteResult =
  | { ok: true; runId: string; changed: boolean }
  | { ok: false; status: 400 | 409 };

export type TurnEventPublishResult =
  | { ok: true; seq: number }
  | { ok: false; status: 400 | 409 };

/** Only acquire creates this: turn channels and reads never hold a lock. */
const RUN_LOCK_SCHEMA = `CREATE TABLE IF NOT EXISTS run_lock (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  run_id TEXT NOT NULL,
  acquired_at INTEGER NOT NULL,
  cancelled INTEGER NOT NULL DEFAULT 0,
  stage TEXT,
  stage_n INTEGER
)`;

type RunLockRow = { run_id: string; acquired_at: number; cancelled: number; stage: string | null; stage_n: number | null };

/** A turn channel's published steps, in order. Only per-turn instances write here. */
const TURN_EVENTS_SCHEMA = `CREATE TABLE IF NOT EXISTS turn_events (
  seq INTEGER PRIMARY KEY,
  at INTEGER NOT NULL,
  body TEXT NOT NULL
)`;

/** How long a finished turn's steps stay readable for a reload, before the alarm clears them. */
export const TURN_EVENTS_RETENTION_MS = 10 * 60 * 1000;
/** A stream with nothing to say sends a ping this often, so the reader can tell a quiet turn from a dead link. */
export const TURN_STREAM_PING_MS = 15_000;
/** A stream closes after this long; the reader reopens it from its last seq. */
export const TURN_STREAM_LIFETIME_MS = 5 * 60 * 1000;

const SSE_ENCODER = new TextEncoder();

type TurnStream = {
  writer: WritableStreamDefaultWriter<Uint8Array>;
  closeTimer: ReturnType<typeof setTimeout>;
};

export class ConversationRunLock extends DurableObject {
  /** Open event streams of this turn channel (in memory: an open stream keeps the object awake). */
  private readonly streams = new Set<TurnStream>();
  private pingTimer: ReturnType<typeof setInterval> | null = null;

  constructor(ctx: DurableObjectState, env: Env) {
    super(ctx, env);
    this.ctx.blockConcurrencyWhile(async () => {
      const columns = this.ctx.storage.sql
        .exec<{ name: string }>("PRAGMA table_info(run_lock)")
        .toArray()
        .map((row) => row.name);
      // No table yet: acquire creates it whole. Older tables gain what they lack.
      if (columns.length === 0) {
        return;
      }
      if (!columns.includes("cancelled")) {
        this.ctx.storage.sql.exec(
          "ALTER TABLE run_lock ADD COLUMN cancelled INTEGER NOT NULL DEFAULT 0",
        );
      }
      if (!columns.includes("stage")) {
        this.ctx.storage.sql.exec(
          "ALTER TABLE run_lock ADD COLUMN stage TEXT",
        );
      }
      if (!columns.includes("stage_n")) {
        this.ctx.storage.sql.exec(
          "ALTER TABLE run_lock ADD COLUMN stage_n INTEGER",
        );
      }
    });
  }

  private hasTable(name: "run_lock" | "turn_events"): boolean {
    return (
      this.ctx.storage.sql
        .exec("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ?", name)
        .toArray().length > 0
    );
  }

  /** The held lock, or undefined when none is held or no run ever took one. */
  private lockRow(): RunLockRow | undefined {
    if (!this.hasTable("run_lock")) {
      return undefined;
    }
    return this.ctx.storage.sql
      .exec<RunLockRow>("SELECT run_id, acquired_at, cancelled, stage, stage_n FROM run_lock WHERE id = 1")
      .toArray()[0];
  }

  private currentRunId(): string | undefined {
    return this.lockRow()?.run_id;
  }

  /** A run that died never releases its lock: past the age limit of a running turn, the next run takes it over. */
  async acquire(runId: string): Promise<ConversationLockResult> {
    let requested: string;
    try {
      requested = parseBoundedId(runId, "run id");
    } catch (error) {
      if (error instanceof BoundedIdError) {
        return { ok: false, status: 400 };
      }
      throw error;
    }
    return this.ctx.storage.transactionSync(() => {
      const held = this.lockRow();
      const died = held !== undefined && Date.now() - held.acquired_at > RUNNING_TURN_MAX_AGE_MS;
      const result = acquireRunLock(died ? undefined : held?.run_id, requested);
      if (!result.ok) {
        return result;
      }
      this.ctx.storage.sql.exec(RUN_LOCK_SCHEMA);
      this.ctx.storage.sql.exec(
        `INSERT INTO run_lock (id, run_id, acquired_at, cancelled, stage, stage_n) VALUES (1, ?, ?, 0, NULL, NULL)
         ON CONFLICT(id) DO UPDATE SET run_id = excluded.run_id, acquired_at = excluded.acquired_at, cancelled = 0, stage = NULL, stage_n = NULL`,
        result.runId,
        Date.now(),
      );
      return result;
    });
  }

  async release(runId: string): Promise<ConversationLockResult> {
    let requested: string;
    try {
      requested = parseBoundedId(runId, "run id");
    } catch (error) {
      if (error instanceof BoundedIdError) {
        return { ok: false, status: 400 };
      }
      throw error;
    }
    return this.ctx.storage.transactionSync(() => {
      const result = releaseRunLock(this.currentRunId(), requested);
      if (!result.ok) {
        return { ok: false, status: 409 };
      }
      this.ctx.storage.sql.exec("DELETE FROM run_lock WHERE id = 1");
      return { ok: true, runId: requested };
    });
  }

  async status(): Promise<{ runId: string | null }> {
    return { runId: this.currentRunId() ?? null };
  }

  async cancelled(): Promise<boolean> {
    return this.lockRow()?.cancelled === 1;
  }

  async cancel(runId: string): Promise<ConversationLockResult> {
    let requested: string;
    try {
      requested = parseBoundedId(runId, "run id");
    } catch (error) {
      if (error instanceof BoundedIdError) {
        return { ok: false, status: 400 };
      }
      throw error;
    }
    const current = this.currentRunId();
    if (!current || current !== requested) {
      return { ok: false, status: 409 };
    }
    this.ctx.storage.sql.exec(
      "UPDATE run_lock SET cancelled = 1 WHERE id = 1 AND run_id = ?",
      requested,
    );
    return { ok: true, runId: requested };
  }

  /**
   * Record the owning run's progress stage. Only the run holding the lock may
   * write; the stage must be a known value (old names map to "writing") and
   * may only advance or repeat. "searching" and "reading" require an integer
   * count in 0..100000 and "writing" carries none, so the stored payload is a
   * stage enum plus an integer: no model text, tool arguments or evidence ever
   * reaches this method. Storage is written only when the stage changes.
   */
  async setStage(runId: string, stage: string, count?: number): Promise<TurnStageWriteResult> {
    let requested: string;
    try {
      requested = parseBoundedId(runId, "run id");
    } catch (error) {
      if (error instanceof BoundedIdError) {
        return { ok: false, status: 400 };
      }
      throw error;
    }
    const normalized = normalizeTurnStage(stage);
    if (!normalized) {
      return { ok: false, status: 400 };
    }
    const storedCount = turnStageCount(normalized, count);
    if (storedCount === undefined) {
      return { ok: false, status: 400 };
    }
    return this.ctx.storage.transactionSync(() => {
      const row = this.lockRow();
      if (!row || row.run_id !== requested) {
        return { ok: false as const, status: 409 as const };
      }
      const current = normalizeTurnStage(row.stage);
      if (!canAdvanceTurnStage(current, normalized)) {
        return { ok: false as const, status: 409 as const };
      }
      if (current === normalized) {
        return { ok: true as const, runId: requested, changed: false };
      }
      // Writing carries no count of its own: it keeps the passage count the
      // reading stage stored, so the poll can still report what was read.
      const carried =
        normalized === "writing" && current === "reading"
          ? (turnStageCount("reading", row.stage_n) ?? null)
          : storedCount;
      this.ctx.storage.sql.exec(
        "UPDATE run_lock SET stage = ?, stage_n = ? WHERE id = 1",
        normalized,
        carried,
      );
      return { ok: true as const, runId: requested, changed: true };
    });
  }

  async progress(): Promise<{ runId: string | null; stage: TurnStage | null; count: number | null }> {
    const row = this.lockRow();
    const stage = normalizeTurnStage(row?.stage);
    const count = stage ? turnStageCount(stage === "writing" ? "reading" : stage, row?.stage_n) : null;
    return {
      runId: row?.run_id ?? null,
      stage,
      count: count ?? null,
    };
  }

  /**
   * Publish one step of a live turn on this turn channel. The step must be a
   * closed TurnEventStep (400 otherwise); the channel assigns its seq and
   * time, stores it for a reload and sends it to every open stream. Nothing is
   * accepted after a terminal step or past MAX_TURN_EVENTS (409). The first
   * step sets a late cleanup alarm and a terminal step brings it forward.
   */
  async publish(step: unknown): Promise<TurnEventPublishResult> {
    const parsed = parseTurnEventStep(step);
    if (!parsed) {
      return { ok: false, status: 400 };
    }
    const event = this.ctx.storage.transactionSync((): TurnEvent | null => {
      this.ctx.storage.sql.exec(TURN_EVENTS_SCHEMA);
      const last = this.ctx.storage.sql
        .exec<{ seq: number; body: string }>("SELECT seq, body FROM turn_events ORDER BY seq DESC LIMIT 1")
        .toArray()[0];
      if (last && (last.seq >= MAX_TURN_EVENTS || isTerminalTurnEvent(JSON.parse(last.body) as TurnEvent))) {
        return null;
      }
      const stored: TurnEvent = { ...parsed, seq: (last?.seq ?? 0) + 1, at: Date.now() };
      this.ctx.storage.sql.exec(
        "INSERT INTO turn_events (seq, at, body) VALUES (?, ?, ?)",
        stored.seq,
        stored.at,
        JSON.stringify(stored),
      );
      return stored;
    });
    if (!event) {
      return { ok: false, status: 409 };
    }
    for (const stream of [...this.streams]) {
      this.writeEvent(stream, event);
    }
    if (isTerminalTurnEvent(event)) {
      await this.ctx.storage.setAlarm(Date.now() + TURN_EVENTS_RETENTION_MS);
    } else if (event.seq === 1) {
      // A turn that dies before its terminal step would keep its steps forever: the
      // first step sets a cleanup alarm past the longest a turn may run.
      const cleanupAt = Date.now() + RUNNING_TURN_MAX_AGE_MS + TURN_EVENTS_RETENTION_MS;
      const existing = await this.ctx.storage.getAlarm();
      if (existing === null || existing > cleanupAt) {
        await this.ctx.storage.setAlarm(cleanupAt);
      }
    }
    return { ok: true, seq: event.seq };
  }

  /** The channel's stored steps after `after`, in order. */
  async turnEvents(after = 0): Promise<TurnEvent[]> {
    return this.readTurnEvents(after);
  }

  private readTurnEvents(after: number): TurnEvent[] {
    // Only publish creates the table: a read of a channel that never published (or
    // that the alarm cleared) stores nothing, so it leaves nothing behind to clean.
    if (!this.hasTable("turn_events")) {
      return [];
    }
    return this.ctx.storage.sql
      .exec<{ body: string }>("SELECT body FROM turn_events WHERE seq > ? ORDER BY seq ASC", after)
      .toArray()
      .map((row) => JSON.parse(row.body) as TurnEvent);
  }

  /**
   * Clears a finished turn channel. Only turn channels set an alarm, and they
   * never hold a run lock; an instance that does hold one keeps it and loses
   * only its steps.
   */
  async alarm(): Promise<void> {
    if (this.lockRow()) {
      if (this.hasTable("turn_events")) {
        this.ctx.storage.sql.exec("DELETE FROM turn_events");
      }
      return;
    }
    // Drops every table; a later publish or acquire creates its own again.
    await this.ctx.storage.deleteAll();
  }

  /** The only HTTP surface: a turn channel's event stream. Lock, cancel and progress are RPC methods. */
  async fetch(request: Request): Promise<Response> {
    const url = new URL(request.url);
    if (url.pathname === "/events" && request.method === "GET") {
      return this.openEventStream(Number(url.searchParams.get("after") ?? "0"));
    }
    return new Response("not found", { status: 404 });
  }

  /**
   * A Server-Sent Events stream of this turn channel: the stored steps after
   * `after` first, then each new one as it is published, a ping every
   * TURN_STREAM_PING_MS, and the end of the stream after a terminal step or
   * TURN_STREAM_LIFETIME_MS.
   */
  private openEventStream(after: number): Response {
    const from = Number.isInteger(after) && after >= 0 && after <= MAX_TURN_EVENTS ? after : 0;
    const { readable, writable } = new TransformStream<Uint8Array, Uint8Array>();
    const stream: TurnStream = {
      writer: writable.getWriter(),
      closeTimer: setTimeout(() => this.closeStream(stream), TURN_STREAM_LIFETIME_MS),
    };
    // Read, register and write in one synchronous step: no publish can land
    // between the stored steps and the live ones, so the order holds.
    const stored = this.readTurnEvents(from);
    this.streams.add(stream);
    this.ensurePing();
    for (const event of stored) {
      this.writeEvent(stream, event);
    }
    return new Response(readable, {
      headers: {
        "content-type": "text/event-stream; charset=utf-8",
        "cache-control": "no-store",
      },
    });
  }

  /** Queues one step on a stream (writes keep their call order) and ends the stream after a terminal one. */
  private writeEvent(stream: TurnStream, event: TurnEvent): void {
    if (!this.streams.has(stream)) return;
    this.write(stream, `id: ${event.seq}\nevent: turn\ndata: ${JSON.stringify(event)}\n\n`);
    if (isTerminalTurnEvent(event)) {
      this.closeStream(stream);
    }
  }

  private write(stream: TurnStream, text: string): void {
    stream.writer.write(SSE_ENCODER.encode(text)).catch(() => {
      // The reader went away: forget the stream.
      this.closeStream(stream);
    });
  }

  private closeStream(stream: TurnStream): void {
    if (!this.streams.delete(stream)) return;
    clearTimeout(stream.closeTimer);
    void stream.writer.close().catch(() => undefined);
    if (this.streams.size === 0 && this.pingTimer !== null) {
      clearInterval(this.pingTimer);
      this.pingTimer = null;
    }
  }

  private ensurePing(): void {
    if (this.pingTimer !== null) return;
    this.pingTimer = setInterval(() => {
      for (const stream of [...this.streams]) {
        this.write(stream, "event: ping\ndata: \n\n");
      }
    }, TURN_STREAM_PING_MS);
  }
}
