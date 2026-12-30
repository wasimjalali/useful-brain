// Scoring for the dictation accuracy eval: word error rate over normalised words, and exact match on the entities.
// Pure code, so each rule has a test.

/**
 * Lower case, without the punctuation a reader ignores. `$`, `%`, `#`, `-`, `.`, `,` and brackets stay where they're part
 * of a number, a code or a price.
 */
export function words(text: string): string[] {
  return text
    .toLowerCase()
    .replace(/[^a-z0-9$%#.,()\s-]/g, " ")
    .split(/\s+/)
    .map((word) => word.replace(/^[.,-]+|[.,-]+$/g, ""))
    .filter((word) => word !== "");
}

/** Word error rate: (substitutions + deletions + insertions) / reference words. 0 is perfect; it can pass 1. */
export function wer(reference: string, hypothesis: string): number {
  const r = words(reference);
  const h = words(hypothesis);
  if (r.length === 0) return h.length === 0 ? 0 : 1;
  let last = Array.from({ length: h.length + 1 }, (_, j) => j);
  for (let i = 1; i <= r.length; i += 1) {
    const row = [i];
    for (let j = 1; j <= h.length; j += 1) {
      row[j] = Math.min(last[j] + 1, row[j - 1] + 1, last[j - 1] + (r[i - 1] === h[j - 1] ? 0 : 1));
    }
    last = row;
  }
  return last[h.length] / r.length;
}

/**
 * The words the model heard right and our corrections then changed: `heard` is its own text, `written` what the composer
 * got. An error rate alone hides these, since each word put right makes up for one put wrong.
 */
export function spoiled(reference: string, heard: string, written: string): string[] {
  const left = [words(heard), words(written)];
  return words(reference).filter((word) => {
    const [wasRight, isRight] = left.map((list) => {
      const at = list.indexOf(word);
      if (at !== -1) list.splice(at, 1);
      return at !== -1;
    });
    return wasRight && !isRight;
  });
}

/** Whether `entity` is in `text` whole: the same characters (case aside), not inside a longer number or word. */
export function hasEntity(text: string, entity: string): boolean {
  const normal = (s: string) => s.toLowerCase().replace(/\s+/g, " ");
  const t = normal(text);
  const e = normal(entity);
  const inside = /[a-z0-9]/;
  for (let at = t.indexOf(e); at !== -1; at = t.indexOf(e, at + 1)) {
    const before = t[at - 1] ?? " ";
    const after = t[at + e.length] ?? " ";
    // A "." or "," after it ends the sentence, unless a digit follows ("$12.50" is not "$12").
    const goesOn = inside.test(after) || (/[.,]/.test(after) && /\d/.test(t[at + e.length + 1] ?? ""));
    if (!goesOn && (!inside.test(before) || !inside.test(e[0]))) return true;
  }
  return false;
}

export interface Scored {
  id: string;
  kind: string;
  reference: string;
  hypothesis: string;
  wer: number;
  entities: { entity: string; ok: boolean }[];
}

export function score(phrase: { id: string; kind: string; reference: string; entities: readonly string[] }, hypothesis: string): Scored {
  const { id, kind, reference } = phrase;
  const entities = phrase.entities.map((entity) => ({ entity, ok: hasEntity(hypothesis, entity) }));
  return { id, kind, reference, hypothesis, wer: wer(reference, hypothesis), entities };
}

export function summarise(rows: readonly Scored[]) {
  const part = (list: readonly Scored[]) => {
    const entities = list.flatMap((row) => row.entities);
    return {
      phrases: list.length,
      wer: list.reduce((sum, row) => sum + row.wer, 0) / Math.max(1, list.length),
      entities: entities.length,
      entityExact: entities.filter(({ ok }) => ok).length / Math.max(1, entities.length),
    };
  };
  const kinds = [...new Set(rows.map((row) => row.kind))];
  return { all: part(rows), byKind: Object.fromEntries(kinds.map((kind) => [kind, part(rows.filter((row) => row.kind === kind))])) };
}
