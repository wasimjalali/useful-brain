import type { AssumedPersonEcho } from "@/lib/contracts/turn";

/**
 * The person an admin picked to view as, kept from People to the blank chat so its banner can name them before the
 * first answer does. Only for show: Brain resolves who it is, and what they may read, from the id. It lives in this
 * tab's memory, so after a reload the banner has no name until an answer arrives.
 */
let picked: AssumedPersonEcho | null = null;

export function rememberViewedPerson(person: AssumedPersonEcho): void {
  picked = person;
}

export function viewedPerson(id: string | null): AssumedPersonEcho | null {
  return picked !== null && picked.id === id ? picked : null;
}
