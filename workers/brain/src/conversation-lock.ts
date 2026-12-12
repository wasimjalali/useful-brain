import { DurableObject } from "cloudflare:workers";

import { BoundedIdError, parseBoundedId } from "../../../src/lib/cf/bounded-id";
import {
  serializeConversationEvent,
  type ConversationEvent,
} from "../../../src/lib/cf/conversation-events";
import { acquireRunLock, releaseRunLock } from "../../../src/lib/cf/run-lock";
import {
  isTerminalTurnEvent,
  MAX_TURN_EVENTS,
  parseTurnEventStep,
  type TurnEvent,
} from "../../../src/lib/cf/turn-events";
import {
  canAdvanceTurnStage,
  normalizeTurnStage,
  turnStageCount,
  type TurnStage,
} from "../../../src/lib/cf/turn-progress";
import { RUNNING_TURN_MAX_AGE_MS } from "../../../src/lib/store/conversation-queries";

export type ConversationLockResult =
  | { ok: true; runId: string }
  | { ok: false; status: 400 | 409 };

export type TurnStageWriteResult =
  | { ok: true; runId: string; changed: boolean }
  | { ok: false; status: 400 | 409 };

export type TurnEventPublishResult =
  | { ok: true; seq: number }
  | { ok: false; status: 400 | 409 };

const SCHEMA = `CREATE TABLE IF NOT EXISTS run_lock (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  run_id TEXT NOT NULL,
  acquired_at INTEGER NOT NULL
)`;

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
      this.ctx.storage.sql.exec(SCHEMA);
      const columns = this.ctx.storage.sql
        .exec<{ name: string }>("PRAGMA table_info(run_lock)")
        .toArray()
        .map((row) => row.name);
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
    this.ctx.setWebSocketAutoResponse(new WebSocketRequestResponsePair("ping", "pong"));
  }

  private currentRunId(): string | undefined {
    const row = this.ctx.storage.sql
      .exec<{ run_id: string }>("SELECT run_id FROM run_lock WHERE id = 1")
      .toArray()[0];
    return row?.run_id;
  }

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
      const result = acquireRunLock(this.currentRunId(), requested);
      if (!result.ok) {
        return result;
      }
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
    const row = this.ctx.storage.sql
      .exec<{ cancelled: number }>("SELECT cancelled FROM run_lock WHERE id = 1")
      .toArray()[0];
    return row?.cancelled === 1;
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
    this.fanOut({ type: "cancelled", runId: requested });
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
      const row = this.ctx.storage.sql
        .exec<{ run_id: string; stage: string | null; stage_n: number | null }>(
          "SELECT run_id, stage, stage_n FROM run_lock WHERE id = 1",
        )
        .toArray()[0];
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
          ? (turnStageCount("reading", (this.ctx.storage.sql
              .exec<{ stage_n: number | null }>("SELECT stage_n FROM run_lock WHERE id = 1")
              .toArray()[0])?.stage_n) ?? null)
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
    const row = this.ctx.storage.sql
      .exec<{ run_id: string; stage: string | null; stage_n: number | null }>(
        "SELECT run_id, stage, stage_n FROM run_lock WHERE id = 1",
      )
      .toArray()[0];
    const stage = normalizeTurnStage(row?.stage);
    const count = stage ? turnStageCount(stage === "writing" ? "reading" : stage, row?.stage_n) : null;
    return {
      runId: row?.run_id ?? null,
      stage,
      count: count ?? null,
    };
  }

  async broadcast(event: ConversationEvent): Promise<void> {
    this.fanOut(event);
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
    const exists =
      this.ctx.storage.sql
        .exec("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'turn_events'")
        .toArray().length > 0;
    if (!exists) {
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
    const tables = new Set(
      this.ctx.storage.sql
        .exec<{ name: string }>("SELECT name FROM sqlite_master WHERE type = 'table'")
        .toArray()
        .map((row) => row.name),
    );
    const held =
      tables.has("run_lock") &&
      this.ctx.storage.sql.exec("SELECT run_id FROM run_lock WHERE id = 1").toArray().length > 0;
    if (held) {
      if (tables.has("turn_events")) {
        this.ctx.storage.sql.exec("DELETE FROM turn_events");
      }
      return;
    }
    // Drops every table; a later publish creates turn_events again.
    await this.ctx.storage.deleteAll();
  }

  async fetch(request: Request): Promise<Response> {
    if (request.headers.get("Upgrade") === "websocket") {
      const pair = new WebSocketPair();
      const [client, server] = Object.values(pair);
      this.ctx.acceptWebSocket(server);
      return new Response(null, { status: 101, webSocket: client });
    }

    const url = new URL(request.url);
    if (url.pathname === "/events" && request.method === "GET") {
      return this.openEventStream(Number(url.searchParams.get("after") ?? "0"));
    }
    const runId = (await request.text()).trim();
    try {
      if (url.pathname === "/lock" && request.method === "POST") {
        return jsonLock(await this.acquire(runId));
      }
      if (url.pathname === "/unlock" && request.method === "POST") {
        return jsonLock(await this.release(runId));
      }
      if (url.pathname === "/cancel" && request.method === "POST") {
        return jsonLock(await this.cancel(runId));
      }
      if (url.pathname === "/status" && request.method === "GET") {
        return Response.json(await this.status());
      }
      return new Response("not found", { status: 404 });
    } catch (error) {
      if (error instanceof BoundedIdError) {
        return Response.json({ ok: false, status: 400 }, { status: 400 });
      }
      throw error;
    }
  }

  async webSocketMessage(ws: WebSocket, message: string | ArrayBuffer): Promise<void> {
    const text = typeof message === "string" ? message : "";
    let parsed: unknown;
    try {
      parsed = JSON.parse(text) as unknown;
    } catch {
      ws.send(serializeConversationEvent({ type: "error", code: "INVALID_EVENT" }));
      return;
    }
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
      ws.send(serializeConversationEvent({ type: "error", code: "INVALID_EVENT" }));
      return;
    }
    const record = parsed as { type?: unknown; runId?: unknown };
    if (record.type === "cancel" && typeof record.runId === "string") {
      const result = await this.cancel(record.runId);
      if (!result.ok) {
        ws.send(serializeConversationEvent({ type: "error", code: "CANCEL_FAILED" }));
      }
      return;
    }
    ws.send(serializeConversationEvent({ type: "error", code: "INVALID_EVENT" }));
  }

  async webSocketClose(_ws: WebSocket, _code: number, _reason: string): Promise<void> {
    // Close handshake is completed by the runtime (web_socket_auto_reply_to_close).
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

  private fanOut(event: ConversationEvent): void {
    const payload = serializeConversationEvent(event);
    for (const socket of this.ctx.getWebSockets()) {
      if (socket.readyState === WebSocket.OPEN) {
        socket.send(payload);
      }
    }
  }
}

function jsonLock(result: ConversationLockResult): Response {
  return Response.json(result, { status: result.ok ? 200 : result.status });
}
