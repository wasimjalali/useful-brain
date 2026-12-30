"use client";

import dynamic from "next/dynamic";
import { Suspense, useState, type ComponentProps, type ComponentType } from "react";

import type { NoEvidence as LoadedNoEvidence } from "./no-evidence";

type Props = ComponentProps<typeof LoadedNoEvidence>;

// Few answers are refusals, so the card isn't in a chat's first load. The server still draws it for a saved chat.
let ready: ComponentType<Props> | null = null;
const Lazy = dynamic<Props>(() => import("./no-evidence").then((mod) => mod.NoEvidence));

/** Brings the card's code early, once the chat is idle (late-parts.tsx). */
export async function fetchNoEvidence(): Promise<void> {
  ready = (await import("./no-evidence")).NoEvidence;
}

/** The refusal card. It waits, and renders directly once its code is here, as the approval card does (late-approval-card.tsx). */
export function NoEvidence(props: Props) {
  const [Card] = useState<ComponentType<Props>>(() => ready ?? Lazy);
  return (
    <Suspense fallback={null}>
      <Card {...props} />
    </Suspense>
  );
}
