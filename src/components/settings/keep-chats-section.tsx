"use client";

import { useState } from "react";

import { ConfirmDialog } from "@/components/admin/sources/confirm-dialog";
import { ProblemAlert } from "@/components/auth/problem-alert";
import { Controls, Picture } from "@/components/settings/section-parts";
import {
  CHAT_RETENTION_MONTHS,
  isShorterRetention,
  type ChatRetention,
  type ChatRetentionView,
} from "@/lib/contracts/chat-retention";
import { Segmented } from "@/ui/segmented";

/** Saves the rule and resolves to an error message, or null once saved. */
export type SetChatRetention = (months: ChatRetention) => Promise<string | null>;

const ALWAYS = "always";
const OPTIONS = [
  { value: ALWAYS, label: "Always" },
  ...CHAT_RETENTION_MONTHS.map((months) => ({ value: String(months), label: `${months} mo`, name: `${months} months` })),
];
const valueOf = (months: ChatRetention) => (months === null ? ALWAYS : String(months));
const monthsOf = (value: string): ChatRetention => CHAT_RETENTION_MONTHS.find((months) => String(months) === value) ?? null;

/** Chats by the age of their last message, in months. */
const AGES = [
  { months: 0, label: "Today" },
  { months: 0.5, label: "2 weeks" },
  { months: 2, label: "2 months" },
  { months: 4, label: "4 months" },
  { months: 8, label: "8 months" },
  { months: 14, label: "14 months" },
];
/** The demo keeps a chat for a day, so every age there is one it keeps. */
const DEMO_AGES = ["Just now", "1 hour", "3 hours", "6 hours", "12 hours", "18 hours"].map((label) => ({ months: 0, label }));

function Ages({ keep, ages = AGES }: { keep: number | null; ages?: typeof AGES }) {
  return (
    <Picture decorative>
      <ul className="ub-set-ages">
        {ages.map(({ months, label }) => (
          <li data-off={keep !== null && months > keep} key={label}>
            <i />
            <i />
            <small>{label}</small>
          </li>
        ))}
      </ul>
    </Picture>
  );
}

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

/** The rule in a word or two, for the sidebar. */
export const keepWord = (chats: ChatRetentionView | null) =>
  chats === null ? "A day" : chats.months === null ? "Always" : `${chats.months} months`;

/**
 * How long everyone's chats and document requests are kept, under the chats a choice would delete. A shorter time
 * deletes some, so it says how many and asks first. The picture shows the choice while it's asked and saved, and the
 * saved one again if it's cancelled or refused.
 */
export function KeepChatsSection({ chats, onSet }: { chats: ChatRetentionView | null; onSet?: SetChatRetention }) {
  const [asking, setAsking] = useState<NonNullable<ChatRetention> | null>(null);
  const [saving, setSaving] = useState<{ months: ChatRetention } | null>(null);
  const [problem, setProblem] = useState<string | null>(null);

  if (chats === null) {
    return (
      <>
        <Ages ages={DEMO_AGES} keep={null} />
        <Controls>
          <p className="text-muted-foreground">This demo deletes each visitor&apos;s chats after a day.</p>
        </Controls>
      </>
    );
  }
  const saved = chats.months;
  const shown = saving ? saving.months : saved;

  async function save(months: ChatRetention) {
    if (!onSet || saving) return;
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
    if (saving || months === saved) return;
    if (months !== null && isShorterRetention(months, saved)) setAsking(months);
    else void save(months);
  }

  const going = asking === null ? "" : counted(chats.wouldDelete[asking]);
  return (
    <>
      <Ages keep={asking ?? shown} />
      <Controls>
        <p className="text-muted-foreground" role="status">
          {saving
            ? "Saving"
            : shown === null
              ? "Until someone deletes them."
              : `Deleted ${shown} months after the last message. Document requests go after the same time.`}
        </p>
        <Segmented arrowsOnlyMove fill label="Keep chats for" onChange={pick} options={OPTIONS} value={valueOf(shown)} />
        {problem ? <ProblemAlert>{problem}</ProblemAlert> : null}
      </Controls>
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
    </>
  );
}
