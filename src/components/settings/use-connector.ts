"use client";

import { useRouter } from "next/navigation";
import { useCallback, useEffect, useRef, useState } from "react";

import { problemText } from "@/components/auth/sign-in-again";
import { markPagesChanged } from "@/components/shell/page-freshness";
import { rejectedAction, type ActionResult } from "@/lib/rag/app-errors";

export const CONNECTOR_POLL_MS = 5000;

export type ConnectorProblem = { message: string; retry: boolean };

/** One connector's live state, shared by its row in the Connectors list and its panel. */
export type LiveConnector<T, M> = {
  /** Null until the first read answers. */
  data: T | null;
  /** When `data` was read, so ages count from the same moment. */
  at: number;
  problem: ConnectorProblem | null;
  /** A change is on its way to Brain. */
  busy: boolean;
  /** Reads again. What's on screen stays until the answer. */
  refresh: () => void;
  clear: () => void;
  /** Runs one change and shows its answer. Null when it was refused, with `problem` saying why. */
  write: (work: () => Promise<ActionResult<M>>) => Promise<M | null>;
  /** A write under one key per `id`, kept until it's accepted: a retry after a lost answer replays the same request. */
  sync: (id: string, work: (idempotencyKey: string) => Promise<ActionResult<M>>) => Promise<M | null>;
};

/**
 * Reads a connector, then again every few seconds while something is on its way, each read after the last has
 * answered. A read that started before a change, or before a newer read, never undoes it on screen.
 */
export function useConnector<T, M>({
  enabled,
  load,
  moving,
  merge,
}: {
  enabled: boolean;
  /** These three must be stable: module functions, not closures. */
  load: () => Promise<ActionResult<T>>;
  moving: (data: T) => boolean;
  merge: (data: T, change: M) => T;
}): LiveConnector<T, M> {
  const router = useRouter();
  const [state, setState] = useState<{ data: T; at: number } | null>(null);
  const [problem, setProblem] = useState<ConnectorProblem | null>(null);
  const [busy, setBusy] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const writing = useRef(false);
  const writes = useRef(0);
  const reads = useRef(0);
  const keys = useRef(new Map<string, string>());

  const read = useCallback(async (): Promise<ActionResult<T> | null> => {
    if (writing.current) return null;
    const before = writes.current;
    reads.current += 1;
    const mine = reads.current;
    const result = await load().catch((rejected: unknown) => rejectedAction("connector_load", rejected));
    return before === writes.current && mine === reads.current ? result : null;
  }, [load]);

  useEffect(() => {
    if (!enabled) return;
    let live = true;
    void read().then((result) => {
      if (!live || !result) return;
      if (result.ok) {
        setState({ data: result.data, at: Date.now() });
        setProblem(null);
      } else {
        setProblem({ message: problemText(result.error), retry: result.error.retryable });
      }
    });
    return () => {
      live = false;
    };
  }, [enabled, attempt, read]);

  const polling = enabled && state !== null && moving(state.data);
  useEffect(() => {
    if (!polling) return;
    let live = true;
    let timer: ReturnType<typeof setTimeout>;
    const tick = async () => {
      const result = await read();
      if (!live) return;
      if (result?.ok) {
        setState({ data: result.data, at: Date.now() });
        // Sources and Overview show the draft too, also when they're the page behind this one.
        markPagesChanged();
        if (!moving(result.data)) router.refresh();
      } else if (result && !result.error.retryable) {
        setProblem({ message: problemText(result.error), retry: false });
        return;
      }
      timer = setTimeout(() => void tick(), CONNECTOR_POLL_MS);
    };
    timer = setTimeout(() => void tick(), CONNECTOR_POLL_MS);
    return () => {
      live = false;
      clearTimeout(timer);
    };
  }, [polling, read, moving, router]);

  async function write(work: () => Promise<ActionResult<M>>): Promise<M | null> {
    if (writing.current) return null;
    writing.current = true;
    writes.current += 1;
    setBusy(true);
    setProblem(null);
    const result = await work().catch((rejected: unknown) => rejectedAction("connector_change", rejected));
    writing.current = false;
    setBusy(false);
    if (!result.ok) {
      setProblem({ message: problemText(result.error), retry: false });
      return null;
    }
    setState((current) => (current ? { data: merge(current.data, result.data), at: Date.now() } : current));
    markPagesChanged();
    router.refresh();
    return result.data;
  }

  async function sync(id: string, work: (idempotencyKey: string) => Promise<ActionResult<M>>): Promise<M | null> {
    const key = keys.current.get(id) ?? crypto.randomUUID();
    keys.current.set(id, key);
    const done = await write(() => work(key));
    if (done) keys.current.delete(id);
    return done;
  }

  return {
    data: state?.data ?? null,
    at: state?.at ?? 0,
    problem,
    busy,
    refresh: () => setAttempt((value) => value + 1),
    clear: () => setProblem(null),
    write,
    sync,
  };
}
