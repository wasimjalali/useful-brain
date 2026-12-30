"use client";

import { useEffect, useState } from "react";

import { signInPathTo } from "@/lib/auth/return-path";
import type { ConversationView } from "@/lib/contracts/chat";
import { fullLoad } from "@/lib/full-load";
import type { ActionResult } from "@/lib/rag/app-errors";

import { clearAnswering, storedAnswering } from "./answering-store";
import { forgetChats, paintOf, recallChat, type ChatPaint } from "./chat-memory";
import { isActionResult } from "./post-turn";

async function readChat(id: string, signal: AbortSignal): Promise<ActionResult<ConversationView>> {
  const response = await fetch(`/api/conversations/${encodeURIComponent(id)}`, { cache: "no-store", signal });
  const body: unknown = await response.json();
  if (!isActionResult<ConversationView>(body)) throw new Error("The chat reply isn't a result.");
  return body;
}

export type SavedChat = {
  /** What to paint first: what this tab last showed, else what the page came with. */
  painted: ChatPaint | null;
  error: string | null;
  /** What Brain has stored now, once it was read again. The view settles on it. */
  stored: ConversationView | null;
};

/**
 * A saved chat, painted at once and then settled on what Brain has stored. The page's own copy can come from Next's
 * cache or a prefetch, so after an in-app switch the chat is always read again behind the paint. `reread` is false on a
 * full page load, whose copy is new. When Brain refuses the read (403 or 404), the refusal replaces the chat.
 */
export function useSavedChat({
  id,
  page,
  reread,
  onRereadFailed,
}: {
  id: string | null;
  page: { conversation: ChatPaint | null; error: string | null };
  reread: boolean;
  onRereadFailed: () => void;
}): SavedChat {
  const [chat, setChat] = useState<SavedChat>(() => {
    const remembered = id && reread ? recallChat(id) : null;
    return { painted: remembered ?? page.conversation, error: remembered ? null : page.error, stored: null };
  });

  const paintedFirst = chat.painted !== null;
  useEffect(() => {
    if (!id || !reread) return;
    const failed = () => {
      if (paintedFirst) onRereadFailed();
      else setChat({ painted: null, error: "Couldn't load this chat. Reload to try again.", stored: null });
    };
    const controller = new AbortController();
    const dotFor = storedAnswering(id);
    void readChat(id, controller.signal).then(
      (result) => {
        if (controller.signal.aborted) return;
        if (result.ok) {
          // The end of the turn the rail's dot was for may never have reached this tab. A newer turn keeps its dot.
          if (dotFor && !result.data.running) clearAnswering(id, dotFor);
          setChat((current) => ({ painted: current.painted ?? paintOf(result.data), error: null, stored: result.data }));
        } else if (result.error.code === "FORBIDDEN" || result.error.code === "NOT_FOUND") {
          // Access may have changed for more than this chat.
          forgetChats();
          setChat({ painted: null, error: result.error.message, stored: null });
        } else if (result.error.code === "AUTH_REQUIRED") {
          fullLoad(signInPathTo(`${window.location.pathname}${window.location.search}`));
        } else {
          failed();
        }
      },
      (error: unknown) => {
        if (controller.signal.aborted) return;
        console.error("chat_reread_failed", error);
        failed();
      },
    );
    return () => controller.abort();
    // Once per chat opened: the page gives each chat its own instance.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [id, reread]);

  return chat;
}
