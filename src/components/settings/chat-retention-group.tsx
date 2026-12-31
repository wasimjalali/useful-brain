"use client";

import { useEffect, useRef, useState } from "react";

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

type Going = { chats: number; requests: number };

/** "4 chats and 1 request", without the ones there are none of. */
const counted = ({ chats, requests }: Going) =>
  [[chats, "chat"] as const, [requests, "request"] as const]
    .filter(([n]) => n > 0)
    .map(([n, what]) => `${n} ${what}${n === 1 ? "" : "s"}`)
    .join(" and ");

function confirmBody(months: NonNullable<ChatRetention>, going: Going): string {
  const total = going.chats + going.requests;
  const now =
    total === 0
      ? "No chat or document request is that old now."
      : `${counted(going)} ${total === 1 ? "is" : "are"} older than that now and will be deleted in the next minutes, for everyone${going.chats > 0 ? ", files in chats included" : ""}. This can't be undone.`;
  return `A chat is deleted ${months} months after its last message, and a document request ${months} months after it was asked or answered. ${now}`;
}

/** How long everyone's chats and document requests are kept. A shorter time deletes some, so it says how many and asks first. */
export function ChatRetentionGroup({ chats, onSet }: { chats: ChatRetentionView; onSet?: SetChatRetention }) {
  const [asking, setAsking] = useState<NonNullable<ChatRetention> | null>(null);
  /** The pick on its way to the server. The field shows it at once, and the saved rule again if it's refused. */
  const [saving, setSaving] = useState<{ months: ChatRetention } | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const field = useRef<HTMLButtonElement>(null);
  const refocus = useRef(false);

  // The field is disabled while it saves, and a confirm opens from a list that's gone by the time it closes. Both lose
  // keyboard focus, so the field gets it back once they end.
  useEffect(() => {
    if (saving || asking !== null || !refocus.current) return;
    refocus.current = false;
    field.current?.focus();
  }, [saving, asking]);

  async function save(months: ChatRetention) {
    if (!onSet || saving) return;
    refocus.current = true;
    setSaving({ months });
    setProblem(null);
    try {
      setProblem(await onSet(months));
    } catch (rejected) {
      console.error("chat_retention_rejected", rejected);
      setProblem("Couldn't change how long chats are kept. Try again.");
    } finally {
      setSaving(null);
      setAsking(null);
    }
  }

  function pick(value: string) {
    const months = monthsOf(value);
    if (months !== null && isShorterRetention(months, chats.months)) {
      refocus.current = true;
      setAsking(months);
    } else {
      void save(months);
    }
  }

  const going = asking === null ? "" : counted(chats.wouldDelete[asking]);
  return (
    <div className="flex flex-col gap-3">
      <SettingsGroup label="Chats">
        <SettingsRow
          description={<span role="status">{saving ? "Saving" : "Counted from the last message. Document requests too, from when they're asked or answered."}</span>}
          title={<label htmlFor="keep-chats">Keep chats for</label>}
          wrap
        >
          <div className="w-40">
            <Select
              disabled={saving !== null || !onSet}
              id="keep-chats"
              onChange={pick}
              options={OPTIONS}
              ref={field}
              value={valueOf(saving ? saving.months : chats.months)}
            />
          </div>
        </SettingsRow>
      </SettingsGroup>
      {problem ? <ProblemAlert>{problem}</ProblemAlert> : null}
      {asking !== null ? (
        <ConfirmDialog
          body={confirmBody(asking, chats.wouldDelete[asking])}
          busy={saving !== null}
          confirmLabel={going ? `Delete ${going}` : `Keep for ${asking} months`}
          onCancel={() => setAsking(null)}
          onConfirm={() => void save(asking)}
          title={`Keep chats for ${asking} months?`}
        />
      ) : null}
    </div>
  );
}
