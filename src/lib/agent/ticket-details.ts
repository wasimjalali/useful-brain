import { TICKET_DETAILS, type TicketDetail } from "../answer/contract";

/**
 * What the model writes, alone in its last paragraph, when it was asked for a ticket it may not propose yet. The words
 * after the colon are a closed list and the host writes the sentence the asker reads, so no model text gets through.
 */
export const TICKET_DETAILS_PREFIX = "Ticket details missing:";

const LINE_RE = new RegExp(`^${TICKET_DETAILS_PREFIX}((?:\\s*(?:${TICKET_DETAILS.join("|")})\\s*(?:,|(?=\\.?$)))+)\\.?$`, "u");

/** The details a draft asks for and the rest of the draft, or null when its last paragraph isn't that line. */
export function missingTicketDetails(draft: string): { details: TicketDetail[]; rest: string } | null {
  const paragraphs = draft.split(/\n\s*\n/u).map((paragraph) => paragraph.trim()).filter(Boolean);
  const named = LINE_RE.exec(paragraphs.pop() ?? "")?.[1];
  if (!named) return null;
  const words = new Set(named.split(",").map((word) => word.trim()));
  return { details: TICKET_DETAILS.filter((detail) => words.has(detail)), rest: paragraphs.join("\n\n") };
}
