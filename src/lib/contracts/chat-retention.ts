/** How long a chat can be kept after its last message, and a document request after its last change, in months, longest first. */
export const CHAT_RETENTION_MONTHS = [12, 6, 3] as const;

/** That time in months, or null: chats are kept until someone deletes them, and requests for good. */
export type ChatRetention = (typeof CHAT_RETENTION_MONTHS)[number] | null;

/** What an admin sees of the rule: part of `GET /config`, and the answer to `PUT /admin/chat-retention`. */
export type ChatRetentionView = {
  months: ChatRetention;
  /** How many chats and document requests each choice would delete now. */
  wouldDelete: Record<(typeof CHAT_RETENTION_MONTHS)[number], { chats: number; requests: number }>;
};

export function isChatRetention(value: unknown): value is ChatRetention {
  return value === null || (CHAT_RETENTION_MONTHS as readonly unknown[]).includes(value);
}

/** Whether `next` deletes what `current` keeps. */
export function isShorterRetention(next: ChatRetention, current: ChatRetention): boolean {
  return next !== null && (current === null || next < current);
}

/** The rule as people read it over their own requests. */
export const requestRetentionLine = (months: NonNullable<ChatRetention>) =>
  `Requests are deleted ${months} months after they were asked, answered or declined.`;

/** The rule as people read it beside their chats. */
export const chatRetentionLine = (months: NonNullable<ChatRetention>) =>
  `Chats are deleted ${months} months after their last message, document requests after their last change.`;
