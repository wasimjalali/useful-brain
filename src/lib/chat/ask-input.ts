import type { AskInput } from "@/lib/contracts/chat";

const MAX_FIELD_CHARS = 4000;

const isText = (value: unknown): value is string => typeof value === "string" && value.length <= MAX_FIELD_CHARS;
const isTextList = (value: unknown): value is string[] =>
  Array.isArray(value) && value.length <= 32 && value.every(isText);

/**
 * Reads the body POST /api/turns takes (the ask action's input), checked for type only; Brain checks the rest. Null
 * when a field has the wrong type, an unknown field is present or a value is too long.
 */
export function parseAskInput(body: unknown): AskInput | null {
  if (!body || typeof body !== "object" || Array.isArray(body)) return null;
  const record = body as Record<string, unknown>;
  const known = ["question", "conversationId", "requestId", "assumePrincipal", "scopeDocumentId", "chatFileId", "assumePrincipalId", "retryOfMessageId", "repeatOfMessageId"];
  if (!Object.keys(record).every((key) => known.includes(key))) return null;
  const { question, conversationId, requestId, assumePrincipal, scopeDocumentId, chatFileId, assumePrincipalId, retryOfMessageId, repeatOfMessageId } = record;
  if (!isText(question) || !isText(requestId) || !(conversationId === null || isText(conversationId))) return null;
  for (const optional of [scopeDocumentId, chatFileId, assumePrincipalId, retryOfMessageId, repeatOfMessageId]) {
    if (optional !== undefined && !isText(optional)) return null;
  }
  let assumed: AskInput["assumePrincipal"];
  if (assumePrincipal !== undefined && assumePrincipal !== null) {
    if (typeof assumePrincipal !== "object" || Array.isArray(assumePrincipal)) return null;
    const { userId, roles, departments, ...extra } = assumePrincipal as Record<string, unknown>;
    if (Object.keys(extra).length > 0 || !isText(userId) || !isTextList(roles) || !isTextList(departments)) return null;
    assumed = { userId, roles, departments };
  } else {
    assumed = assumePrincipal as null | undefined;
  }
  return {
    question,
    conversationId,
    requestId,
    ...(assumed !== undefined ? { assumePrincipal: assumed } : {}),
    ...(scopeDocumentId !== undefined ? { scopeDocumentId: scopeDocumentId as string } : {}),
    ...(chatFileId !== undefined ? { chatFileId: chatFileId as string } : {}),
    ...(assumePrincipalId !== undefined ? { assumePrincipalId: assumePrincipalId as string } : {}),
    ...(retryOfMessageId !== undefined ? { retryOfMessageId: retryOfMessageId as string } : {}),
    ...(repeatOfMessageId !== undefined ? { repeatOfMessageId: repeatOfMessageId as string } : {}),
  };
}
