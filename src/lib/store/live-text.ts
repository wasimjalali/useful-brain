/**
 * SQL that's true when a document's text in one generation is still its text in `current`, a catalog row of the live one.
 * An upload stays "promoted" after a rollback or a newer version replaced it, so its state alone doesn't say it's live.
 */
export const stillLive = (current: string, generation: string) =>
  `EXISTS (
     SELECT 1 FROM document_bodies now_b JOIN document_bodies then_b
       ON then_b.document_id = now_b.document_id AND then_b.generation_id = ${generation}.id AND then_b.body = now_b.body
     WHERE now_b.document_id = ${current}.document_id AND now_b.generation_id = ${current}.generation_id)`;
