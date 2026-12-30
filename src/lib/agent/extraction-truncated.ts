/**
 * A quote-extraction call (citation repair, identifier recovery
 * or the coverage pass) that ran out of completion budget before it
 * wrote any content: finish_reason "length" with an empty answer. It is not
 * "no quotes": the model never answered. Callers treat it like a failed
 * call (the draft or refusal stands), never cache it, and count it so the
 * turn can report it. Reading a person's own file ("file") is no such extra:
 * its turn fails, and can be retried.
 */
export class ExtractionTruncatedError extends Error {
  constructor(readonly pass: "repair" | "coverage" | "file") {
    super(`${pass} extraction ran out of completion budget before answering`);
    this.name = "ExtractionTruncatedError";
  }
}
