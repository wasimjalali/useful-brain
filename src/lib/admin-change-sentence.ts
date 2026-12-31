import type { AdminChange, ChangeDetails, ChangedDocuments, DraftContents } from "./contracts/admin-changes";
import { CHAT_FILES_NAME } from "./contracts/chat-files";
import { CONNECTED_APPS_NAME } from "./contracts/connected-apps";
import { isReadRole, READ_ROLE_NAMES } from "./contracts/people";
import type { UploadReaders } from "./contracts/sources";
import { departmentLabel, roleLabel } from "./labels";

/** What an admin turns on and off. Other connectors are revoked and restored. */
const isSwitched = (name: string | null | undefined) => name === CONNECTED_APPS_NAME || name === CHAT_FILES_NAME;

/** "A", "A and B", "A, B and C". */
function list(items: string[]): string {
  return items.length <= 1 ? items.join("") : `${items.slice(0, -1).join(", ")} and ${items[items.length - 1]}`;
}

const count = (n: number, one: string, many: string) => (n === 1 ? one : `${n} ${many}`);

/** The names this admin may see, then how many more there are. */
function named({ total, names }: ChangedDocuments): string {
  const more = total - names.length;
  return list(more > 0 ? [...names, `${more} more`] : names);
}

function readersPhrase(readers: UploadReaders): string {
  if (readers.kind === "everyone") return "everyone";
  return list(readers.names.map(readers.kind === "roles" ? roleLabel : departmentLabel));
}

function accessPhrase({ roles, departments }: NonNullable<ChangeDetails["access"]>): string {
  const role = list(roles.map((name) => (isReadRole(name) ? READ_ROLE_NAMES[name] : roleLabel(name))));
  const department = list(departments.map(departmentLabel));
  if (role && department) return `${role} in ${department}`;
  if (role) return `${role}, with no department`;
  return department ? `${department}, with no role` : "nothing";
}

/** ": 1 changed, 1 removed (Leave policy and 1 more)", or nothing when what the draft held isn't known. */
function contents(draft: DraftContents | undefined): string {
  if (!draft) return "";
  const counts = (["added", "changed", "removed"] as const).flatMap((kind) => (draft[kind] > 0 ? [`${draft[kind]} ${kind}`] : []));
  return `: ${counts.join(", ")}${draft.names.length > 0 ? ` (${named(draft)})` : ""}`;
}

function uploaded(files: ChangedDocuments | undefined): string {
  if (!files) return "uploaded documents";
  if (files.total === 1) return `uploaded ${files.names[0] ?? "a document"}`;
  return `uploaded ${files.total} documents${files.names.length > 0 ? `: ${named(files)}` : ""}`;
}

function documentEdit(target: string, { readers, dates }: ChangeDetails): string {
  const who = readers ? `changed who can read ${target} to ${readersPhrase(readers)}` : null;
  if (who && dates) return `${who}, and its dates, in a draft`;
  if (who) return `${who}, in a draft`;
  return dates ? `changed the dates of ${target} in a draft` : `changed who can read ${target}, in a draft`;
}

function renamed(names: ChangeDetails["workspace"]): string {
  const parts = [
    ...(names?.companyName ? [`the company to ${names.companyName}`] : []),
    ...(names?.productName ? [`the product to ${names.productName}`] : []),
  ];
  return parts.length > 0 ? `renamed ${list(parts)}` : "saved the workspace names";
}

function githubEdit({ github, readers }: ChangeDetails): string {
  const parts = [
    ...(github?.repository ? [`the repository to ${github.repository}`] : []),
    ...(github?.branch ? [`the branch to ${github.branch}`] : []),
    ...(github?.pathPrefix === undefined ? [] : [`the path to ${github.pathPrefix || "the whole repository"}`]),
    ...(readers ? [`who can read it to ${readersPhrase(readers)}`] : []),
  ];
  return parts.length > 0 ? `changed GitHub: ${list(parts)}` : "saved the GitHub settings";
}

/** What was done, to follow the admin's name. `target` is null for whatever is gone or not theirs to read. */
const ACTIONS: Record<string, (target: string | null, details: ChangeDetails) => string> = {
  "person.role": (person, { role }) => `changed ${person ? `${person}'s` : "someone's"} role${role ? ` to ${role}` : ""}`,
  "person.access": (person, { access }) =>
    `changed ${person ? `${person}'s` : "someone's"} access${access ? ` to ${accessPhrase(access)}` : ""}`,
  "person.remove": (person) => `removed ${person ?? "someone"}`,
  "person.erase": () => "erased a removed person's data",
  "person.reenable": (person) => `let ${person ?? "someone"} sign in again`,
  "person.reset_link": (person) => `made a password reset link for ${person ?? "someone"}`,
  "invite.first_admin": (email) => `made the first admin's link for ${email ?? "someone"}`,
  "invite.create": (email, { access }) => `invited ${email ?? "someone"}${access ? ` as ${accessPhrase(access)}` : ""}`,
  "invite.revoke": (email) => `revoked the invite for ${email ?? "someone"}`,
  "invite.renew": (email) => `made a new invite link for ${email ?? "someone"}`,

  "upload.create": (_target, { files }) => uploaded(files),
  "document.remove": (title) => `deleted ${title ?? "a document"} in a draft`,
  "document.readers": (title, details) => documentEdit(title ?? "a document", details),
  "document_request.resolve": (_target, { requests = 1, outcome }) => {
    const what = count(requests, "a document request", "document requests");
    if (outcome === "answered") return `marked ${what} as answered`;
    return outcome === "declined" ? `declined ${what}` : `closed ${what}`;
  },
  "question.dismiss": () => "dismissed a question in To fix",
  "question.fixed": () => "marked a question in To fix as fixed",
  "conflict.dismiss": () => "marked two passages as not a conflict",
  "draft.reindex": () => "started a re-index",
  "draft.recheck": () => "ran a draft's checks again",
  "draft.discard": (_target, { draft, folder }) => `discarded a draft${folder ? ` from ${folder}` : ""}${contents(draft)}`,
  "generation.promote": (_target, { draft, folder }) => `promoted a draft${folder ? ` from ${folder}` : ""}${contents(draft)}`,
  "generation.rollback": () => "rolled back to a past generation",

  "workspace.rename": (_target, { workspace }) => renamed(workspace),
  "workspace.chat_retention": (_target, { keepChats }) => {
    if (keepChats === undefined) return "changed how long chats are kept";
    return keepChats === null
      ? "set chats to be kept until someone deletes them"
      : `set chats to be deleted ${keepChats} months after their last message`;
  },
  "connector.revoke": (connector) => `${isSwitched(connector) ? "turned off" : "revoked"} ${connector ?? "a connector"}`,
  "connector.restore": (connector) => `${isSwitched(connector) ? "turned on" : "restored"} ${connector ?? "a connector"}`,
  "github.connect": (repository) => `connected GitHub${repository ? ` to ${repository}` : ""}`,
  "github.edit": (_target, details) => githubEdit(details),
  "github.token": (repository) => `replaced the GitHub token${repository ? ` for ${repository}` : ""}`,
  "github.disconnect": (repository) => `disconnected GitHub${repository ? ` from ${repository}` : ""}`,

  "drive.connect": (folder) => `connected ${driveFolder(folder)}`,
  "drive.readers": (folder, { readers }) =>
    `changed who can read ${driveFolder(folder)}${readers ? ` to ${readersPhrase(readers)}` : ""}`,
  "drive.auto_publish_on": (folder) => `turned on publishing by itself for ${driveFolder(folder)}`,
  "drive.auto_publish_off": (folder) => `turned off publishing by itself for ${driveFolder(folder)}`,
  "drive.pause": (folder) => `paused ${driveFolder(folder)}`,
  "drive.resume": (folder) => `resumed ${driveFolder(folder)}`,
  "drive.disconnect": (folder) => `disconnected ${driveFolder(folder)}`,
};

function driveFolder(name: string | null): string {
  return name ? `the Drive folder ${name}` : "a Drive folder";
}

/** One admin change as Activity says it. An action this doesn't know still reads as a sentence. */
export function adminChangeSentence({ actor, action, target, details }: Omit<AdminChange, "id" | "at">): string {
  const who = actor ?? "An admin";
  // Nobody clicked: the sync published, on the word of the admin who turned that on.
  if (action === "generation.auto_promote") {
    return `Drive sync published changes${details.folder ? ` from ${details.folder}` : ""}${contents(details.draft)}. ${who} turned this on.`;
  }
  // Nobody is signed in when a link is used, so it only says whose link it was.
  if (action === "person.reset_used") {
    return `The password reset link ${actor ?? "an admin"} made for ${target ?? "someone"} was used`;
  }
  const said = Object.hasOwn(ACTIONS, action) ? ACTIONS[action](target, details) : "made a change this page can't describe yet";
  return `${who} ${said}`;
}
