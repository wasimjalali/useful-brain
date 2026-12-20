import { departmentLabel, roleLabel } from "@/lib/labels";
import type {
  GroupRowView,
  InvitedRowView,
  InviteState,
  PersonRowView,
} from "@/lib/contracts/admin-manage-view";
import {
  isReadRole,
  READ_ROLE_NAMES,
  type GroupView,
  type InviteReason,
  type OpenInviteView,
  type PersonView,
} from "@/lib/contracts/people";

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

function formatDate(ms: number): string {
  const date = new Date(ms);
  return `${date.getUTCDate()} ${MONTHS[date.getUTCMonth()]} ${date.getUTCFullYear()}`;
}

function lastActiveLabel(lastActive: number | null, now: number): string {
  if (lastActive === null) {
    return "Never";
  }
  const minutes = Math.floor((now - lastActive) / 60_000);
  if (minutes < 2) return "Just now";
  if (minutes < 60) return `${minutes} min ago`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `${hours} h ago`;
  return formatDate(lastActive);
}

/** A read role as people read it; an id outside the vocabulary shows as stored. */
export function readRoleName(role: string): string {
  return isReadRole(role) ? READ_ROLE_NAMES[role] : role;
}

export function mapPeople(people: PersonView[], now = Date.now()): PersonRowView[] {
  return people.map((person) => ({
    id: person.id,
    name: person.name,
    email: person.email,
    role: person.role === "admin" ? "Admin" : "Member",
    department: person.departments.length > 0 ? person.departments.map(departmentLabel).join(", ") : "None",
    readableCount: person.readableDocuments,
    lastActiveLabel: lastActiveLabel(person.lastActive, now),
    roles: person.roles,
    departments: person.departments,
    removed: person.removedAt !== null,
    self: person.self,
  }));
}

export function mapInvites(invites: OpenInviteView[]): InvitedRowView[] {
  return invites.map((invite) => ({
    id: invite.id,
    email: invite.email,
    role: readRoleName(invite.role),
    department: departmentLabel(invite.department),
    expiresLabel: expiresLabel(invite.expiresAt),
    createdBy: invite.createdBy,
  }));
}

export function filterInvites(invites: InvitedRowView[], query: string): InvitedRowView[] {
  const needle = query.trim().toLowerCase();
  return needle ? invites.filter((invite) => invite.email.toLowerCase().includes(needle)) : invites;
}

/** "Priya Shah" as "Priya", for confirmation text. */
export function firstName(name: string): string {
  return name.trim().split(/\s+/)[0] || name;
}

const GROUP_TYPES: Record<GroupView["type"], GroupRowView["type"]> = {
  built_in: "Built in",
  department: "Department",
  role: "Role",
};

/** Brain names department and role groups by their wire ids ("hr", "it_admin"); people read the labels. */
function groupName(group: GroupView): string {
  if (group.type === "department") return departmentLabel(group.name);
  if (group.type === "role") return roleLabel(group.name);
  return group.name;
}

export function mapGroups(groups: GroupView[]): GroupRowView[] {
  return groups.map((group) => ({
    id: group.id,
    name: groupName(group),
    type: GROUP_TYPES[group.type],
    people: group.people,
    addsDocuments:
      group.addsDocuments === 0
        ? "None"
        : `+${group.addsDocuments} ${group.addsDocuments === 1 ? "document" : "documents"}`,
    rule: group.rule,
  }));
}

export function filterPeople(people: PersonRowView[], query: string): PersonRowView[] {
  const needle = query.trim().toLowerCase();
  if (!needle) {
    return people;
  }
  return people.filter(
    (person) =>
      person.name.toLowerCase().includes(needle) || person.email.toLowerCase().includes(needle),
  );
}

export function filterGroups(groups: GroupRowView[], query: string): GroupRowView[] {
  const needle = query.trim().toLowerCase();
  return needle ? groups.filter((group) => group.name.toLowerCase().includes(needle)) : groups;
}

export function absoluteInviteLink(origin: string, path: string): string {
  return `${origin}${path}`;
}

export function expiresLabel(expiresAt: number): string {
  return `Expires ${formatDate(expiresAt)}`;
}

/** Maps a Brain invite error reason to dialog state. Anything else stays generic. */
export function inviteFailure(reason: InviteReason | undefined): Extract<InviteState, { status: "form" }> {
  switch (reason) {
    case "invalid_email":
      return { status: "form", fieldErrors: { email: "Enter a valid email address" } };
    case "account_exists":
      return { status: "form", fieldErrors: { email: "That email already has an account" } };
    case "invite_open":
      return { status: "form", fieldErrors: { email: "An invite is already open for that email" } };
    default:
      return { status: "form", error: "Couldn't create the invite." };
  }
}
