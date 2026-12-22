/** The longest name a person can give a chat. */
export const CHAT_TITLE_MAX = 80;

/**
 * A chat's name as it's stored: control characters and runs of space become one space, and the ends are trimmed.
 * Null when it isn't text, or is empty or over CHAT_TITLE_MAX once cleaned.
 */
export function cleanChatTitle(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const title = value.replace(/[\p{Cc}\s]+/gu, " ").trim();
  return title.length > 0 && title.length <= CHAT_TITLE_MAX ? title : null;
}
