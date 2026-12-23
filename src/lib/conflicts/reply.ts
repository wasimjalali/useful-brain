import { balancedJsonObject } from "../models/json-object";
import type { ModelReply } from "./types";

/**
 * The last JSON object in a reply, or null when there is none to trust: no object, broken JSON or a reply cut off by
 * its token limit. Callers report null as "couldn't check", never as an answer.
 */
export function readReplyObject(reply: ModelReply): Record<string, unknown> | null {
  if (reply.truncated) {
    return null;
  }
  let last: string | null = null;
  for (let at = reply.text.indexOf("{"); at >= 0; ) {
    const json = balancedJsonObject(reply.text, at);
    if (json === null) {
      return null;
    }
    last = json;
    at = reply.text.indexOf("{", at + json.length);
  }
  if (last === null) {
    return null;
  }
  try {
    return JSON.parse(last) as Record<string, unknown>;
  } catch {
    return null;
  }
}
