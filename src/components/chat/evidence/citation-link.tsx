"use client";

import { createContext, useCallback, useContext, useMemo, useState, type ReactNode } from "react";

/** A citation is identified by its turn and its number: every turn has a [1]. */
export type CitationKey = { turnId: string | null; n: number };

/**
 * What a citation's quote card shows: the passage it points at, the cited version's effective date, whether the
 * document's review is overdue, and the paragraphs citing it, to mark what they used.
 */
export type CitationPreview = {
  document: string;
  section: string;
  text: string;
  effective: string | null;
  reviewOverdue: boolean;
  citing: string[];
  /** The person can't read it any more: `document` says so, and the rest is empty. */
  hidden?: true;
};

type CitationLinkStore = {
  hovered: CitationKey | null;
  current: CitationKey | null;
  setHovered: (key: CitationKey | null) => void;
  open: (key: CitationKey) => void;
  preview: (key: CitationKey) => CitationPreview | null;
};

const INERT: CitationLinkStore = {
  hovered: null,
  current: null,
  setHovered: () => {},
  open: () => {},
  preview: () => null,
};

const CitationLinkContext = createContext<CitationLinkStore>(INERT);
const CitationScopeContext = createContext<string | null>(null);

function same(a: CitationKey | null, b: CitationKey): boolean {
  return a !== null && a.turnId === b.turnId && a.n === b.n;
}

/**
 * Links every place a citation shows (the number in the answer, its source pill, its evidence card and its span in
 * the reader) so they darken together: the hovered citation, and `current`, the one the reader is on. A click on
 * any of them calls `onOpen`, which opens the reader at that passage. `preview` gives a citation's quote card.
 */
export function CitationLinkProvider({
  children,
  current = null,
  onOpen,
  preview,
}: {
  children: ReactNode;
  current?: CitationKey | null;
  onOpen?: (key: CitationKey) => void;
  preview?: (key: CitationKey) => CitationPreview | null;
}) {
  const [hovered, setHovered] = useState<CitationKey | null>(null);
  const open = useCallback((key: CitationKey) => onOpen?.(key), [onOpen]);
  const store = useMemo<CitationLinkStore>(
    () => ({ hovered, current, setHovered, open, preview: preview ?? (() => null) }),
    [hovered, current, open, preview],
  );
  return <CitationLinkContext.Provider value={store}>{children}</CitationLinkContext.Provider>;
}

/** Names the turn the citations inside belong to. */
export function CitationScope({ turnId, children }: { turnId: string | null; children: ReactNode }) {
  return <CitationScopeContext.Provider value={turnId}>{children}</CitationScopeContext.Provider>;
}

/** Props for one citation number: whether it's active (hovered or the reader's), hover and open handlers. */
export function useCitationBinding(n: number) {
  const store = useContext(CitationLinkContext);
  const turnId = useContext(CitationScopeContext);
  const key: CitationKey = { turnId, n };
  return {
    active: same(store.hovered, key) || same(store.current, key),
    onHover: (hovered: boolean) => {
      if (hovered) {
        store.setHovered(key);
      } else if (same(store.hovered, key)) {
        store.setHovered(null);
      }
    },
    onClick: () => store.open(key),
    preview: () => store.preview(key),
  };
}

/** Whether any of these citations of the current turn is active (hovered or the reader's). */
export function useAnyCitationActive(ns: number[]): boolean {
  const store = useContext(CitationLinkContext);
  const turnId = useContext(CitationScopeContext);
  return ns.some((n) => same(store.hovered, { turnId, n }) || same(store.current, { turnId, n }));
}
