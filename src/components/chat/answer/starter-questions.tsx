"use client";

import { useEffect, useRef, useState, useSyncExternalStore } from "react";

import { Suggestion, Suggestions } from "@/components/ai-elements/suggestion";
import { ShuffleIcon } from "@/components/icons";
import { Button } from "@/components/ui/button";
import type { SuggestionView } from "@/lib/contracts/chat-view";

import { prefersReducedMotion } from "../reveal";
import { deal, FRESH_DECK, STARTERS_SHOWN, type StarterDeck } from "./starter-deck";
import "./starter-questions.css";

/** How long the questions rest before one of them turns over by itself. */
export const TURN_MS = 8000;

/** One row: its question and the one it replaced. */
type Row = { now: SuggestionView; was: SuggestionView | null };
type Dealt = { rows: Row[]; seen: StarterDeck["seen"] };

const showing = (rows: Row[]) => rows.map((row) => row.now);

// What this tab has shown so far, so each new chat opens on questions the last ones didn't have.
let shownInTab: StarterDeck = FRESH_DECK;

/** Four others, each taking a row. */
function dealAll(pool: SuggestionView[], { rows, seen }: Dealt): Dealt {
  const next = deal(pool, { seen, showing: showing(rows) });
  return { rows: next.dealt.map((now, i) => ({ now, was: rows[i]?.now ?? null })), seen: next.seen };
}

/** One other question in row `turning`; the rest stay. */
function dealOne(pool: SuggestionView[], { rows, seen }: Dealt, turning: number): Dealt {
  const keep = showing(rows.filter((_, i) => i !== turning));
  const next = deal(pool, { seen, showing: showing(rows) }, keep);
  return {
    rows: rows.map((row, i) => (i === turning ? { now: next.dealt[0], was: row.now } : row)),
    seen: next.seen,
  };
}

type StarterQuestionsProps = {
  /** Every question the asker can be offered. */
  pool: SuggestionView[];
  /** Nothing is typed. */
  idle: boolean;
  onPick: (question: string) => void;
};

const never = () => () => {};

/**
 * Four starter questions out of the pool, a fresh four in each new chat.
 * Picking one fills the composer. Shuffle swaps in four others. While nothing
 * is happening one row at a time turns over by itself, never under the pointer
 * or keyboard focus, never the same question twice, and not at all once
 * Shuffle was used or with reduced motion.
 */
export function StarterQuestions(props: StarterQuestionsProps) {
  // The server can't know what this tab has shown, so it only holds the space, and the questions join on hydration.
  const hydrated = useSyncExternalStore(never, () => true, () => false);
  if (props.pool.length === 0) return null;
  return hydrated ? <Starters {...props} /> : <div className="h-44" />;
}

function Starters({ pool, idle, onPick }: StarterQuestionsProps) {
  const [dealt, setDealt] = useState<Dealt>(() => {
    const first = deal(pool, shownInTab);
    return { rows: first.dealt.map((now) => ({ now, was: null })), seen: first.seen };
  });
  const [hovered, setHovered] = useState(false);
  const [focused, setFocused] = useState(false);
  const [shuffled, setShuffled] = useState(false);
  const turns = useRef(0);
  const { rows } = dealt;
  const canShuffle = pool.length > STARTERS_SHOWN;
  const turning = canShuffle && idle && !hovered && !focused && !shuffled;

  useEffect(() => {
    shownInTab = { seen: dealt.seen, showing: showing(dealt.rows) };
  }, [dealt]);

  useEffect(() => {
    if (!turning) return;
    const timer = setInterval(() => {
      if (document.hidden || prefersReducedMotion() || turns.current >= pool.length - STARTERS_SHOWN) return;
      setDealt(dealOne(pool, dealt, turns.current % STARTERS_SHOWN));
      turns.current += 1;
    }, TURN_MS);
    return () => clearInterval(timer);
  }, [pool, dealt, turning]);

  return (
    <div
      onBlur={() => setFocused(false)}
      onFocus={() => setFocused(true)}
      onPointerEnter={() => setHovered(true)}
      onPointerLeave={() => setHovered(false)}
    >
      <Suggestions className="ub-starters">
        {rows.map((row, i) => (
          <Suggestion
            className="ub-ring group flex h-11 max-md:h-14 w-full justify-start gap-4 rounded-lg px-5 text-left font-normal whitespace-normal duration-[120ms] hover:bg-fill active:bg-fill-hover"
            key={i}
            onClick={onPick}
            suggestion={row.now.question}
            variant="ghost"
          >
            <span className="ub-starter-swap flex-1 text-base leading-5 text-foreground-3 group-hover:text-foreground">
              <Swap now={row.now.question} was={row.was?.question} />
            </span>
            <span className="ub-starter-swap shrink-0 text-xs leading-4 text-muted-foreground group-active:text-foreground">
              <Swap now={row.now.department} was={row.was?.department} />
            </span>
          </Suggestion>
        ))}
      </Suggestions>
      {canShuffle ? (
        <Button
          className="ub-press-glyph ub-ring mt-1 h-8 gap-2 rounded-lg px-5 text-xs font-normal text-muted-foreground hover:bg-fill hover:text-foreground active:bg-fill-hover"
          onClick={() => {
            setShuffled(true);
            setDealt(dealAll(pool, dealt));
          }}
          type="button"
          variant="ghost"
        >
          <ShuffleIcon className="size-3.5" />
          Shuffle
        </Button>
      ) : null}
      <p aria-live="polite" className="sr-only">
        {shuffled ? `New questions: ${rows.map((row) => row.now.question).join(" ")}` : ""}
      </p>
    </div>
  );
}

/** Text that lifts the old words away and lets the new ones rise. The same words stay still. */
function Swap({ now, was }: { now: string; was?: string }) {
  return (
    <>
      <span className="ub-starter-in" key={now}>
        {now}
      </span>
      {was !== undefined && was !== now ? (
        <span aria-hidden="true" className="ub-starter-out" key={`was ${was}`}>
          {was}
        </span>
      ) : null}
    </>
  );
}
