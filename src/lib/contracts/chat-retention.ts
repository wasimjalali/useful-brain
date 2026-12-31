/** How long a chat can be kept after its last message, in months, longest first. */
export const CHAT_RETENTION_MONTHS = [12, 6, 3] as const;

/** Months since a chat's last message, or null: kept until someone deletes it. */
export type ChatRetention = (typeof CHAT_RETENTION_MONTHS)[number] | null;

/** What an admin sees of the rule: part of `GET /config`, and the answer to `PUT /admin/chat-retention`. */
export type ChatRetentionView = {
  months: ChatRetention;
  /** How many chats each choice would delete now. */
  wouldDelete: Record<(typeof CHAT_RETENTION_MONTHS)[number], number>;
};

export function isChatRetention(value: unknown): value is ChatRetention {
  return value === null || (CHAT_RETENTION_MONTHS as readonly unknown[]).includes(value);
}

/** Whether `next` deletes chats that `current` keeps. */
export function isShorterRetention(next: ChatRetention, current: ChatRetention): boolean {
  return next !== null && (current === null || next < current);
}

/** The rule as people read it beside their chats. */
export const chatRetentionLine = (months: NonNullable<ChatRetention>) =>
  `Chats are deleted ${months} months after their last message.`;
