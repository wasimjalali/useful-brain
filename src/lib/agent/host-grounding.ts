import {
  INSUFFICIENT_EVIDENCE_ANSWER,
  claimChecker,
  flatTableLines,
  hasMarkdownTable,
  hasShortSentence,
  normalizeSupportText,
  paragraphClaims,
  previousChunkPassages,
  quotesFactLine,
  tableRanges,
  textSupportedByPassages,
  withoutMarkers,
  withoutTableQuote,
} from "../answer/contract";
import type { InForce } from "../answer/in-force";

export const SEARCH_KNOWLEDGE_TOOL = "search_knowledge";

export const BRAIN_NOT_ENOUGH_EVIDENCE = INSUFFICIENT_EVIDENCE_ANSWER;
export const BRAIN_KNOWLEDGE_UNAVAILABLE =
  "The knowledge base is unavailable. Try the question again in a new turn.";
export const BRAIN_MUST_RETRIEVE =
  "Answers must be grounded in retrieved evidence. No retrieval ran for this turn, so no answer can be given.";
export const BRAIN_INVALID_CITATION =
  "A citation in the draft answer did not match evidence retrieved in this turn, so the answer was refused.";

const MARKER_RE = /\[(\d{1,2})\]|〔(\d{1,2})〕/g;
const HOST_STRINGS = new Set([
  BRAIN_NOT_ENOUGH_EVIDENCE,
  BRAIN_KNOWLEDGE_UNAVAILABLE,
  BRAIN_MUST_RETRIEVE,
  BRAIN_INVALID_CITATION,
]);

const SYNTHETIC_USER_FLAGS = [
  "_dropped_toolcall_nudge",
  "_verification_stop_synthetic",
  "_pre_verify_synthetic",
  "_kanban_stop_synthetic",
  "_empty_recovery_synthetic",
] as const;

export type BrainAgent = {
  profile?: string;
  validToolNames?: Iterable<string>;
};

export type TranscriptMessage = {
  role?: string;
  name?: string;
  tool_name?: string;
  content?: unknown;
  [key: string]: unknown;
};

export type EvidenceIdentity = {
  chunkId: string;
  documentId: string;
  version: string | null;
  section: string;
  text: string;
  source?: string;
  score?: number;
  vectorScore?: number | null;
  keywordScore?: number | null;
  fusedScore?: number | null;
  rerankScore?: number | null;
  /** Host-only: what `needsInForceRule` decides on. */
  title?: string | null;
  inForce?: InForce;
};

export type TurnEvidenceLedger = {
  identities: EvidenceIdentity[];
  byChunkId: Map<string, EvidenceIdentity>;
  byLabel: Map<number, EvidenceIdentity>;
  successfulSearchCount: number;
  emptyOrInsufficient: boolean;
  searchError: boolean;
  labelConflict: boolean;
  /** Searches this turn whose vector channel failed and ran keyword-only. */
  vectorDegradedCount: number;
};

export function createLedger(): TurnEvidenceLedger {
  return {
    identities: [],
    byChunkId: new Map(),
    byLabel: new Map(),
    successfulSearchCount: 0,
    emptyOrInsufficient: false,
    searchError: false,
    labelConflict: false,
    vectorDegradedCount: 0,
  };
}

function isBrainProfile(agent: BrainAgent): boolean {
  const profile = agent.profile?.trim().toLowerCase() ?? "brain";
  return profile === "brain";
}

export function knowledgeToolsPresent(agent: BrainAgent): boolean {
  const names = new Set(agent.validToolNames ?? []);
  return names.has(SEARCH_KNOWLEDGE_TOOL);
}

export function citedMarkerIndexes(text: string): number[] {
  if (!text) {
    return [];
  }
  const out: number[] = [];
  const matcher = new RegExp(MARKER_RE.source, "g");
  for (const match of text.matchAll(matcher)) {
    const raw = match[1] ?? match[2];
    const n = Number.parseInt(raw ?? "", 10);
    if (Number.isInteger(n) && n >= 1) {
      out.push(n);
    }
  }
  return out;
}

/**
 * A paragraph of labels alone cites the paragraph above it when that one has no label of its own: stored answers show
 * a table's labels under a blank line. A line of labels under a paragraph that already cites is no citation of it,
 * since support is checked against all its labels together.
 */
export function attachLabelParagraphs(paragraphs: string[]): string[] {
  const labelsOnly = (text: string) => withoutMarkers(text).trim() === "";
  const out: string[] = [];
  for (const paragraph of paragraphs) {
    const above = out.at(-1);
    if (above !== undefined && labelsOnly(paragraph) && citedMarkerIndexes(above).length === 0) {
      out[out.length - 1] += `\n${paragraph}`;
    } else {
      out.push(paragraph);
    }
  }
  return out;
}

export function markersValidForLedger(text: string, ledger: TurnEvidenceLedger): boolean {
  if (!text) {
    return true;
  }
  if (ledger.labelConflict) {
    return false;
  }
  return attachLabelParagraphs(text.split(/\n\s*\n/u).map((paragraph) => paragraph.trim()).filter(Boolean))
    .every((paragraph) => {
      const markers = citedMarkerIndexes(paragraph);
      if (markers.length === 0) {
        return false;
      }
      const cited = [...new Set(markers)].map((marker) => ledger.byLabel.get(marker));
      if (cited.some((item) => !item)) {
        return false;
      }
      const items = cited.filter((item): item is EvidenceIdentity => Boolean(item));
      const text = withoutMarkers(paragraph).trim();
      const context = previousChunkPassages(items, ledger.identities);
      return (
        textSupportedByPassages(text, items.flatMap((item) => [item.section, item.text]), context) ||
        quotesFactLine(text, items.map((item) => item.text), context)
      );
    });
}

const INSUFFICIENT_SIGNAL_RES = [
  /\b(?:i|we)\s+(?:do not|don't|cannot|can't)\s+(?:have|find)\b[^.]{0,80}\b(?:evidence|information|documentation)\b/iu,
  /\b(?:not?|insufficient|lacking)\s+enough\s+(?:retrieved\s+)?(?:evidence|information)\b/iu,
  /\b(?:retrieved\s+)?(?:evidence|documents?)\s+do(?:es)?\s+not\s+(?:answer|state|mention|cover|address|support|include|contain|specify)\b/iu,
  /\bno\s+retrieved\s+(?:evidence|information|documents?)\b/iu,
  /\binsufficient[_\s]evidence\b/iu,
  // The host's MISSING_PART_TEXT and MISSING_PART_OF_ONE_TEXT: a follow-up's history holds them, so a model may copy one.
  /\bcouldn['\u2019]t find part of this in the documents?\b/iu,
];

const MAX_REFUSAL_LENGTH = 240;

/**
 * True when any sentence of the text reads as an insufficient-evidence
 * signal, with no length cap. Used to keep the salvage pass away from
 * refusal narratives ("the documents do not mention X; the closest text
 * is: ...") that quote evidence without answering.
 */
export function sentenceSignalsInsufficientEvidence(text: string | null | undefined): boolean {
  if (!text) {
    return false;
  }
  const stripped = withoutMarkers(text).trim();
  if (!stripped) {
    return false;
  }
  if (HOST_STRINGS.has(stripped)) {
    return true;
  }
  return stripped
    .split(/(?<=[.!?])\s+/u)
    .map((sentence) => sentence.trim())
    .filter(Boolean)
    .some(
      (sentence) =>
        HOST_STRINGS.has(sentence) ||
        INSUFFICIENT_SIGNAL_RES.some((pattern) => pattern.test(sentence)),
    );
}

/**
 * Detect a model-authored refusal that did not use the exact host string.
 * The host honors an intended abstention instead of routing it through
 * citation repair, which could otherwise turn a refusal into a grounded
 * answer built from a lexically similar but off-topic evidence span.
 *
 * Anchored to the whole response: a refusal is short and carries no
 * citation markers. Grounded prose that quotes a negative-sounding policy
 * sentence ("This document does not cover contractor travel.[1]") must
 * never match, so any marker or long draft disqualifies the text.
 */
export function modelSignalsInsufficientEvidence(text: string | null | undefined): boolean {
  if (!text) {
    return false;
  }
  const trimmed = text.trim();
  if (!trimmed) {
    return false;
  }
  if (HOST_STRINGS.has(trimmed)) {
    return true;
  }
  if (citedMarkerIndexes(trimmed).length > 0 || trimmed.length > MAX_REFUSAL_LENGTH) {
    return false;
  }
  return INSUFFICIENT_SIGNAL_RES.some((pattern) => pattern.test(trimmed));
}

/**
 * Append the marker of every ledger identity whose text contains one of a
 * paragraph's claim sentences. Only labels from the current-turn ledger are
 * ever added, so the must-retrieve and citation-validity contracts hold.
 */
export function completeProseCitations(text: string, ledger: TurnEvidenceLedger): string {
  if (!text || ledger.labelConflict || ledger.byLabel.size === 0) {
    return text;
  }
  // One check per label for the whole text, so a long answer never parses the evidence's tables again per paragraph.
  const labels = [...ledger.byLabel.entries()]
    .sort((a, b) => a[0] - b[0])
    .map(([label, identity]) => ({
      label,
      supports: claimChecker([identity.section, identity.text], previousChunkPassages([identity], ledger.identities)),
    }));
  return text
    .split(/\n\s*\n/u)
    .map((paragraph) => {
      const trimmed = paragraph.trim();
      if (!trimmed) {
        return paragraph;
      }
      const cited = new Set(citedMarkerIndexes(trimmed));
      // Sentences, and a table's rows: a table is one paragraph, cited as a block.
      const claims = paragraphClaims(withoutMarkers(trimmed));
      if (hasShortSentence(claims)) {
        return paragraph;
      }
      const additions: number[] = [];
      for (const { label, supports } of labels) {
        if (!cited.has(label) && claims.some(supports)) {
          cited.add(label);
          additions.push(label);
        }
      }
      if (additions.length === 0) {
        return paragraph;
      }
      return `${paragraph.trimEnd()}${additions.map((label) => `[${label}]`).join("")}`;
    })
    .join("\n\n");
}

/** A lead-in with one of these can turn around what it leads in to: "These rates no longer apply:". */
const TURNS_AROUND_RE = /\b(?:not|no|never|nor|neither|cannot|without|except|unless|only|until|former|formerly|previous|previously|old|past|expired)\b|n['\u2019]t\b/iu;

/**
 * The draft without the paragraphs that cite nothing, or null when none can go: a lead-in in the model's own words
 * must not take the cited paragraphs under it along. What's left still has to pass every check. With `only`, just the
 * paragraphs that match it may go.
 */
export function withoutUncitedParagraphs(text: string, only?: RegExp): string | null {
  const paragraphs = attachLabelParagraphs(text.split(/\n\s*\n/u).map((paragraph) => paragraph.trim()).filter(Boolean));
  // A label left alone under a table that got one of its own cites nothing more.
  const cited = paragraphs.filter((paragraph) => citedMarkerIndexes(paragraph).length > 0 && withoutMarkers(paragraph).trim() !== "");
  const uncited = paragraphs.filter((paragraph) => citedMarkerIndexes(paragraph).length === 0);
  const canGo = (paragraph: string) =>
    HOST_STRINGS.has(paragraph)
      ? !only
      : !TURNS_AROUND_RE.test(paragraph) && !sentenceSignalsInsufficientEvidence(paragraph) && (only?.test(paragraph) ?? true);
  return cited.length > 0 && uncited.length > 0 && uncited.every(canGo) ? cited.join("\n\n") : null;
}

/**
 * The draft with each table that was copied from a flat one (a PDF's bare lines) written as the document's own lines,
 * since no check can say which column a bare line's words belong to. Any other table stays as the model drew it and is
 * checked as one. Lines right above such a table (a lead-in, a heading) become a paragraph of their own, checked like any
 * other, so one that isn't in the documents doesn't take the table with it. Labels count for both when only one has them.
 */
export function withFlatTablesAsLines(text: string, ledger: TurnEvidenceLedger): string {
  if (!hasMarkdownTable(text)) return text;
  const parts = text.split(/(\n\s*\n)/u);
  return parts
    .map((paragraph, at) => {
      const lines = withoutTableQuote(paragraph).split("\n");
      const start = tableRanges(lines)[0]?.[0];
      if (start === undefined) return paragraph;
      const above = lines.slice(0, start).join("\n");
      // A paragraph that reads as a refusal gives no quotes, and its table is one.
      if (sentenceSignalsInsufficientEvidence(above)) return paragraph;
      const table = lines.slice(start).join("\n");
      const below = parts[at + 2] ?? "";
      const labelsBelow = withoutMarkers(below).trim() === "" ? citedMarkerIndexes(below) : [];
      const [ofTable, ofAbove] = [citedMarkerIndexes(table), citedMarkerIndexes(above)];
      const isLabelledBelow = ofTable.length === 0 && ofAbove.length === 0;
      const labels = [...new Set([ofTable, ofAbove, labelsBelow].find((found) => found.length > 0) ?? [])];
      const items = labels.flatMap((label) => ledger.byLabel.get(label) ?? []);
      const texts = items.map((item) => item.text);
      const drawn = withoutMarkers(table).trim();
      if (textSupportedByPassages(drawn, texts, previousChunkPassages(items, ledger.identities))) return paragraph;
      const copied = flatTableLines(table, texts);
      if (copied === null) return paragraph;
      const marks = labels.map((label) => `[${label}]`).join("");
      const cited = `${copied}${isLabelledBelow ? "" : marks}`;
      return above.trim() === "" ? cited : `${above}${ofAbove.length > 0 ? "" : marks}\n\n${cited}`;
    })
    .join("");
}

const SALVAGE_MAX_PARAGRAPHS = 6;

/**
 * Rebuild an invalid draft from its verbatim evidence spans. Models often
 * wrap a correctly copied sentence in a bold label, quotation marks or a
 * source attribution ("**Part one:** \"quote\" [1] — from file.md"), which
 * fails whole-paragraph validation. This keeps every span that copies a
 * current-turn evidence text exactly, labels it from the ledger, and drops
 * everything else. Returns null when no verbatim span exists.
 */
export function salvageVerbatimQuotes(
  text: string,
  ledger: TurnEvidenceLedger,
): string | null {
  if (!text || ledger.labelConflict || ledger.byLabel.size === 0) {
    return null;
  }
  const labelEntries = [...ledger.byLabel.entries()].sort((a, b) => a[0] - b[0]);
  const validated: Array<{ key: string; paragraph: string; order: number }> = [];
  let order = 0;
  for (const paragraph of text.split(/\n\s*\n/u)) {
    const stripped = withoutMarkers(paragraph).trim();
    if (!stripped) {
      continue;
    }
    // A paragraph that reads as a refusal must not donate quotes: its
    // quoted spans are narrative about the corpus, not answers.
    if (sentenceSignalsInsufficientEvidence(paragraph)) {
      continue;
    }
    // A whole "Label: value" line stays whole, under the labels it was written with: cut into sentences, "Impact:
    // Critical." would be dropped as too short. So do a flat table's lines, or rows would lose their header.
    const factLabels = [...new Set(citedMarkerIndexes(paragraph))].filter((label) => {
      const identity = ledger.byLabel.get(label);
      return (
        identity &&
        !textSupportedByPassages(stripped, [identity.text]) &&
        quotesFactLine(stripped, [identity.text], previousChunkPassages([identity], ledger.identities))
      );
    });
    if (factLabels.length > 0) {
      order += 1;
      validated.push({
        key: normalizeSupportText(stripped),
        paragraph: `${stripped}${factLabels.map((label) => `[${label}]`).join("")}`,
        order,
      });
      continue;
    }
    const candidates: string[] = [];
    for (const match of stripped.matchAll(/["“]([^"”]{10,})["”]/gu)) {
      candidates.push(match[1]);
    }
    for (const sentence of stripped.split(/(?<=[.!?])\s+/u)) {
      const trimmedSentence = sentence.trim();
      if (!trimmedSentence) {
        continue;
      }
      candidates.push(trimmedSentence);
      // Accept the after-colon remainder only when the prefix reads as a
      // short label. A long or number-bearing prefix is a claim of its own,
      // and dropping it would change the remainder's meaning.
      const colon = trimmedSentence.indexOf(":");
      if (colon >= 0 && colon < trimmedSentence.length - 1) {
        const prefix = trimmedSentence.slice(0, colon).replace(/[*"“”]+/gu, "").trim();
        if (prefix.split(/\s+/u).length <= 4 && !/\d/u.test(prefix)) {
          candidates.push(trimmedSentence.slice(colon + 1).trim());
        }
      }
    }
    for (const candidate of candidates) {
      const clean = candidate
        .replace(/^["“'‘*\s]+/u, "")
        .replace(/["”'’*\s]+$/u, "")
        .trim();
      // A piece of a table line is no sentence: quoted alone, its cells lose their columns.
      if (!clean || clean.split(/\s+/u).length < 3 || clean.includes("|")) {
        continue;
      }
      // Support requires the evidence body text: a span that matches only a
      // section heading is not a statement of the fact.
      const labels = labelEntries
        .filter(([, identity]) => textSupportedByPassages(clean, [identity.text]))
        .map(([label]) => label);
      if (labels.length === 0) {
        continue;
      }
      order += 1;
      validated.push({
        key: normalizeSupportText(clean),
        paragraph: `${clean}${labels.map((label) => `[${label}]`).join("")}`,
        order,
      });
    }
  }
  // Dedupe longest-first across the WHOLE draft so a quoted fragment in one
  // paragraph can never suppress the complete sentence that contains it in
  // another, then restore draft order for readability.
  validated.sort((a, b) => b.key.length - a.key.length);
  const kept: Array<{ key: string; paragraph: string; order: number }> = [];
  for (const entry of validated) {
    if (kept.some((existing) => existing.key.includes(entry.key) || entry.key.includes(existing.key))) {
      continue;
    }
    kept.push(entry);
    if (kept.length >= SALVAGE_MAX_PARAGRAPHS) {
      break;
    }
  }
  kept.sort((a, b) => a.order - b.order);
  return kept.length > 0 ? kept.map((entry) => entry.paragraph).join("\n\n") : null;
}

export function appendSearchHit(ledger: TurnEvidenceLedger, identity: EvidenceIdentity): string {
  const label = addIdentity(ledger, identity);
  if (label === null) {
    throw new Error("evidence identity was not recorded");
  }
  return `[${label}]`;
}

export function ingestSearchPayload(ledger: TurnEvidenceLedger, payload: unknown): void {
  if (!isRecord(payload)) {
    return;
  }
  if (payload.error) {
    ledger.searchError = true;
    return;
  }

  const hits = Array.isArray(payload.hits) ? payload.hits : [];
  const citations = Array.isArray(payload.citations) ? payload.citations : [];
  const notEnough = Boolean(payload.not_enough_evidence);

  ledger.successfulSearchCount += 1;
  const before = ledger.identities.length;

  for (const hit of hits) {
    const identity = identityFromHit(hit);
    if (identity) {
      addIdentity(ledger, identity, hitLabel(hit));
    }
  }
  for (const citation of citations) {
    const identity = identityFromCitation(citation);
    if (identity) {
      addIdentity(ledger, identity, hitLabel(citation));
    }
  }

  const added = ledger.identities.length - before;
  if (notEnough || (added === 0 && hits.length === 0 && citations.length === 0)) {
    if (ledger.identities.length === 0) {
      ledger.emptyOrInsufficient = true;
    }
  } else if (ledger.identities.length > 0) {
    ledger.emptyOrInsufficient = false;
  }
}

export function buildTurnLedger(messages: Iterable<TranscriptMessage>): TurnEvidenceLedger {
  const ledger = createLedger();
  const turnPayloads: unknown[] = [];
  for (const msg of [...messages].reverse()) {
    const role = msg.role;
    if (role === "user") {
      if (isSyntheticUserMessage(msg)) {
        continue;
      }
      break;
    }
    if (role !== "tool") {
      continue;
    }
    const name = msg.name || msg.tool_name || "";
    if (name !== SEARCH_KNOWLEDGE_TOOL) {
      continue;
    }
    turnPayloads.push(parseToolPayload(msg.content));
  }
  for (const payload of turnPayloads.reverse()) {
    ingestSearchPayload(ledger, payload);
  }
  return ledger;
}

function rewriteAssistantTranscript(
  messages: TranscriptMessage[],
  grounded: string,
  previous: string | null,
): void {
  if (messages.length === 0 || grounded === previous) {
    return;
  }

  for (let index = messages.length - 1; index >= 0; index -= 1) {
    const msg = messages[index];
    if (msg.role !== "assistant") {
      if (msg.role === "user" && !isSyntheticUserMessage(msg)) {
        break;
      }
      continue;
    }
    const content = msg.content;
    if (previous !== null && content === previous) {
      msg.content = grounded;
      return;
    }
    if (content && String(content).trim() && content !== grounded) {
      msg.content = grounded;
      return;
    }
  }
  messages.push({ role: "assistant", content: grounded });
}

export function enforceBrainGrounding(
  agent: BrainAgent,
  input: {
    finalResponse: string | null | undefined;
    messages: TranscriptMessage[];
    interrupted?: boolean;
    failed?: boolean;
    rewriteTranscript?: boolean;
  },
): string | null | undefined {
  if (!isBrainProfile(agent)) {
    return input.finalResponse;
  }
  if (!isAnswerBearing(input.finalResponse, input.interrupted === true, input.failed === true)) {
    return input.finalResponse;
  }

  const previous = input.finalResponse ?? null;
  let grounded: string;
  if (!knowledgeToolsPresent(agent)) {
    grounded = BRAIN_KNOWLEDGE_UNAVAILABLE;
  } else {
    const ledger = buildTurnLedger(input.messages);
    if (ledger.successfulSearchCount === 0) {
      grounded = ledger.searchError ? BRAIN_KNOWLEDGE_UNAVAILABLE : BRAIN_MUST_RETRIEVE;
    } else if (ledger.identities.length === 0 || ledger.emptyOrInsufficient) {
      grounded = BRAIN_NOT_ENOUGH_EVIDENCE;
    } else if (!markersValidForLedger(String(input.finalResponse), ledger)) {
      grounded = BRAIN_INVALID_CITATION;
    } else {
      grounded = String(input.finalResponse);
    }
  }

  if ((input.rewriteTranscript ?? true) && grounded !== previous) {
    rewriteAssistantTranscript(input.messages, grounded, previous);
  }
  return grounded;
}

function parseCitationLabel(value: unknown): number | null {
  if (typeof value !== "string") {
    return null;
  }
  const match = value.trim().match(/^\[(\d{1,2})\]$/);
  if (!match) {
    return null;
  }
  const n = Number.parseInt(match[1], 10);
  return Number.isInteger(n) && n >= 1 ? n : null;
}

function hitLabel(value: unknown): unknown {
  if (!isRecord(value)) {
    return undefined;
  }
  if (typeof value.label === "string") {
    return value.label;
  }
  return isRecord(value.citation) ? value.citation.label : undefined;
}

function labelForChunk(ledger: TurnEvidenceLedger, chunkId: string): number | null {
  for (const [label, identity] of ledger.byLabel) {
    if (identity.chunkId === chunkId) {
      return label;
    }
  }
  return null;
}

function nextSequentialLabel(ledger: TurnEvidenceLedger): number {
  if (ledger.byLabel.size === 0) {
    return 1;
  }
  return Math.max(...ledger.byLabel.keys()) + 1;
}

function addIdentity(
  ledger: TurnEvidenceLedger,
  identity: EvidenceIdentity,
  label?: unknown,
): number | null {
  if (!identity.chunkId) {
    return null;
  }
  const requested = parseCitationLabel(label);
  const existing = ledger.byChunkId.get(identity.chunkId);
  if (existing) {
    if (!existing.text && identity.text) {
      existing.text = identity.text;
      existing.section = identity.section;
    }
    const current = labelForChunk(ledger, identity.chunkId);
    if (requested !== null) {
      const occupant = ledger.byLabel.get(requested);
      if (occupant && occupant.chunkId !== identity.chunkId) {
        ledger.labelConflict = true;
      }
      if (current !== null && current !== requested) {
        ledger.labelConflict = true;
      }
    }
    return current;
  }
  if (requested !== null) {
    const occupant = ledger.byLabel.get(requested);
    if (occupant && occupant.chunkId !== identity.chunkId) {
      ledger.labelConflict = true;
      return null;
    }
  }
  const assigned = requested ?? nextSequentialLabel(ledger);
  ledger.byChunkId.set(identity.chunkId, identity);
  ledger.identities.push(identity);
  ledger.byLabel.set(assigned, identity);
  return assigned;
}

function identityFromHit(hit: unknown): EvidenceIdentity | null {
  if (!isRecord(hit)) {
    return null;
  }
  let chunkId = hit.chunk_id;
  if (typeof chunkId !== "string" || !chunkId.trim()) {
    chunkId = isRecord(hit.citation) ? hit.citation.chunk_id : undefined;
  }
  if (typeof chunkId !== "string" || !chunkId.trim()) {
    return null;
  }
  const citation = isRecord(hit.citation) ? hit.citation : {};
  let documentId = typeof citation.document_id === "string" ? citation.document_id : "";
  const version =
    typeof citation.version === "string" && citation.version.trim() ? citation.version : null;
  if (!documentId && typeof hit.document_id === "string") {
    documentId = hit.document_id;
  }
  return {
    chunkId: chunkId.trim(),
    documentId,
    version,
    section:
      typeof citation.section_heading === "string" ? citation.section_heading : "",
    text: typeof hit.content === "string" ? hit.content : "",
  };
}

function identityFromCitation(citation: unknown): EvidenceIdentity | null {
  if (!isRecord(citation)) {
    return null;
  }
  const chunkId = citation.chunk_id;
  if (typeof chunkId !== "string" || !chunkId.trim()) {
    return null;
  }
  return {
    chunkId: chunkId.trim(),
    documentId: typeof citation.document_id === "string" ? citation.document_id : "",
    version:
      typeof citation.version === "string" && citation.version.trim() ? citation.version : null,
    section:
      typeof citation.section_heading === "string" ? citation.section_heading : "",
    text: "",
  };
}

function parseToolPayload(content: unknown): unknown {
  if (content === null || content === undefined) {
    return null;
  }
  if (typeof content === "object") {
    return content;
  }
  if (typeof content !== "string") {
    return null;
  }
  const text = content.trim();
  if (!text) {
    return null;
  }
  try {
    return JSON.parse(text) as unknown;
  } catch {
    return null;
  }
}

function isSyntheticUserMessage(msg: TranscriptMessage): boolean {
  if (SYNTHETIC_USER_FLAGS.some((flag) => Boolean(msg[flag]))) {
    return true;
  }
  const content = msg.content;
  if (typeof content === "string" && content.toLowerCase().includes("incomplete") && content.startsWith("[")) {
    return content.startsWith("[System:") || content.includes("Continue now");
  }
  return false;
}

function isAnswerBearing(
  finalResponse: string | null | undefined,
  interrupted: boolean,
  failed: boolean,
): boolean {
  if (interrupted || failed || finalResponse === null || finalResponse === undefined) {
    return false;
  }
  const text = String(finalResponse).trim();
  if (!text || text === "(empty)") {
    return false;
  }
  return !HOST_STRINGS.has(text);
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}
