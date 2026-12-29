import { describe, expect, it } from "vitest";

import type { PersonView } from "@/lib/contracts/people";

import {
  absoluteInviteLink,
  expiresLabel,
  filterGroups,
  filterInvites,
  filterPeople,
  firstName,
  mapGroups,
  mapInvites,
  mapPeople,
  inviteFailure,
} from "./people-mappers";

const NOW = Date.UTC(2026, 9, 8, 12, 0);

function wire(over: Partial<PersonView> & Pick<PersonView, "id" | "name" | "email">): PersonView {
  return { role: "member", roles: ["standard"], departments: [], readableDocuments: 0, lastActive: null, removedAt: null, self: false, ...over };
}

describe("people mappers", () => {
  it("maps wire people to rows, with every department, the viewer's own row and removed people", () => {
    const rows = mapPeople(
      [
        wire({ id: "u1", name: "Priya Shah", email: "p@x.example", departments: ["hr", "support"], readableDocuments: 31 }),
        wire({ id: "u2", name: "Jo", email: "j@x.example", role: "admin", roles: [], readableDocuments: 62, lastActive: NOW - 60_000, self: true }),
        wire({ id: "u3", name: "Sam", email: "s@x.example", roles: ["director"], departments: ["finance"], removedAt: NOW }),
      ],
      NOW,
    );
    expect(rows[0]).toMatchObject({ role: "Member", department: "HR, Support", departments: ["hr", "support"], readableCount: 31, lastActiveLabel: "Never", self: false, removed: false });
    expect(rows[1]).toMatchObject({ role: "Admin", department: "None", lastActiveLabel: "Just now", self: true });
    expect(rows[2]).toMatchObject({ roles: ["director"], removed: true });
  });

  it("maps open invites to Invited rows and filters them by email", () => {
    const rows = mapInvites([
      { id: "i1", email: "new.hire@x.example", role: "hr_manager", department: "hr", expiresAt: Date.UTC(2026, 9, 15), createdAt: NOW, createdBy: "Jordan Ellis" },
    ], NOW);
    expect(rows).toEqual([
      { id: "i1", email: "new.hire@x.example", role: "HR manager", department: "HR", expiresLabel: "Expires 15 Oct 2026", expiresSoon: false, createdBy: "Jordan Ellis" },
    ]);
    expect(filterInvites(rows, "HIRE")).toHaveLength(1);
    expect(filterInvites(rows, "jordan")).toHaveLength(0);
    expect(filterInvites(rows, "híre")).toHaveLength(1);
  });

  it("puts the invite that runs out first on top and marks it within two days of the end", () => {
    const invite = (id: string, expiresAt: number) => ({ id, email: `${id}@x.example`, role: "standard", department: "hr", expiresAt, createdAt: NOW, createdBy: "Jordan Ellis" });
    const rows = mapInvites([invite("later", NOW + 5 * 86_400_000), invite("soon", NOW + 86_400_000)], NOW);
    expect(rows.map((row) => [row.id, row.expiresSoon])).toEqual([["soon", true], ["later", false]]);
  });

  it("takes a first name for confirmations", () => {
    expect(firstName("  Priya Shah ")).toBe("Priya");
    expect(firstName("Jo")).toBe("Jo");
  });

  it("maps groups, naming Brain's wire ids as people read them", () => {
    const rows = mapGroups([
      { id: "everyone", name: "Everyone", type: "built_in", people: 9, addsDocuments: 40, rule: "all members" },
      { id: "department:hr", name: "hr", type: "department", people: 3, addsDocuments: 0, rule: "department = hr" },
      { id: "role:hr_manager", name: "hr_manager", type: "role", people: 2, addsDocuments: 1, rule: "role = hr_manager" },
      { id: "role:it_admin", name: "it_admin", type: "role", people: 1, addsDocuments: 2, rule: "role = it_admin" },
    ]);
    expect(rows).toEqual([
      { id: "everyone", name: "Everyone", type: "Built in", people: 9, addsDocuments: "+40 documents", rule: "all members" },
      { id: "department:hr", name: "HR", type: "Department", people: 3, addsDocuments: "None", rule: "department = hr" },
      { id: "role:hr_manager", name: "HR managers", type: "Role", people: 2, addsDocuments: "+1 document", rule: "role = hr_manager" },
      { id: "role:it_admin", name: "IT admins", type: "Role", people: 1, addsDocuments: "+2 documents", rule: "role = it_admin" },
    ]);
    expect(filterGroups(rows, "it admin").map((row) => row.id)).toEqual(["role:it_admin"]);
  });

  it("filters by name or email, case-insensitive", () => {
    const rows = mapPeople(
      [
        wire({ id: "1", name: "Priya Shah", email: "a@x.example" }),
        wire({ id: "2", name: "Jo", email: "priya2@x.example" }),
        wire({ id: "3", name: "Kim", email: "k@x.example" }),
      ],
      NOW,
    );
    expect(filterPeople(rows, " PRIYA ").map((r) => r.id)).toEqual(["1", "2"]);
    expect(filterPeople(rows, "")).toHaveLength(3);
  });

  it("matches the loaded rows without case or accents", () => {
    const rows = mapPeople(
      [
        wire({ id: "1", name: "Élodie Martin", email: "e@x.example" }),
        wire({ id: "2", name: "Søren Łukasz", email: "s@x.example" }),
        wire({ id: "3", name: "Yıldız", email: "y@x.example" }),
        wire({ id: "4", name: "ΠΕΤΡΟΣΙΑΝ", email: "g@x.example" }),
      ],
      NOW,
    );
    expect(filterPeople(rows, "elodie").map((r) => r.id)).toEqual(["1"]);
    expect(filterPeople(rows, "soren luk").map((r) => r.id)).toEqual(["2"]);
    expect(filterPeople(rows, "yildiz").map((r) => r.id)).toEqual(["3"]);
    expect(filterPeople(rows, "ΠΕΤΡΟΣ").map((r) => r.id)).toEqual(["4"]);
  });

  it("builds an absolute link and expiry label", () => {
    expect(absoluteInviteLink("https://app.example", "/invite/abc")).toBe("https://app.example/invite/abc");
    expect(expiresLabel(Date.UTC(2026, 9, 15))).toBe("Expires 15 Oct 2026");
  });

  it("maps each invite failure reason to a field or form error", () => {
    expect(inviteFailure("invalid_email")).toEqual({ status: "form", fieldErrors: { email: "Enter a valid email address" } });
    expect(inviteFailure("invalid_role")).toEqual({ status: "form", error: "Couldn't create the invite." });
    expect(inviteFailure("invalid_department")).toEqual({ status: "form", error: "Couldn't create the invite." });
    expect(inviteFailure("account_exists")).toEqual({ status: "form", fieldErrors: { email: "That email already has an account" } });
    expect(inviteFailure("invite_open")).toEqual({ status: "form", fieldErrors: { email: "An invite is already open for that email" } });
    expect(inviteFailure(undefined)).toEqual({ status: "form", error: "Couldn't create the invite." });
  });

  it("ignores message text entirely", () => {
    expect(inviteFailure("Enter a valid email address." as never)).toEqual({ status: "form", error: "Couldn't create the invite." });
  });
});
