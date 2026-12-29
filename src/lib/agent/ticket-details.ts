import { TICKET_DETAILS, ticketDetailsText, type TicketDetail } from "../answer/contract";

/**
 * What the model writes, alone in its last paragraph, when it was asked for a ticket it may not propose yet. The words
 * after the colon are a closed list and the host writes the sentence the asker reads, so no model text gets through.
 */
export const TICKET_DETAILS_PREFIX = "Ticket details missing:";

const LINE_RE = new RegExp(`^${TICKET_DETAILS_PREFIX}((?:\\s*(?:${TICKET_DETAILS.join("|")})\\s*(?:,|(?=\\.?$)))+)\\.?$`, "u");

/** The host's sentence for every list of details, in the order of `TICKET_DETAILS`. A follow-up's history holds one, so a model may copy it. */
const HOST_SENTENCES = new Map(
  Array.from({ length: 2 ** TICKET_DETAILS.length - 1 }, (_, bits) => {
    const details = TICKET_DETAILS.filter((_detail, at) => (bits + 1) & (1 << at));
    return [ticketDetailsText(details), details] as const;
  }),
);

/** The details a draft asks for and the rest of the draft, or null when its last paragraph isn't that line. */
export function missingTicketDetails(draft: string): { details: TicketDetail[]; rest: string } | null {
  const paragraphs = draft.split(/\n\s*\n/u).map((paragraph) => paragraph.trim()).filter(Boolean);
  const last = paragraphs.pop() ?? "";
  const words = LINE_RE.exec(last)?.[1].split(",").map((word) => word.trim());
  const details = words ? TICKET_DETAILS.filter((detail) => words.includes(detail)) : HOST_SENTENCES.get(last);
  return details ? { details, rest: paragraphs.join("\n\n") } : null;
}
