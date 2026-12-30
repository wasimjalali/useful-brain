"use client";

import { useState, useSyncExternalStore } from "react";

import { ChatComposer } from "@/components/chat/chat-composer";
import type { DictationOption } from "@/components/chat/dictation/use-dictation";

const TITLES = ["Subprocessor Register", "NDA Policy", "Data Retention Policy"];

const scripted: DictationOption["engine"] = () =>
  import("@/components/chat/dictation/scripted-engine").then((mod) => mod.makeScriptedEngine());

const nothing = () => () => {};

/**
 * One composer. The address picks its look: `theme=dark`, `scope=1` (a scope chip), `pending=1` (an answer is running),
 * and `engine=device` for the real speech model instead of the script in `window.__dictation`.
 */
export function DictationCheck() {
  const search = useSyncExternalStore(nothing, () => window.location.search, () => null);
  const [value, setValue] = useState("");
  const [sent, setSent] = useState<string[]>([]);
  const [told, setTold] = useState("");
  const [shown, setShown] = useState(true);
  const [option] = useState(() => ({ notify: setTold, titles: () => TITLES }));
  if (search === null) return null;
  const params = new URLSearchParams(search);
  const dictation = params.get("engine") === "device" ? option : { ...option, engine: scripted };
  return (
    <div className={params.get("theme") === "dark" ? "dark" : undefined}>
      <main className="flex min-h-dvh flex-col justify-center gap-4 bg-card px-6 text-foreground">
        <h1 className="mx-auto text-base font-medium">Dictation check</h1>
        <div className="mx-auto w-full max-w-[720px]" data-check="">
          {shown ? (
            <ChatComposer
              dictation={dictation}
              onChange={setValue}
              onSend={() => {
                setSent((all) => [...all, value]);
                setValue("");
              }}
              onStop={() => setTold("Stopped")}
              pending={params.get("pending") === "1"}
              placeholder="Ask about Brightwell"
              scope={params.get("scope") === "1" ? { title: "Data Retention Policy", onDrop: () => {} } : undefined}
              value={value}
            />
          ) : null}
        </div>
        <p className="mx-auto text-sm" data-told="">
          {told}
        </p>
        <ul className="sr-only" data-sent="">
          {sent.map((question, i) => (
            <li key={i}>{question}</li>
          ))}
        </ul>
        <button className="mx-auto text-sm" onClick={() => setShown((now) => !now)} type="button">
          {shown ? "Leave the chat" : "Come back"}
        </button>
      </main>
    </div>
  );
}
