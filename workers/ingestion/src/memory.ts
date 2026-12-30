/**
 * Who may hold a file in this Worker instance's 128 MB. An upload's page may take all of it (pdf-limits.ts), so a chat's
 * file is never held beside one. Uploads don't wait for each other, as before.
 *
 * A hold ends by itself after a while: a request that's cut off never says it's done.
 */
type Hold = { until: number; bytes: number };

const uploads = new Set<Hold>();
/** Chat files from the moment they may arrive until they're read. */
const arriving = new Set<Hold>();
const reading = new Set<Hold>();

/** As long as the workflow gives the step that reads an upload. */
const UPLOAD_MS = 10 * 60 * 1000;
/** With the 53 MB a page being read may take and what the code itself does, this is under 128. */
const MAX_ARRIVING_BYTES = 40 * 1024 * 1024;

function holds(of: Set<Hold>): Hold[] {
  const now = Date.now();
  for (const hold of of) if (hold.until <= now) of.delete(hold);
  return [...of];
}

function hold(of: Set<Hold>, ms: number, bytes = 0): () => void {
  const held = { until: Date.now() + ms, bytes };
  of.add(held);
  return () => void of.delete(held);
}

/** Takes an upload in, once the chat files here are read. No new one starts meanwhile, so that's a minute or two at most. */
export async function holdForUpload(): Promise<() => void> {
  const release = hold(uploads, UPLOAD_MS);
  while (holds(arriving).length > 0) await scheduler.wait(250);
  return release;
}

/** Room for a chat's file to arrive in, or null when there's none in time. Nobody's bytes are taken before there is. */
export async function holdForArrival(bytes: number, { waitMs, holdMs }: { waitMs: number; holdMs: number }): Promise<(() => void) | null> {
  const end = Date.now() + waitMs;
  const isFree = () => holds(uploads).length === 0 && holds(arriving).reduce((sum, held) => sum + held.bytes, bytes) <= MAX_ARRIVING_BYTES;
  while (!isFree()) {
    if (Date.now() >= end) return null;
    await scheduler.wait(250);
  }
  return hold(arriving, holdMs, bytes);
}

/** The turn to read a chat's file that has arrived: one at a time. Null when it takes too long, or an upload is waiting. */
export async function holdForReading({ waitMs, holdMs }: { waitMs: number; holdMs: number }): Promise<(() => void) | null> {
  const end = Date.now() + waitMs;
  while (holds(uploads).length > 0 || holds(reading).length > 0) {
    if (holds(uploads).length > 0 || Date.now() >= end) return null;
    await scheduler.wait(250);
  }
  return hold(reading, holdMs);
}
