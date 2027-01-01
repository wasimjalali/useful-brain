import { parseMutatingIdempotencyKey } from "../cf/bounded-id";
import { sha256Hex } from "../ingest/digests";
import { argumentFingerprint } from "./policy";

type IdempotencyRecord =
  | { status: "in_progress" }
  | { status: "completed"; result: unknown };

export type IdempotencyStore = {
  claim(idempotencyKey: string, now: number): Promise<boolean>;
  load(idempotencyKey: string): Promise<IdempotencyRecord | null>;
  complete(idempotencyKey: string, result: unknown, now: number): Promise<void>;
};

export class MemoryIdempotencyStore implements IdempotencyStore {
  private readonly records = new Map<string, IdempotencyRecord>();

  async claim(idempotencyKey: string): Promise<boolean> {
    if (this.records.has(idempotencyKey)) {
      return false;
    }
    this.records.set(idempotencyKey, { status: "in_progress" });
    return true;
  }

  async load(idempotencyKey: string): Promise<IdempotencyRecord | null> {
    return this.records.get(idempotencyKey) ?? null;
  }

  async complete(idempotencyKey: string, result: unknown): Promise<void> {
    this.records.set(idempotencyKey, { status: "completed", result });
  }
}

export class IdempotentExecutor {
  constructor(private readonly store: IdempotencyStore) {}

  async run<T>(idempotencyKey: string, effect: () => Promise<T> | T): Promise<T> {
    const existing = await this.store.load(idempotencyKey);
    if (existing?.status === "completed") {
      return existing.result as T;
    }
    if (!(await this.store.claim(idempotencyKey, Date.now()))) {
      const claimed = await this.store.load(idempotencyKey);
      if (claimed?.status === "completed") {
        return claimed.result as T;
      }
      throw new Error("idempotent effect is already in progress or needs reconciliation");
    }
    const result = await effect();
    await this.store.complete(idempotencyKey, result, Date.now());
    return result;
  }

  async has(idempotencyKey: string): Promise<boolean> {
    return (await this.store.load(idempotencyKey))?.status === "completed";
  }
}

export async function mutatingIdempotencyKey(
  toolSlug: string,
  args: unknown,
  attemptScope: string,
): Promise<string> {
  const slug = toolSlug
    .replace(/[^A-Za-z0-9.-]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 48);
  const digest = await sha256Hex(argumentFingerprint([attemptScope, args]));
  return parseMutatingIdempotencyKey(`${slug || "tool"}-${digest.slice(0, 48)}`);
}
