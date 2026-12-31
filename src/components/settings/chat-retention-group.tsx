"use client";

import { useState } from "react";

import { ConfirmDialog } from "@/components/admin/sources/confirm-dialog";
import { ProblemAlert } from "@/components/auth/problem-alert";
import { SettingsGroup, SettingsRow } from "@/components/settings/settings-rows";
import {
  CHAT_RETENTION_MONTHS,
  isShorterRetention,
  type ChatRetention,
  type ChatRetentionView,
} from "@/lib/contracts/chat-retention";
import { Select } from "@/ui/select";

/** Saves the rule and resolves to an error message, or null once saved. */
export type SetChatRetention = (months: ChatRetention) => Promise<string | null>;

const UNTIL_DELETED = "until-deleted";
const OPTIONS = [
  { value: UNTIL_DELETED, label: "Until deleted" },
  ...CHAT_RETENTION_MONTHS.map((months) => ({ value: String(months), label: `${months} months` })),
];
const valueOf = (months: ChatRetention) => (months === null ? UNTIL_DELETED : String(months));
const monthsOf = (value: string): ChatRetention => CHAT_RETENTION_MONTHS.find((months) => String(months) === value) ?? null;

function confirmBody(months: NonNullable<ChatRetention>, chats: number): string {
  const now =
    chats === 0
      ? "No chat is that old now."
      : `${chats === 1 ? "1 chat is" : `${chats} chats are`} older than that now and will be deleted in the next minutes, for everyone, with any file in ${chats === 1 ? "it" : "them"}. This can't be undone.`;
  return `A chat is deleted ${months} months after its last message. ${now}`;
}

/** How long everyone's chats are kept. A shorter time deletes chats, so it says how many and asks first. */
export function ChatRetentionGroup({ chats, onSet }: { chats: ChatRetentionView; onSet?: SetChatRetention }) {
  const [asking, setAsking] = useState<NonNullable<ChatRetention> | null>(null);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);

  async function save(months: ChatRetention) {
    if (!onSet || busy) return;
    setBusy(true);
    setProblem(null);
    try {
      setProblem(await onSet(months));
    } catch (rejected) {
      console.error("chat_retention_rejected", rejected);
      setProblem("Couldn't change how long chats are kept. Try again.");
    } finally {
      setBusy(false);
      setAsking(null);
    }
  }

  function pick(value: string) {
    const months = monthsOf(value);
    if (months !== null && isShorterRetention(months, chats.months)) {
      setAsking(months);
    } else {
      void save(months);
    }
  }

  return (
    <div className="flex flex-col gap-3">
      <SettingsGroup label="Chats">
        <SettingsRow description="Counted from the last message." title={<label htmlFor="keep-chats">Keep chats for</label>}>
          <div className="w-40">
            <Select disabled={busy || !onSet} id="keep-chats" onChange={pick} options={OPTIONS} value={valueOf(chats.months)} />
          </div>
        </SettingsRow>
      </SettingsGroup>
      {problem ? <ProblemAlert>{problem}</ProblemAlert> : null}
      {asking !== null ? (
        <ConfirmDialog
          body={confirmBody(asking, chats.wouldDelete[asking])}
          busy={busy}
          confirmLabel={`Keep for ${asking} months`}
          onCancel={() => setAsking(null)}
          onConfirm={() => void save(asking)}
          title={`Keep chats for ${asking} months?`}
        />
      ) : null}
    </div>
  );
}
