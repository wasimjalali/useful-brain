import { describe, expect, it } from "vitest";

import { adminChangeSentence } from "./admin-change-sentence";
import type { ChangeDetails } from "./contracts/admin-changes";

const say = (action: string, target: string | null = null, details: ChangeDetails = {}, actor: string | null = "Wasim") =>
  adminChangeSentence({ actor, action, target, details });

const FOLDER = "HR policies";
const HR = { kind: "departments" as const, names: ["hr"] };

describe("adminChangeSentence", () => {
  it.each<[string, string | null, ChangeDetails, string]>([
    ["person.role", "Priya", { role: "admin" }, "Wasim changed Priya's role to admin"],
    ["person.access", "Priya", { access: { roles: ["manager", "standard"], departments: ["hr", "legal"] } }, "Wasim changed Priya's access to Manager and Standard in HR and Legal"],
    ["person.access", "Priya", { access: { roles: ["manager"], departments: [] } }, "Wasim changed Priya's access to Manager, with no department"],
    ["person.access", "Priya", { access: { roles: [], departments: ["hr"] } }, "Wasim changed Priya's access to HR, with no role"],
    ["person.access", "Priya", { access: { roles: [], departments: [] } }, "Wasim changed Priya's access to nothing"],
    ["person.remove", "Priya", {}, "Wasim removed Priya"],
    ["person.reenable", "Priya", {}, "Wasim let Priya sign in again"],
    ["person.reset_link", "Priya", {}, "Wasim made a password reset link for Priya"],
    ["person.reset_used", "Priya", {}, "A password reset link for Priya was used. Wasim made it."],
    ["person.reset_used", null, {}, "A password reset link for someone was used. Wasim made it."],
    ["invite.first_admin", "ana@brightwell.example", {}, "Wasim made the first admin's link for ana@brightwell.example"],
    ["person.role", null, { role: "member" }, "Wasim changed someone's role to member"],
    ["invite.create", "lee@brightwell.example", { access: { roles: ["standard"], departments: ["sales"] } }, "Wasim invited lee@brightwell.example as Standard in Sales"],
    ["invite.revoke", "lee@brightwell.example", {}, "Wasim revoked the invite for lee@brightwell.example"],
    ["invite.create", null, { access: { roles: ["standard"], departments: ["sales"] } }, "Wasim invited someone as Standard in Sales"],
    ["invite.renew", "lee@brightwell.example", {}, "Wasim made a new invite link for lee@brightwell.example"],

    ["upload.create", null, { files: { total: 1, names: ["Leave policy"] } }, "Wasim uploaded Leave policy"],
    ["upload.create", null, { files: { total: 1, names: [] } }, "Wasim uploaded a document"],
    ["upload.create", null, { files: { total: 2, names: ["Leave policy", "Travel"] } }, "Wasim uploaded 2 documents: Leave policy and Travel"],
    ["upload.create", null, { files: { total: 7, names: ["A", "B", "C"] } }, "Wasim uploaded 7 documents: A, B, C and 4 more"],
    ["upload.create", null, { files: { total: 2, names: [] } }, "Wasim uploaded 2 documents"],
    ["document.remove", "Leave policy", {}, "Wasim deleted Leave policy in a draft"],
    ["document.remove", null, {}, "Wasim deleted a document in a draft"],
    ["document.readers", "Leave policy", { readers: HR }, "Wasim changed who can read Leave policy to HR, in a draft"],
    ["document.readers", null, { readers: { kind: "roles", names: ["hr_manager"] }, dates: true }, "Wasim changed who can read a document to HR managers, and its dates, in a draft"],
    ["document.readers", "Leave policy", { dates: true }, "Wasim changed the dates of Leave policy in a draft"],
    ["document_request.resolve", null, { requests: 1, outcome: "answered" }, "Wasim marked a document request as answered"],
    ["document_request.resolve", null, { requests: 3, outcome: "declined" }, "Wasim declined 3 document requests"],
    ["question.dismiss", null, {}, "Wasim dismissed a question in To fix"],
    ["question.fixed", null, {}, "Wasim marked a question in To fix as fixed"],
    ["conflict.dismiss", null, {}, "Wasim marked two passages as not a conflict"],
    ["draft.reindex", null, {}, "Wasim started a re-index"],
    ["draft.recheck", null, {}, "Wasim ran a draft's checks again"],
    ["draft.discard", null, {}, "Wasim discarded a draft"],
    ["generation.promote", null, {}, "Wasim promoted a draft"],
    ["generation.promote", null, { folder: FOLDER, draft: { total: 2, added: 0, changed: 1, removed: 1, names: ["Leave policy"] } }, "Wasim promoted a draft from HR policies: 1 changed, 1 removed (Leave policy and 1 more)"],
    ["draft.discard", null, { draft: { total: 2, added: 2, changed: 0, removed: 0, names: [] } }, "Wasim discarded a draft: 2 added"],
    ["generation.rollback", null, {}, "Wasim rolled back to a past generation"],
    ["generation.auto_promote", null, { folder: FOLDER }, "Drive sync published changes from HR policies. Wasim turned this on."],
    ["generation.auto_promote", null, { folder: FOLDER, draft: { total: 7, added: 6, changed: 1, removed: 0, names: ["A", "B", "C"] } }, "Drive sync published changes from HR policies: 6 added, 1 changed (A, B, C and 4 more). Wasim turned this on."],

    ["workspace.rename", null, { workspace: { companyName: "Acme" } }, "Wasim renamed the company to Acme"],
    ["workspace.rename", null, { workspace: { companyName: "Acme", productName: "Acme Brain" } }, "Wasim renamed the company to Acme and the product to Acme Brain"],
    ["workspace.rename", null, { workspace: {} }, "Wasim saved the workspace names"],
    ["connector.revoke", "Support desk", {}, "Wasim revoked Support desk"],
    ["connector.restore", null, {}, "Wasim restored a connector"],
    ["connector.restore", "Claude and ChatGPT", {}, "Wasim turned on Claude and ChatGPT"],
    ["connector.revoke", "Claude and ChatGPT", {}, "Wasim turned off Claude and ChatGPT"],
    ["connector.restore", "Files in chats", {}, "Wasim turned on Files in chats"],
    ["connector.revoke", "Files in chats", {}, "Wasim turned off Files in chats"],
    ["github.connect", "brightwell/handbook", {}, "Wasim connected GitHub to brightwell/handbook"],
    ["github.edit", "brightwell/handbook", { github: { branch: "release", pathPrefix: "" }, readers: { kind: "everyone" } }, "Wasim changed GitHub: the branch to release, the path to the whole repository and who can read it to everyone"],
    ["github.edit", "brightwell/handbook", { github: {} }, "Wasim saved the GitHub settings"],
    ["github.token", "brightwell/handbook", {}, "Wasim replaced the GitHub token for brightwell/handbook"],
    ["github.disconnect", "brightwell/handbook", {}, "Wasim disconnected GitHub from brightwell/handbook"],
    ["drive.connect", FOLDER, {}, "Wasim connected the Drive folder HR policies"],
    ["drive.readers", FOLDER, { readers: HR }, "Wasim changed who can read the Drive folder HR policies to HR"],
    ["drive.auto_publish_on", FOLDER, {}, "Wasim turned on publishing by itself for the Drive folder HR policies"],
    ["drive.auto_publish_off", FOLDER, {}, "Wasim turned off publishing by itself for the Drive folder HR policies"],
    ["drive.pause", FOLDER, {}, "Wasim paused the Drive folder HR policies"],
    ["drive.resume", FOLDER, {}, "Wasim resumed the Drive folder HR policies"],
    ["drive.disconnect", null, {}, "Wasim disconnected a Drive folder"],
  ])("%s about %s with %j", (action, target, details, sentence) => {
    expect(say(action, target, details)).toBe(sentence);
  });

  it("says a plain sentence for an action it doesn't know, and for an admin whose account is gone", () => {
    for (const action of ["billing.upgrade", "constructor", ""]) {
      expect(say(action)).toBe("Wasim made a change this page can't describe yet");
    }
    expect(say("person.remove", "Priya", {}, null)).toBe("An admin removed Priya");
    expect(say("person.reset_used", "Priya", {}, null)).toBe("A password reset link for Priya was used. An admin made it.");
  });
});
