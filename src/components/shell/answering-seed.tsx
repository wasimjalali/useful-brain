"use client";

import { useSearchParams } from "next/navigation";
import { useEffect, useRef } from "react";

import type { RecentChat } from "@/lib/contracts/shell";

import { seedAnswering } from "../chat/answering-store";

/**
 * Puts the rail's dot on chats that were still answering when the shell loaded. Each list counts once, when it
 * arrives: by the time View as ends, the one it came with is old, and a fresh one is on its way.
 */
export function AnsweringSeed({ conversations }: { conversations: RecentChat[] }) {
  const viewingAs = useSearchParams()?.has("viewAs") ?? false;
  const seen = useRef<RecentChat[] | null>(null);
  useEffect(() => {
    if (seen.current === conversations) return;
    seen.current = conversations;
    if (!viewingAs) seedAnswering(conversations);
  }, [conversations, viewingAs]);
  return null;
}
