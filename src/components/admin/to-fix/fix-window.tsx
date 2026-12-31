"use client";

import { useEffect, useRef, useState } from "react";

import { problemText } from "@/components/auth/sign-in-again";
import type {
  AddFixBody,
  FixAddedResponse,
  FixTarget,
  ReplacementBody,
  ReplacementResponse,
  SuggestFixBody,
  SuggestFixResponse,
} from "@/lib/contracts/to-fix";
import { rejectedAction, type ActionResult } from "@/lib/rag/app-errors";

import { FixDialog, fixDraftFrom, limitOf, type FixDraft } from "./fix-dialog";

export type FixActions = {
  suggestFix: (input: SuggestFixBody) => Promise<ActionResult<SuggestFixResponse>>;
  addFix: (input: AddFixBody) => Promise<ActionResult<FixAddedResponse>>;
  replaceDocument: (input: ReplacementBody) => Promise<ActionResult<ReplacementResponse>>;
  putFile: (batchId: string, fileId: string, file: File) => Promise<{ ok: true } | { ok: false; message: string }>;
};

/** What was written for one problem and document, kept by the page so closing the window loses nothing. */
export type KeptFix = { draft: FixDraft; uploadKeys: Record<string, string> };

export const inDraft = (title: string) => `${title} is in the draft. People can read it once you promote it.`;

/** "Suggest a fix" at work: asks for the wording, then puts the change or the corrected file into the draft. */
export function FixWindow({
  target,
  problem,
  title,
  kept,
  actions,
  onSuggested,
  onKeep,
  onDone,
  onClose,
}: {
  target: FixTarget;
  /** The question or the disagreement it's for, as the page names it. */
  problem: string;
  /** The document's title. */
  title: string;
  kept: KeptFix | undefined;
  actions: FixActions;
  /** A suggestion arrived, maybe after the window was closed and opened again. */
  onSuggested: (fix: KeptFix) => void;
  onKeep: (fix: KeptFix) => void;
  /** It's in the draft: what to tell the admin. */
  onDone: (notice: string) => void;
  onClose: () => void;
}) {
  const [failed, setFailed] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function suggest() {
    setFailed(false);
    const result = await actions.suggestFix(target).catch((cause: unknown) => rejectedAction("to_fix_suggest", cause));
    if (result.ok) onSuggested({ draft: fixDraftFrom(result.data), uploadKeys: {} });
    else {
      setFailed(true);
      setError(result.error.code === "AUTH_REQUIRED" ? problemText(result.error) : null);
    }
  }
  const asked = useRef(kept !== undefined && !limitOf(kept.draft));
  useEffect(() => {
    if (asked.current) return;
    asked.current = true;
    void suggest();
  });

  async function send(work: () => Promise<{ ok: true } | { ok: false; message: string }>) {
    setBusy(true);
    setError(null);
    const result = await work().catch((cause: unknown) => messageOf(rejectedAction("to_fix_add", cause)));
    setBusy(false);
    if (result.ok) onDone(inDraft(title));
    else setError(result.message);
  }

  async function sendFile(file: File, { draft, uploadKeys }: KeptFix): Promise<{ ok: true } | { ok: false; message: string }> {
    // A file that didn't arrive is sent again under the same key, so it takes the place made for it.
    const name = [file.name, file.size, file.lastModified].join("/");
    const idempotencyKey = uploadKeys[name] ?? crypto.randomUUID();
    onKeep({ draft, uploadKeys: { ...uploadKeys, [name]: idempotencyKey } });
    const place = await actions.replaceDocument({
      ...target,
      version: draft.suggestion.version,
      file: { name: file.name, size: file.size },
      idempotencyKey,
    });
    return place.ok ? actions.putFile(place.data.batchId, place.data.fileId, file) : messageOf(place);
  }

  return (
    <FixDialog
      busy={busy}
      draft={kept?.draft ?? (failed ? "failed" : null)}
      error={error}
      onChange={(draft) => onKeep({ draft, uploadKeys: kept?.uploadKeys ?? {} })}
      onClose={onClose}
      onRetry={() => void suggest()}
      onSave={({ suggestion: { version, at, before }, after, idempotencyKey }) =>
        void send(async () => messageOf(await actions.addFix({ ...target, version, at, before, after, idempotencyKey })))
      }
      onUpload={(file) => {
        if (kept) void send(() => sendFile(file, kept));
      }}
      question={problem}
    />
  );
}

function messageOf(result: ActionResult<unknown>): { ok: true } | { ok: false; message: string } {
  return result.ok ? { ok: true } : { ok: false, message: problemText(result.error) };
}
