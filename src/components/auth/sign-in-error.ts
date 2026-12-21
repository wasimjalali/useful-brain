/** The request never got an answer: the person's own connection is the likely cause. */
export const OFFLINE_MESSAGE = "We couldn't connect. Check your internet connection and try again.";
/** The service answered that it can't right now, which is never the person's mistake. */
export const UNAVAILABLE_MESSAGE = "This isn't working right now. Try again in a moment.";

/**
 * What to say after a sign-in request was refused: the server's own words for something the person can act on (a wrong
 * password, a used invite link), else that it's a fault on our side.
 */
export async function refusalMessage(response: Response): Promise<string> {
  if (response.status >= 500) return UNAVAILABLE_MESSAGE;
  const payload = (await response.json().catch(() => null)) as { message?: unknown } | null;
  return typeof payload?.message === "string" ? payload.message : UNAVAILABLE_MESSAGE;
}
