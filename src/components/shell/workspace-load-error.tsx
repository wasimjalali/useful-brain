"use client";

import { useRouter } from "next/navigation";

import { CHAT_UNAVAILABLE_MESSAGE } from "@/lib/rag/app-errors";
import { InlineAlert } from "@/ui/inline-alert";

/** A page that couldn't load. Reload helps a failed read; a chat that's gone or not yours offers a new chat instead. */
export function WorkspaceLoadError({ message }: { message: string }) {
  const router = useRouter();
  const action =
    message === CHAT_UNAVAILABLE_MESSAGE
      ? { label: "New chat", onClick: () => router.push("/chat") }
      : { label: "Reload", onClick: () => window.location.reload() };
  return (
    <div className="grid min-h-0 flex-1 place-items-center px-5">
      <div className="w-full max-w-md">
        <InlineAlert action={action}>{message}</InlineAlert>
      </div>
    </div>
  );
}
