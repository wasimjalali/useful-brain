/**
 * Evidence panel state carried in the URL: ?evidence=cited&doc=<id>&c=<n>, or &section=<heading> for a reader opened
 * at a section (search) rather than at a citation, and &m=<message id> naming the answer whose citation it is, so a
 * copied passage link marks that answer's passage and not the latest one's. `evidence=retrieved`, from before the panel had one view, opens it
 * too.
 */
export type EvidenceUrlState = {
  evidence: boolean;
  doc: string | null;
  c: number | null;
  section?: string | null;
  m?: string | null;
};

const KEYS = ["evidence", "doc", "c", "section", "m"] as const;
const MAX_DOC_ID = 200;
const MAX_SECTION = 200;
const MAX_MESSAGE_ID = 200;

export function parseEvidenceUrl(params: URLSearchParams): EvidenceUrlState {
  const evidence = params.get("evidence");
  const doc = params.get("doc");
  const c = Number(params.get("c"));
  const section = params.get("section")?.trim();
  const m = params.get("m");
  return {
    evidence: evidence === "cited" || evidence === "retrieved",
    doc: doc && doc.length <= MAX_DOC_ID ? doc : null,
    c: Number.isInteger(c) && c > 0 ? c : null,
    section: section && section.length <= MAX_SECTION ? section : null,
    m: m && m.length <= MAX_MESSAGE_ID ? m : null,
  };
}

/** Returns the query string (no leading "?") with our keys set or removed and every other param kept. */
export function applyEvidenceUrl(search: string, state: EvidenceUrlState): string {
  const params = new URLSearchParams(search);
  for (const key of KEYS) {
    params.delete(key);
  }
  if (state.evidence) params.set("evidence", "cited");
  if (state.doc) params.set("doc", state.doc);
  if (state.c !== null) params.set("c", String(state.c));
  if (state.section) params.set("section", state.section);
  if (state.m) params.set("m", state.m);
  return params.toString();
}
