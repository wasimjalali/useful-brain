"use client";

import { useEffect, useRef, useState } from "react";

import { FileUpIcon } from "@/components/icons";
import { CHAT_FILE_LIMITS } from "@/lib/ingest/chat-file-rules";

const holdsFiles = (event: DragEvent) => event.dataTransfer?.types.includes("Files") ?? false;

/**
 * Takes a file dropped anywhere on the element it's put in, and says so while one is held over it. One dropped beside it
 * (the rail, the evidence panel) goes nowhere: the browser would open it in place of the app.
 */
export function DropArea({ onFiles }: { onFiles: (files: File[]) => void }) {
  const marker = useRef<HTMLSpanElement>(null);
  const [over, setOver] = useState(false);
  const take = useRef(onFiles);
  useEffect(() => {
    take.current = onFiles;
  });
  useEffect(() => {
    const area = marker.current?.parentElement;
    if (!area) return;
    // Cancelling these is what lets the file be dropped here. Left alone, the browser would open it in place of the chat.
    const hold = (event: DragEvent) => {
      if (!holdsFiles(event)) return;
      event.preventDefault();
      if (event.dataTransfer) event.dataTransfer.dropEffect = "copy";
      setOver(true);
    };
    const leave = (event: DragEvent) => {
      if (!area.contains(event.relatedTarget as Node | null)) setOver(false);
    };
    const drop = (event: DragEvent) => {
      if (!holdsFiles(event)) return;
      event.preventDefault();
      setOver(false);
      take.current([...(event.dataTransfer?.files ?? [])]);
    };
    const refuse = (event: DragEvent) => {
      if (!holdsFiles(event) || event.defaultPrevented) return;
      event.preventDefault();
      if (event.dataTransfer) event.dataTransfer.dropEffect = "none";
    };
    window.addEventListener("dragover", refuse);
    window.addEventListener("drop", refuse);
    area.addEventListener("dragenter", hold);
    area.addEventListener("dragover", hold);
    area.addEventListener("dragleave", leave);
    area.addEventListener("drop", drop);
    return () => {
      window.removeEventListener("dragover", refuse);
      window.removeEventListener("drop", refuse);
      area.removeEventListener("dragenter", hold);
      area.removeEventListener("dragover", hold);
      area.removeEventListener("dragleave", leave);
      area.removeEventListener("drop", drop);
    };
  }, []);
  return (
    <>
      <span hidden ref={marker} />
      {over ? <DropHere /> : null}
    </>
  );
}

/** What covers the chat while a file is held over it. */
export function DropHere() {
  return (
    <div
      className="pointer-events-none absolute inset-2 z-20 flex flex-col items-center justify-center gap-2 rounded-2xl border border-dashed border-border-strong bg-card px-6 text-center"
      data-drop-here=""
    >
      <FileUpIcon className="size-6 text-foreground-3" />
      <p className="m-0 text-base leading-5 font-medium text-foreground">Drop it to add it to this chat</p>
      <p className="m-0 text-[13px] leading-5 text-muted-foreground">{CHAT_FILE_LIMITS}</p>
    </div>
  );
}
