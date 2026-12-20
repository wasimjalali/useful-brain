# 0013: Live turn progress streams over SSE from the conversation Durable Object, not WebSocket fan-out

Date: 2026-12-20. Status: accepted. The SSE channel is built; the WebSocket code goes when #251 merges. Lane 4: changes a master plan contract.

## Context

The master plan gave the conversation Durable Object three jobs: one active run per conversation, WebSocket event fan-out and a cancellation signal. The app stopped using the WebSocket path when live turn progress moved to a per-turn event channel: a per-turn instance of the same Durable Object class (keyed by principal and request, `turn:<principalId>:<requestId>`) stores each step in its SQLite and serves them as Server-Sent Events at `/events`, which Brain relays at `/turns/<requestId>/events` and the web Worker at `/api/turns/<id>/events`. Lock, cancel and progress became Durable Object RPC methods. The front end and back end sync audit (2026-12-20) found the WebSocket upgrade (`/stream`), `/lock`, `/unlock` and the fan-out code with no caller, and #251 removes them.

## Decision

- **The conversation Durable Object keeps run locking, cancellation and the turn event channel.** Once #251 lands, its only HTTP surface is `GET /events`, served by the per-turn instance (SSE: stored steps after `after`, then live ones, a ping and a bounded lifetime). Everything else is RPC: `acquire`, `release`, `status`, `cancel`, `cancelled`, `setStage`, `progress`, `publish` and `turnEvents`.
- **No WebSocket fan-out.** A reconnecting client resumes with `after=<last seq>` from the stored steps, so nothing depends on a socket staying open or on in-memory state surviving hibernation.
- The master plan's service table and stack line now say this.

## What follows

A future need for many listeners on one turn (say, a shared screen) reads the same SSE channel; it doesn't bring WebSockets back without a new record.
