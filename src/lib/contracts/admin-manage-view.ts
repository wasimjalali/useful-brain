// View-model types for the admin Sources and People screens.
// Components are presentational; pages map Brain responses into these shapes.

import { departmentLabel, roleLabel } from "../labels";
import { ACCESS_DEPARTMENTS, DOCUMENT_READER_ROLES } from "./people";
import type { DocumentDates } from "./library";
import { UPLOAD_EXTENSIONS, type UploadReaders, type UploadStage } from "./sources";

export type SourceStatus = "active" | "draft" | "failed";

export type ActiveGenerationView = {
  id: string;
  promotedLabel: string;
  documents: number;
  chunks: number;
  retrieval: string;
};

export type DraftGenerationView =
  | {
      state: "building";
      id: string;
      /** Which kind of draft this is: an upload's or a re-index's. */
      label: "Draft" | "Re-index draft";
      embeddedChunks: number;
      totalChunks: number;
      /** How far it is and what it changes. */
      summary: string;
    }
  /** Embedded and now being checked: nothing to promote until the checks finish. */
  | { state: "checking"; id: string; summary: string; slow?: true }
  /** `warning`: something the checks noticed that doesn't stop it going live. */
  | { state: "checks_passed"; id: string; summary: string; warning?: string }
  /** `canRerun`: the checks failed because search wasn't ready and can run again without rebuilding. */
  | { state: "checks_failed"; id: string; summary: string; canRerun: boolean }
  | { state: "paused"; id: string; summary: string };

export type SourceRowView = {
  id: string;
  /** Null for a private-owner document: the title is never shown to an admin. */
  title: string | null;
  fileName: string | null;
  /** A synced file's original in Google Drive, only when it's a link to Google Drive. */
  originalUrl?: string;
  /** Human-readable failure line, shown in place of the file name. */
  errorMessage: string | null;
  department: string;
  readers: string;
  chunks: number | null;
  updatedLabel: string;
  status: SourceStatus;
  /** A draft file whose text can be opened. */
  draftReady?: boolean;
  /** The current readers, when an admin can remove the document or edit its readers and dates through the draft. */
  changeableReaders: UploadReaders | null;
  dates: DocumentDates;
  /** Past its Review by date. */
  reviewOverdue: boolean;
  /** What the open draft does to this document, said plainly. */
  pendingLabel: string | null;
};

/** A past generation in the Sources history: no ids, only what a person tells generations apart by. */
export type PastGenerationView = {
  id: string;
  /** "Live 3 Dec 2026 to 9 Dec 2026", or "Replaced 9 Dec 2026" when when it went live wasn't recorded. */
  liveLabel: string;
  /** Its documents were deleted to save space, so there's nothing to roll back to. */
  emptied: boolean;
  documents: number;
  chunks: number;
  promotedBy: string | null;
  /** What rolling back to it undoes: deleted documents return and changed readers revert. */
  comesBack: number;
  readersChanged: number;
};

export type HistoryEntryView = {
  id: string;
  /** "Upload draft", "Re-index" or the repository a sync read. */
  title: string;
  dateLabel: string;
  outcome: string;
  tone: "success" | "neutral" | "danger";
  /** Why it failed, in plain words, when it did. */
  detail: string | null;
  /** The closed code behind `detail`, for an admin to look up. */
  code: string | null;
};

export type SourceFilter = "all" | SourceStatus;

export type SourceCounts = Record<SourceFilter, number>;

/** The wire union itself, so a new stage reaches the stage labels. */
export type { UploadStage };

export type UploadFileView = {
  id: string;
  name: string;
  sizeLabel: string;
  stage: UploadStage;
  /** True while the file's bytes are still on their way to the server. */
  uploading?: boolean;
  error?: string;
  /** Who can read this file, fixed when its upload started. */
  readers?: string;
  /** Replaces the stage text, for example when polling stopped. */
  note?: string;
};

export type UploadScope = "everyone" | "departments" | "roles";

type GroupScope = "departments" | "roles";

/** Every reader chip with its wire name, from the one access vocabulary (contracts/people). */
const CHIPS: Record<GroupScope, readonly { name: string; label: string }[]> = {
  departments: ACCESS_DEPARTMENTS.map((name) => ({ name, label: departmentLabel(name) })),
  // Every role Brain accepts as a document reader, named as a group ("IT admins").
  roles: DOCUMENT_READER_ROLES.map((name) => ({ name, label: roleLabel(name) })),
};

export const UPLOAD_DEPARTMENTS: readonly string[] = CHIPS.departments.map((chip) => chip.label);
export const UPLOAD_ROLES: readonly string[] = CHIPS.roles.map((chip) => chip.label);

function wireName(scope: GroupScope, label: string): string {
  const chip = CHIPS[scope].find((item) => item.label === label);
  if (!chip) {
    throw new Error(`No ${scope} chip is labelled "${label}".`);
  }
  return chip.name;
}

function chipLabel(scope: GroupScope, name: string): string {
  const chip = CHIPS[scope].find((item) => item.name === name);
  if (!chip) {
    // Brain checks every reader it stores against the same vocabulary, and the seed-readers test checks the seeds that
    // skip Brain, so this is a contract break, not data.
    throw new Error(`Stored ${scope} reader "${name}" is not in the access vocabulary.`);
  }
  return chip.label;
}

/** Null while the choice is incomplete: nothing is stored until someone can read it. */
export function readersFor(scope: UploadScope, groups: string[]): UploadReaders | null {
  if (scope === "everyone") {
    return { kind: "everyone" };
  }
  if (groups.length === 0) {
    return null;
  }
  return { kind: scope, names: groups.map((group) => wireName(scope, group)) };
}

/**
 * The inverse of `readersFor`, for showing stored readers as the chips an admin picked. Every stored name
 * becomes a chip, so saving the dialog unchanged never drops a reader.
 */
export function groupsFor(readers: UploadReaders): { scope: UploadScope; groups: string[] } {
  if (readers.kind === "everyone") {
    return { scope: "everyone", groups: [] };
  }
  return { scope: readers.kind, groups: readers.names.map((name) => chipLabel(readers.kind, name)) };
}

/** The file input's accept list: the upload extensions with their dot. */
export const UPLOAD_ACCEPTED_EXTENSIONS = UPLOAD_EXTENSIONS.map((extension) => `.${extension}`);

export type PersonRowView = {
  id: string;
  name: string;
  email: string;
  role: "Admin" | "Member";
  /** Every department as people read them ("Engineering, Support"), or "None". */
  department: string;
  readableCount: number;
  lastActiveLabel: string;
  /** Wire read roles and departments, for Edit access. */
  roles: string[];
  departments: string[];
  /** Removed: can't sign in until re-enabled. */
  removed: boolean;
  /** The signed-in admin's own row: no role change and no Remove. */
  self: boolean;
};

/** An open invite, shown as an Invited row. */
export type InvitedRowView = {
  id: string;
  email: string;
  /** The read role as people read it ("Standard", "Manager"). */
  role: string;
  department: string;
  expiresLabel: string;
  /** Under two days left: a new link may be needed. */
  expiresSoon: boolean;
  createdBy: string;
};

export type GroupRowView = {
  id: string;
  name: string;
  type: "Built in" | "Department" | "Role";
  people: number;
  addsDocuments: string;
  rule: string;
};

export type PeopleTab = "people" | "groups";

export type PeopleFilter = "all" | "admins";

export type InviteInput = {
  email: string;
  /** A read role from the access vocabulary. Never admin. */
  role: string;
  department: string;
};

export type InviteState =
  | { status: "form"; error?: string; fieldErrors?: { email?: string } }
  | { status: "submitting" }
  | {
      status: "done";
      link: string;
      /** How long it works. */
      note: string;
    };
