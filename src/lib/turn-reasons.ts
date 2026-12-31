/**
 * Why a turn was refused or failed, stored as `reason` on its `result` step (turn_steps.detail_json). Fixed codes with
 * fixed words only, never question, passage or document text. Beside it, `capped: true` says the search limit was
 * reached, whatever the outcome.
 *
 *   SELECT json_extract(detail_json, '$.reason'), json_extract(detail_json, '$.capped') FROM turn_steps WHERE step = 'result'
 */
export const TURN_REASONS = {
  // Refused.
  model_abstained_with_evidence: "The model read the passages it found and said they don't answer this.",
  model_abstained: "The searches found no passages to answer from.",
  invalid_draft: "The model wrote an answer, but it didn't pass the citation check.",
  no_search: "The model replied without searching.",
  search_cap_invalid_draft: "The draft didn't pass the citation check after the searches ran out.",
  ticket_details_missing: "A ticket was asked for and some details were missing.",
  approval_not_recorded: "The proposed action couldn't be saved.",
  // Failed, and the first five can end a refusal too.
  wall_time: "It ran past the time limit.",
  turn_limit: "It took too many model steps.",
  tool_limit: "It used too many tool calls.",
  search_limit: "It asked for too many searches.",
  token_limit: "It used up its token limit.",
  search_failed: "A search failed.",
  invalid_search_call: "The model made a search call that couldn't run.",
  model_error: "The model call failed.",
  file_gone: "The person's own file was removed or ran out before it was read.",
  stopped: "The turn was stopped.",
  busy: "Another question in this chat was still running.",
  internal_error: "Something went wrong inside the app.",
} as const;

export type TurnReason = keyof typeof TURN_REASONS;

export const SEARCH_CAPPED_WORDS = "It reached the search limit.";
