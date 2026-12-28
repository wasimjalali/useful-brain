import { timeAgo } from "@/lib/format";
import type { StatusTone } from "@/ui/status";

/** The one thing worth doing next about a connection. `syncing` shows a button that waits; null shows none. */
export type NextStep = "sync" | "syncing" | "sources" | "resume" | "token" | "reconnect" | null;

/** Where a connection stands, as the one thing worth saying. GitHub and Google Drive share it. */
export type ConnectorSummary = {
  label: string;
  tone: StatusTone;
  detail: string | null;
  /** When the label came true, for the ones that age. */
  at: number | null;
  next: NextStep;
  /** A sync or its draft's checks are on their way, so the line changes by itself. */
  moving: boolean;
};

/** "Up to date, 2 hours ago". */
export function statusLine({ label, at }: Pick<ConnectorSummary, "label" | "at">, now: number): string {
  return at === null ? label : `${label}, ${timeAgo(at, now)}`;
}

/** Saved settings that no live file follows yet. */
export const UNSYNCED = "Changes not synced yet";
/** A draft made before the saved settings: promoting it would publish the ones it was made with. */
export const OLD_DRAFT = { label: "The draft has the old settings", detail: "Discard it, then sync again." };
export const FIRST_SYNC_NOTE = "This can take a few minutes.";
export const CHECKING_NOTE = "You can promote it in Sources when every check passes, usually within 5 minutes.";
