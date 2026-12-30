import { evictDurableObject, runInDurableObject } from "cloudflare:test";
import { env } from "cloudflare:workers";
import { describe, expect, it } from "vitest";

import { RUNNING_TURN_MAX_AGE_MS } from "../../../src/lib/cf/turn-events";

describe("Conversation Durable Object lock", () => {
  it("allows only one run to hold the lock under concurrent acquire", async () => {
    const stub = env.CONVERSATION.getByName("conv-concurrent");
    const [first, second] = await Promise.all([stub.acquire("run-a"), stub.acquire("run-b")]);
    const outcomes = [first, second];
    expect(outcomes.filter((result) => result.ok)).toHaveLength(1);
    expect(outcomes.filter((result) => !result.ok && result.status === 409)).toHaveLength(1);
  });

  it("releases only the owning run and survives eviction", async () => {
    const stub = env.CONVERSATION.getByName("conv-restart");
    expect(await stub.acquire("run-owner")).toEqual({ ok: true, runId: "run-owner" });
    await evictDurableObject(stub);
    expect(await stub.status()).toEqual({ runId: "run-owner" });
    expect(await stub.release("run-other")).toEqual({ ok: false, status: 409 });
    expect(await stub.release("run-owner")).toEqual({ ok: true, runId: "run-owner" });
    expect(await stub.status()).toEqual({ runId: null });
  });

  it("cancels only the owning run and keeps the lock held", async () => {
    const stub = env.CONVERSATION.getByName("conv-cancel");
    expect(await stub.acquire("run-cancel")).toEqual({ ok: true, runId: "run-cancel" });
    expect(await stub.cancel("run-other")).toEqual({ ok: false, status: 409 });
    expect(await stub.cancelled()).toBe(false);
    expect(await stub.cancel("run-cancel")).toEqual({ ok: true, runId: "run-cancel" });
    expect(await stub.cancelled()).toBe(true);
    expect(await stub.status()).toEqual({ runId: "run-cancel" });
  });

  it("goes to the next run once its holder is too old to be running, and not before", async () => {
    const stub = env.CONVERSATION.getByName("conv-died");
    await stub.acquire("run-died");
    const age = (ms: number) =>
      runInDurableObject(stub, (_instance, state) => {
        state.storage.sql.exec("UPDATE run_lock SET acquired_at = acquired_at - ?", ms);
      });
    await age(RUNNING_TURN_MAX_AGE_MS - 60_000);
    expect(await stub.acquire("run-next")).toEqual({ ok: false, status: 409 });
    await age(61_000);
    expect(await stub.acquire("run-next")).toEqual({ ok: true, runId: "run-next" });
    expect(await stub.release("run-died")).toEqual({ ok: false, status: 409 });
    expect(await stub.status()).toEqual({ runId: "run-next" });
  });

  it("rejects an unbounded run id", async () => {
    const stub = env.CONVERSATION.getByName("conv-invalid");
    expect(await stub.acquire("../run")).toEqual({ ok: false, status: 400 });
  });
});
