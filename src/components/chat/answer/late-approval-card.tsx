"use client";

import dynamic from "next/dynamic";
import { Suspense, useState, type ComponentProps, type ComponentType } from "react";

import type { ApprovalCard as LoadedApprovalCard } from "./approval-card";

type Props = ComponentProps<typeof LoadedApprovalCard>;

// Few answers propose a ticket, so the card isn't in a chat's first load. The server still draws it for a saved chat.
let ready: ComponentType<Props> | null = null;
const Lazy = dynamic<Props>(() => import("./approval-card").then((mod) => mod.ApprovalCard));

/** Brings the card's code early, once the chat is idle (late-parts.tsx). */
export async function fetchApprovalCard(): Promise<void> {
  ready = (await import("./approval-card")).ApprovalCard;
}

/**
 * The approval card. Once its code is here it renders directly: React.lazy would suspend on its first render even then.
 * The boundary keeps a card that does have to wait from hiding the chat around it.
 */
export function ApprovalCard(props: Props) {
  const [Card] = useState<ComponentType<Props>>(() => ready ?? Lazy);
  return (
    <Suspense fallback={null}>
      <Card {...props} />
    </Suspense>
  );
}
