import { describe, expect, it } from "vitest";

import manifest from "../../../content/brightwell/manifest.json";
import brightwellSeed from "../eval/brightwell-seed-documents.json";
import { northwindSeedDocuments } from "../eval/northwind-seed";

import { groupsFor, readersFor, UPLOAD_DEPARTMENTS, UPLOAD_ROLES } from "./admin-manage-view";
import { ACCESS_DEPARTMENTS, DOCUMENT_READER_ROLES } from "./people";

/** Every non-empty subset of a list, in list order. */
function subsets<T>(items: readonly T[]): T[][] {
  const all: T[][] = [];
  for (let mask = 1; mask < 1 << items.length; mask++) {
    all.push(items.filter((_, index) => mask & (1 << index)));
  }
  return all;
}

const sorted = (names: string[]) => [...names].sort();

describe("reader chips", () => {
  it("offer one chip for every role Brain accepts as a document reader", () => {
    expect(UPLOAD_ROLES).toEqual([
      "Managers",
      "Directors",
      "HR managers",
      "Finance managers",
      "Sales managers",
      "Support managers",
      "Executives",
      "IT admins",
    ]);
    expect(UPLOAD_ROLES).toHaveLength(DOCUMENT_READER_ROLES.length);
    expect(UPLOAD_DEPARTMENTS).toHaveLength(ACCESS_DEPARTMENTS.length);
    expect(new Set(UPLOAD_ROLES).size).toBe(UPLOAD_ROLES.length);
    expect(new Set(UPLOAD_DEPARTMENTS).size).toBe(UPLOAD_DEPARTMENTS.length);
  });

  it("round-trip every subset of reader roles without dropping one", () => {
    const all = subsets(DOCUMENT_READER_ROLES);
    expect(all).toHaveLength(2 ** DOCUMENT_READER_ROLES.length - 1);
    for (const names of all) {
      const { scope, groups } = groupsFor({ kind: "roles", names: [...names] });
      expect(scope).toBe("roles");
      expect(groups.every((group) => UPLOAD_ROLES.includes(group))).toBe(true);
      const back = readersFor(scope, groups);
      expect(back?.kind).toBe("roles");
      expect(sorted(back && back.kind !== "everyone" ? back.names : [])).toEqual(sorted(names));
    }
  });

  it("round-trip every subset of departments without dropping one", () => {
    const all = subsets(ACCESS_DEPARTMENTS);
    expect(all).toHaveLength(2 ** ACCESS_DEPARTMENTS.length - 1);
    for (const names of all) {
      const { scope, groups } = groupsFor({ kind: "departments", names: [...names] });
      expect(scope).toBe("departments");
      expect(groups.every((group) => UPLOAD_DEPARTMENTS.includes(group))).toBe(true);
      const back = readersFor(scope, groups);
      expect(back?.kind).toBe("departments");
      expect(sorted(back && back.kind !== "everyone" ? back.names : [])).toEqual(sorted(names));
    }
  });

  it("round-trip everyone, and store nothing until a group is picked", () => {
    expect(readersFor("everyone", [])).toEqual({ kind: "everyone" });
    expect(groupsFor({ kind: "everyone" })).toEqual({ scope: "everyone", groups: [] });
    expect(readersFor("roles", [])).toBeNull();
    expect(readersFor("departments", [])).toBeNull();
  });

  it("refuse a stored reader or a chip outside the access vocabulary instead of dropping it", () => {
    expect(() => groupsFor({ kind: "roles", names: ["manager", "admin"] })).toThrow(/admin/);
    expect(() => groupsFor({ kind: "departments", names: ["marketing"] })).toThrow(/marketing/);
    expect(() => readersFor("roles", ["Interns"])).toThrow(/Interns/);
  });
});

// Seeds reach D1 without Brain's reader check, so this test is that check for them: groupsFor throws on a stored
// reader outside the vocabulary, and a seed edit must not be able to put one there.
describe("seed readers", () => {
  const seeds = [
    ...manifest.documents.map((d) => ({ id: d.document_id, roles: d.allowed_roles, departments: d.allowed_departments })),
    ...[...brightwellSeed, ...northwindSeedDocuments()].map((d) => ({
      id: d.documentId,
      roles: d.allowedRoles,
      departments: d.allowedDepartments,
    })),
  ];

  it("covers every seed document", () => {
    expect(seeds.length).toBeGreaterThan(manifest.documents.length);
  });

  it.each(seeds)("$id names only readers in the access vocabulary", ({ roles, departments }) => {
    for (const role of roles) expect(DOCUMENT_READER_ROLES).toContain(role);
    for (const department of departments) expect(ACCESS_DEPARTMENTS).toContain(department);
  });
});
