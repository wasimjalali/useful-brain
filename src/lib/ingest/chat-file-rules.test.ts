import { expect, it } from "vitest";

import type { ChatFileReason } from "../contracts/chat-files";
import { UPLOAD_ERROR_CODES } from "../contracts/sources";
import { chatFileMessage } from "./chat-file-rules";

const OWN: ChatFileReason[] = ["BAD_NAME", "PICTURE_TOO_FULL", "CHAT_HAS_FILE", "STILL_READING", "DAILY_LIMIT", "BUSY"];
// The library's alone: a chat's file has no draft.
const reasons = [...UPLOAD_ERROR_CODES.filter((code) => code !== "DRAFT_CLOSED"), ...OWN];

it.each(reasons)("%s says what to do next, after what went wrong", (reason) => {
  const [, ...next] = chatFileMessage(reason).split(/(?<=\.) /);
  expect(next.join(" ")).toMatch(/\b(Add|Check|Cut|Open|Remove|Rename|Save|Try|Use)\b/);
});
