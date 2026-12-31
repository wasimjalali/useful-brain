/**
 * The one access vocabulary: every department and read role a person or a document
 * can hold. People, invites, uploads and the loopback operator all read these lists.
 */
export const ACCESS_DEPARTMENTS = [
  "engineering",
  "executive",
  "finance",
  "hr",
  "legal",
  "operations",
  "sales",
  "support",
] as const;

/** Read roles a person can hold. `admin` is deliberately absent: it grants no read rights and isn't granted by invite (D11). */
export const ACCESS_ROLES = [
  "standard",
  "manager",
  "director",
  "hr_manager",
  "finance_manager",
  "sales_manager",
  "support_manager",
  "executive",
  "it_admin",
] as const;

export type Department = (typeof ACCESS_DEPARTMENTS)[number];
export type ReadRole = (typeof ACCESS_ROLES)[number];

/** Roles a document can be limited to. Everyone holds `standard`, so it never limits a document. */
export const DOCUMENT_READER_ROLES = ACCESS_ROLES.filter((role) => role !== "standard");

/** One person's read role as the People screen names it. */
export const READ_ROLE_NAMES: Record<ReadRole, string> = {
  standard: "Standard",
  manager: "Manager",
  director: "Director",
  hr_manager: "HR manager",
  finance_manager: "Finance manager",
  sales_manager: "Sales manager",
  support_manager: "Support manager",
  executive: "Executive",
  it_admin: "IT admin",
};

export function isDepartment(value: unknown): value is Department {
  return typeof value === "string" && (ACCESS_DEPARTMENTS as readonly string[]).includes(value);
}

export function isReadRole(value: unknown): value is ReadRole {
  return typeof value === "string" && (ACCESS_ROLES as readonly string[]).includes(value);
}

export const INVITE_TTL_MS = 7 * 24 * 60 * 60 * 1000;
/** What a dialog says about it. A length, not a date, which would be a day off in some time zones. */
export const INVITE_WORKS = "Works once, for 7 days.";
/** A reset link and the first admin's link: whoever holds one gets an account that matters more, so they live a day. */
export const SHORT_LINK_TTL_MS = 24 * 60 * 60 * 1000;
export const SHORT_LINK_WORKS = "Works once, for 24 hours.";
/** One page of `GET /admin/people`. */
export const PEOPLE_PAGE_SIZE = 50;
export const PEOPLE_QUERY_MAX = 100;
export const OPEN_INVITES_CAP = 200;

export type PersonView = {
  id: string;
  name: string;
  email: string;
  role: "admin" | "member";
  /** Read roles, sorted. Never `admin`. */
  roles: string[];
  /** Every department, sorted. */
  departments: string[];
  readableDocuments: number;
  lastActive: number | null;
  /** When the person was removed. They can't sign in until re-enabled; their grants stay. */
  removedAt: number | null;
  /** The signed-in admin's own row: it offers no role change or Remove. */
  self: boolean;
};

/** `GET /admin/people?q=&offset=&role=admin` (admin only): one page of the people matching `q`, everyone when it's empty. `role=admin` keeps the admins who can sign in. */
export type PeopleResponse = {
  people: PersonView[];
  /** Everyone matching the search, on every page. */
  matched: number;
  /** Everyone the list could show, removed people included. */
  total: number;
  /** People who can sign in: removed people left out. */
  enabledTotal: number;
  /** The admins among them, whatever the search. */
  adminTotal: number;
  /** What a person's `readableDocuments` is out of: neither holds a private document. */
  activeDocuments: number;
};

/** `GET /admin/people/count` (admin only): the head counts and the corpus total alone, for pages that need no list. */
export type PeopleCountResponse = Pick<PeopleResponse, "total" | "enabledTotal"> & {
  /** What the signed-in admin's own readable count is out of: the shared documents and their own private ones. */
  activeDocuments: number;
  /** The active documents no connector synced: the built-in library and what admins uploaded. */
  uploadedDocuments: number;
};

export type GroupView = {
  id: string;
  name: string;
  type: "built_in" | "department" | "role";
  people: number;
  addsDocuments: number;
  rule: string;
};

export type GroupsResponse = { groups: GroupView[] };

export type CreateInviteRequest = { email: string; role: string; department: string };
export type CreateInviteResponse = { url: string; expiresAt: number };

/** An invite nobody has accepted yet and that hasn't expired. */
export type OpenInviteView = {
  id: string;
  email: string;
  role: string;
  department: string;
  expiresAt: number;
  createdAt: number;
  /** The inviting admin's name, or their sign-in subject. */
  createdBy: string;
};

export type OpenInvitesResponse = { invites: OpenInviteView[] };

/** Stable reason on a rejected invite; the dialog maps on this, never on message text. */
export const INVITE_REASONS = [
  "invalid_email",
  "invalid_role",
  "invalid_department",
  "account_exists",
  "invite_open",
] as const;
export type InviteReason = (typeof INVITE_REASONS)[number];

export type CreateInviteResult =
  | { ok: true; data: CreateInviteResponse }
  | {
      ok: false;
      error: { code: string; message: string; retryable: boolean; reason?: InviteReason };
    };

export type SetRoleRequest = { role: "admin" | "member" };
export type SetAccessRequest = { roles: string[]; departments: string[] };

/** What an erased person is called wherever a record of theirs has to stay (decision 0033). */
export const REMOVED_PERSON = "Removed person";

/** A refused People change (409), so the screen can say why. */
export const PEOPLE_CHANGE_REASONS = [
  "last_admin",
  "self",
  "removed",
  "not_removed",
  "own_password",
  "invite_closed",
] as const;
export type PeopleChangeReason = (typeof PEOPLE_CHANGE_REASONS)[number];

/** `changed` is false when the person already had what was asked: nothing was written. */
export type PeopleChangeResponse = {
  changed: boolean;
  /** For an erase only: false while chats are left, which go in the next minutes. */
  finished?: boolean;
};

export type PeopleChangeResult =
  | ({ ok: true } & PeopleChangeResponse)
  | { ok: false; error: { code: string; message: string; reason?: PeopleChangeReason } };

/** A link shown once: a new invite link or a password reset link. */
export type NewLinkResult =
  | { ok: true; data: CreateInviteResponse }
  | { ok: false; error: { code: string; message: string; reason?: PeopleChangeReason } };
