// View-model types for the admin Sources and People screens.
// Components are presentational; pages map Brain responses into these shapes.

import { departmentLabel } from "../labels";
import { ACCESS_DEPARTMENTS, type ReadRole } from "./people";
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
      documents: number;
      failed: number;
    }
  | { state: "checks_passed"; id: string; summary: string }
  /** `canRerun`: the checks failed on the search index lagging and can run again without rebuilding. */
  | { state: "checks_failed"; id: string; summary: string; canRerun: boolean }
  | { state: "paused"; id: string; summary: string };

export type SourceRowView = {
  id: string;
  /** Null for a private-owner document: the title is never shown to an admin. */
  title: string | null;
  fileName: string | null;
  /** Human-readable failure line, shown in place of the file name. */
  errorMessage: string | null;
  department: string;
  readers: string;
  chunks: number | null;
  updatedLabel: string;
  status: SourceStatus;
  /** The current readers, when an admin can remove the document or change its readers through the draft. */
  changeableReaders: UploadReaders | null;
  /** What the open draft does to this document, said plainly. */
  pendingLabel: string | null;
};

/** A past generation in the Sources history: no ids, only what a person tells generations apart by. */
export type PastGenerationView = {
  id: string;
  /** "Live 3 Dec 2026 to 9 Dec 2026", or "Replaced 9 Dec 2026" when when it went live wasn't recorded. */
  liveLabel: string;
  documents: number;
  chunks: number;
  promotedBy: string | null;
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

/** Department chips, from the one access vocabulary (contracts/people). */
export const UPLOAD_DEPARTMENTS: readonly string[] = ACCESS_DEPARTMENTS.map(departmentLabel);

export const UPLOAD_ROLES = [
  "Managers",
  "Directors",
  "HR managers",
  "Finance managers",
  "Support managers",
  "Sales managers",
] as const;

/** Wire names for the role chips, from the one access vocabulary (contracts/people). */
const ROLE_WIRE: Record<string, ReadRole> = {
  Managers: "manager",
  Directors: "director",
  "HR managers": "hr_manager",
  "Finance managers": "finance_manager",
  "Support managers": "support_manager",
  "Sales managers": "sales_manager",
};

function wireName(scope: "departments" | "roles", label: string): string {
  return scope === "departments" ? label.toLowerCase() : (ROLE_WIRE[label] ?? label.toLowerCase().replace(/ /g, "_"));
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

/** The inverse of `readersFor`, for showing stored readers as the chips an admin picked. */
export function groupsFor(readers: UploadReaders): { scope: UploadScope; groups: string[] } {
  if (readers.kind === "everyone") {
    return { scope: "everyone", groups: [] };
  }
  const labels: readonly string[] = readers.kind === "departments" ? UPLOAD_DEPARTMENTS : UPLOAD_ROLES;
  return { scope: readers.kind, groups: labels.filter((label) => readers.names.includes(wireName(readers.kind, label))) };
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
      expiresLabel: string;
      /** A new link that replaced an older one. */
      replaced?: boolean;
    };
