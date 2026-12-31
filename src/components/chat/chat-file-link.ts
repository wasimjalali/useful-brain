// The chat page's side of files in chats. What does the work (files/) loads only where they're switched on, once the page
// is up, so the first load carries this alone.
import { useCallback, useEffect, useState } from "react";

import { NEW_CHAT } from "./drafts";

type Files = typeof import("./files");

// `typeof window` is a constant in each build, so the server's bundle leaves out the import behind it (late-parts.tsx).
function browserOnly(): never {
  throw new Error("Files in chats were loaded on the server.");
}

let files: Files | null = null;

export async function loadChatFiles(): Promise<Files> {
  files ??= await (typeof window === "undefined" ? browserOnly() : import("./files"));
  return files;
}

/**
 * The code behind files in chats: null while they're off or it's on its way, "failed" when it can't be loaded. `load`
 * waits for it, or tries once more, and gives null when it can't.
 */
export function useChatFiles(on: boolean): { code: Files | "failed" | null; load: () => Promise<Files | null> } {
  const [loaded, setLoaded] = useState<Files | "failed" | null>(() => files);
  const load = useCallback(
    () =>
      loadChatFiles().then(
        (mod) => {
          setLoaded(mod);
          return mod;
        },
        (error: unknown) => {
          console.error("chat_files_load_failed", error);
          setLoaded("failed");
          return null;
        },
      ),
    [],
  );
  useEffect(() => {
    if (on && !loaded) void load();
  }, [load, loaded, on]);
  return { code: on ? loaded : null, load };
}

/** New chat empties the blank chat. */
export const forgetNewChatFile = (): void => files?.forget(NEW_CHAT);
