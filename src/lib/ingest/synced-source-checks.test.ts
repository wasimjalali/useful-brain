import { describe, expect, it } from "vitest";

import { canAccessChunk, type Principal } from "../acl/access";
import { aclGroupKey } from "../acl/acl-group";
import { seededRandom, type SeededRandom } from "../../test/seeded-random";
import { storedAclMatches, type StoredAcl } from "./synced-source-checks";
import { readersToAcl, type UploadAcl } from "./upload-validation";

const RUNS = 300;
const DEPARTMENTS = ["engineering", "finance", "hr", "legal", "support"];
const ROLES = ["director", "finance_manager", "hr_manager", "manager"];

function someOf(random: SeededRandom, names: readonly string[], min: number): string[] {
  return names.filter(() => random.chance(0.4)).concat(names.slice(0, min)).filter((name, i, all) => all.indexOf(name) === i);
}

/** A snapshot as Settings would store it: the upload readers vocabulary. */
function randomSnapshot(random: SeededRandom): UploadAcl {
  const kind = random.pick(["everyone", "departments", "roles"] as const);
  if (kind === "everyone") {
    return readersToAcl({ kind });
  }
  return readersToAcl({ kind, names: someOf(random, kind === "departments" ? DEPARTMENTS : ROLES, 1) });
}

function randomPrincipal(random: SeededRandom, id: number): Principal {
  return {
    userId: `brightwell-user-${id}`,
    roles: [...someOf(random, ROLES, 0), ...(random.chance(0.3) ? ["admin"] : []), "standard"],
    departments: someOf(random, DEPARTMENTS, 0),
  };
}

/** Independent of `canAccessChunk`: who the snapshot names as a reader. Admin is never a read grant. */
function namedBySnapshot(snapshot: UploadAcl, principal: Principal): boolean {
  if (snapshot.accessScope === "public") {
    return true;
  }
  if (snapshot.accessScope === "department") {
    return snapshot.allowedDepartments.some((name) => principal.departments.includes(name));
  }
  return snapshot.allowedRoles.some((name) => name !== "admin" && principal.roles.includes(name));
}

function shuffled<T>(random: SeededRandom, items: readonly T[]): T[] {
  const out = [...items];
  for (let i = out.length - 1; i > 0; i -= 1) {
    const j = random.int(0, i);
    [out[i], out[j]] = [out[j], out[i]];
  }
  return out;
}

async function storedAs(acl: { accessScope: string; allowedRoles: string[]; allowedDepartments: string[] }): Promise<StoredAcl> {
  return {
    accessScope: acl.accessScope,
    allowedRoles: JSON.stringify(acl.allowedRoles),
    allowedDepartments: JSON.stringify(acl.allowedDepartments),
    aclGroup: await aclGroupKey({ ...acl, accessScope: acl.accessScope as UploadAcl["accessScope"], ownerUserId: "" }),
  };
}

/** One way a stored ACL can drift from the snapshot. Each must fail the check. */
async function drifted(random: SeededRandom, snapshot: UploadAcl, group: string): Promise<StoredAcl> {
  const exact = await storedAs(snapshot);
  const extra = (names: string[], pool: string[]) => [...names, pool.find((name) => !names.includes(name)) ?? "sales"];
  switch (random.int(0, 6)) {
    case 0:
      return { ...exact, accessScope: snapshot.accessScope === "public" ? "department" : "public" };
    case 1:
      return { ...exact, allowedDepartments: JSON.stringify(extra(snapshot.allowedDepartments, DEPARTMENTS)) };
    case 2:
      return { ...exact, allowedRoles: JSON.stringify(extra(snapshot.allowedRoles, ROLES)) };
    case 3:
      // Hashed from the drifted list, so only the list itself gives it away.
      return storedAs({ ...snapshot, allowedDepartments: [...snapshot.allowedDepartments, ...snapshot.allowedDepartments, "x"] });
    case 4:
      return { ...exact, aclGroup: `${group.slice(1)}0` };
    case 5:
      return { ...exact, allowedRoles: "not json" };
    default:
      return { ...exact, accessScope: "private" };
  }
}

describe("synced source ACL check", () => {
  it("a document that passes never lets a reader outside the snapshot in, whatever the list order", async () => {
    for (let seed = 1; seed <= RUNS; seed += 1) {
      const random = seededRandom(seed);
      const snapshot = randomSnapshot(random);
      const group = await aclGroupKey({ ...snapshot, ownerUserId: "" });
      const stored = await storedAs({
        accessScope: snapshot.accessScope,
        allowedRoles: shuffled(random, snapshot.allowedRoles),
        allowedDepartments: shuffled(random, snapshot.allowedDepartments),
      });
      expect(storedAclMatches(stored, snapshot, group), `seed ${seed}`).toBe(true);
      for (let id = 0; id < 8; id += 1) {
        const principal = randomPrincipal(random, id);
        const chunk = {
          accessScope: stored.accessScope,
          allowedRoles: JSON.parse(stored.allowedRoles) as string[],
          allowedDepartments: JSON.parse(stored.allowedDepartments) as string[],
        };
        expect(canAccessChunk(principal, chunk).allowed, `seed ${seed} principal ${id}`).toBe(namedBySnapshot(snapshot, principal));
      }
    }
  });

  it("fails every drifted ACL, and any stored ACL that lets an outsider in", async () => {
    for (let seed = 1; seed <= RUNS; seed += 1) {
      const random = seededRandom(seed);
      const snapshot = randomSnapshot(random);
      const group = await aclGroupKey({ ...snapshot, ownerUserId: "" });
      expect(storedAclMatches(await drifted(random, snapshot, group), snapshot, group), `seed ${seed}`).toBe(false);
      // An unrelated stored ACL: if it admits anyone the snapshot doesn't name, the check must refuse it.
      const other = randomSnapshot(random);
      const stored = await storedAs(other);
      for (let id = 0; id < 8; id += 1) {
        const principal = randomPrincipal(random, id);
        if (canAccessChunk(principal, other).allowed && !namedBySnapshot(snapshot, principal)) {
          expect(storedAclMatches(stored, snapshot, group), `seed ${seed} principal ${id}`).toBe(false);
        }
      }
    }
  });

  it("checks a catalog row, which has no acl_group, on its scope and lists alone", async () => {
    const snapshot = readersToAcl({ kind: "departments", names: ["engineering"] });
    const group = await aclGroupKey({ ...snapshot, ownerUserId: "" });
    const exact = await storedAs(snapshot);
    const catalog: StoredAcl = { accessScope: exact.accessScope, allowedRoles: exact.allowedRoles, allowedDepartments: exact.allowedDepartments };
    expect(storedAclMatches(catalog, snapshot, group)).toBe(true);
    expect(storedAclMatches({ ...catalog, allowedDepartments: '["hr"]' }, snapshot, group)).toBe(false);
    expect(storedAclMatches({ ...catalog, allowedDepartments: '"engineering"' }, snapshot, group)).toBe(false);
  });
});
