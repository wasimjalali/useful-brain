import type { DriveClient } from "./drive-client";

/** Requests one check may send, whatever it was asked about. */
const MAX_PARENT_READS = 60;
/** No new request starts after this long. */
const DEADLINE_MS = 15_000;

/**
 * Which of the `outer` folders each `inner` one sits inside, by walking up from it. A folder whose way up the account
 * can't see, or that a limit cut short, is left out: the answer only names what Drive confirmed.
 */
export async function outerFolders(
  client: Pick<DriveClient, "getParent">,
  inner: readonly string[],
  outer: readonly string[],
): Promise<Record<string, string>> {
  const targets = new Set(outer);
  const stopAt = Date.now() + DEADLINE_MS;
  const parents = new Map<string, string | null>();
  const found: Record<string, string> = {};
  for (const id of inner) {
    const seen = new Set([id]);
    let current = id;
    for (;;) {
      if (!parents.has(current)) {
        if (parents.size >= MAX_PARENT_READS || Date.now() > stopAt) {
          return found;
        }
        parents.set(current, await client.getParent(current));
      }
      const parent = parents.get(current)!;
      if (parent === null || seen.has(parent)) {
        break;
      }
      if (targets.has(parent)) {
        found[id] = parent;
        break;
      }
      seen.add(parent);
      current = parent;
    }
  }
  return found;
}
