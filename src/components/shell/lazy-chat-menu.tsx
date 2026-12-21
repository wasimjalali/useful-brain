"use client";

import { useSyncExternalStore, type ComponentProps } from "react";

import type * as Code from "./chat-menu";

// A chat row's menu and the field its Rename opens. The menu library is 11 KB no first paint needs, so it stays out of
// the first load. Resting on a row or focusing it fetches the code, and a menu opened before it's here shows as soon as
// it arrives.

let code: typeof Code | null = null;
const listeners = new Set<() => void>();

/** Fetches the code, once. Rejects when that fails; the next call tries again. */
export async function loadChatMenu(): Promise<void> {
  if (code) return;
  code = await import("./chat-menu");
  for (const listener of listeners) listener();
}

/** A head start only: if it fails, opening the menu loads it again and says so. */
export function prefetchChatMenu(): void {
  loadChatMenu().catch((error: unknown) => console.warn("Useful Brain: fetching the chat menu early failed.", error));
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => void listeners.delete(listener);
}

const useCode = () => useSyncExternalStore(subscribe, () => code, () => null);

/** A chat row's menu: nothing until its code is here. */
export function ChatMenu(props: ComponentProps<typeof Code.ChatMenu>) {
  const here = useCode();
  return here && <here.ChatMenu {...props} />;
}

/** Only Rename in the menu opens it, so its code is always here by then. */
export function RenameField(props: ComponentProps<typeof Code.RenameField>) {
  const here = useCode();
  return here && <here.RenameField {...props} />;
}
