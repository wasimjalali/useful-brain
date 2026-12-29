"use client";

import { useSyncExternalStore, type ComponentProps } from "react";

import type { QuoteCard as LoadedQuoteCard } from "./quote-card";

// A citation's quote card, with its popover and sentence matcher, shows only on hover or keyboard focus, so it stays
// out of a saved chat's first load. late-parts.tsx fetches it once the page is idle, and resting on a number fetches it
// too; a card asked for before it's here shows as soon as it arrives.

let code: { QuoteCard: typeof LoadedQuoteCard } | null = null;
const listeners = new Set<() => void>();

/** Fetches the code, once. Rejects when that fails; the next call tries again. */
export async function loadQuoteCard(): Promise<void> {
  if (code) return;
  code = { QuoteCard: (await import("./quote-card")).QuoteCard };
  for (const listener of listeners) listener();
}

/** For a number being hovered or focused. If it fails, the next hover tries again and a click still opens the reader. */
export function prefetchQuoteCard(): void {
  loadQuoteCard().catch((error: unknown) => console.warn("Useful Brain: fetching the quote card failed.", error));
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => void listeners.delete(listener);
}

/** The quote card: nothing until its code is here. */
export function QuoteCard(props: ComponentProps<typeof LoadedQuoteCard>) {
  const here = useSyncExternalStore(subscribe, () => code, () => null);
  return here && <here.QuoteCard {...props} />;
}
