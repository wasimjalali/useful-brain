"use client";

import type { ComponentProps } from "react";

import type * as Code from "./chat-menu";
import { lazyCode } from "./lazy-code";

// A chat row's menu and the field its Rename opens. The menu library is 11 KB no first paint needs, so it stays out of
// the first load. Resting on a row or focusing it fetches the code, and a menu opened before it's here shows as soon as
// it arrives.
const { load, prefetch, useCode } = lazyCode("the chat menu", () => import("./chat-menu"));
export { load as loadChatMenu, prefetch as prefetchChatMenu };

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
