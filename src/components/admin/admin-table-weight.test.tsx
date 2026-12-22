import { renderToString } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

import type { SourcesResponse } from "@/lib/contracts/sources";
import type { PeopleResponse } from "@/lib/contracts/people";

import { PeopleWorkspace, type PeopleActions } from "./people/people-workspace";
import { SourcesWorkspace, type SourcesActions } from "./sources/sources-workspace";

vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn(), refresh: vi.fn() }) }));
vi.mock("@/components/shell/shell-context", () => ({ useShell: () => ({ navigate: vi.fn() }) }));

// Counts tooltip providers as the page renders them: they leave no trace in the HTML.
const providers = vi.hoisted(() => ({ count: 0 }));
vi.mock("@/components/ui/tooltip", async (original) => {
  const base = await original<typeof import("@/components/ui/tooltip")>();
  return {
    ...base,
    TooltipProvider: (props: Parameters<typeof base.TooltipProvider>[0]) => {
      providers.count += 1;
      return <base.TooltipProvider {...props} />;
    },
  };
});

// The server HTML of the two big admin tables, measured the way the page is sent: one renderToString of the whole
// workspace at a realistic size (staging has 149 people and about 180 documents). The budgets are per row, so a
// change that puts weight back into every row fails here before it reaches a page.

const NOW = Date.UTC(2026, 11, 19);
const DEPARTMENTS = ["finance", "hr", "support", "engineering", "operations", "sales"];

function peopleAt(count: number): PeopleResponse {
  return {
    matched: count,
    total: count,
    enabledTotal: count - 3,
    adminTotal: Math.ceil(count / 9),
    activeDocuments: 182,
    people: Array.from({ length: count }, (_, index) => ({
      id: `person-${index}`,
      name: `Person Number${index} Lastname`,
      email: `person.number${index}@brightwell.example`,
      role: index % 9 === 0 ? ("admin" as const) : ("member" as const),
      roles: ["standard"],
      departments: [DEPARTMENTS[index % DEPARTMENTS.length]],
      readableDocuments: 40 + (index % 100),
      lastActive: index % 4 === 0 ? null : NOW - index * 3_600_000,
      removedAt: index % 50 === 49 ? NOW : null,
      self: index === 0,
    })),
  };
}

function sourcesAt(count: number): SourcesResponse {
  return {
    active: { id: "g-active", promotedAt: NOW, documents: count, chunks: count * 8, retrieval: "hybrid" },
    draft: null,
    documents: Array.from({ length: count }, (_, index) => ({
      id: `doc-${index}`,
      title: `Brightwell document number ${index}`,
      fileName: `brightwell-document-${index}.md`,
      department: DEPARTMENTS[index % DEPARTMENTS.length],
      readers:
        index % 3 === 0
          ? { kind: "everyone" as const, names: [] }
          : { kind: "departments" as const, names: [DEPARTMENTS[index % DEPARTMENTS.length]] },
      chunks: 4 + (index % 12),
      updatedAt: NOW - index * 86_400_000,
      effectiveDate: null,
      reviewBy: null,
      status: "active" as const,
      changeable: index % 30 !== 29,
    })),
    pastGenerations: [],
    history: { drafts: [], syncs: [] },
  };
}

const noop = vi.fn();
const peopleActions = {
  createInvite: noop,
  setRole: noop,
  setAccess: noop,
  removePerson: noop,
  reenablePerson: noop,
  revokeInvite: noop,
  renewInvite: noop,
} as unknown as PeopleActions;
const sourcesActions = new Proxy({}, { get: () => noop }) as SourcesActions;

type Page = { html: string; rows: number; providers: number };

function rendered(rows: number, render: () => string): Page {
  providers.count = 0;
  const html = render();
  return { html, rows, providers: providers.count };
}

function people(rows: number): Page {
  const page = rendered(rows, () =>
    renderToString(
      <PeopleWorkspace actions={peopleActions} groups={{ groups: [] }} invites={{ invites: [] }} people={peopleAt(rows)} />,
    ),
  );
  expect(page.html).toContain(`Person Number${rows - 1} Lastname`);
  return page;
}

function sources(rows: number): Page {
  const page = rendered(rows, () =>
    renderToString(<SourcesWorkspace actions={sourcesActions} initial={sourcesAt(rows)} peopleTotal={148} />),
  );
  expect(page.html).toContain(`Brightwell document number ${rows - 1}`);
  return page;
}

const count = (html: string, pattern: RegExp) => html.match(pattern)?.length ?? 0;

/** What one more row adds, from two renders of the same page: the page around the table cancels out. */
function perRow(small: Page, large: Page, measure: (page: Page) => number) {
  return (measure(large) - measure(small)) / (large.rows - small.rows);
}

const bytes = (page: Page) => Buffer.byteLength(page.html, "utf8");
const tooltips = (page: Page) => count(page.html, /data-slot="tooltip-trigger"/g);
const paths = (page: Page) => count(page.html, /<(path|circle|rect)[\s>]/g);
const tooltipProviders = (page: Page) => page.providers;

// Budgets from this change's own numbers (4,141 and 3,610 bytes a row) with about 10% headroom. Before it: People
// 4,692 bytes a row (inline glyph paths and six Radix tooltips, each with its own provider), Sources 4,246 (seven).
describe("admin table weight", () => {
  it("People rows stay light: glyphs drawn once, a tooltip only on the More button", () => {
    const small = people(49);
    const large = people(149);
    expect(perRow(small, large, bytes)).toBeLessThan(4_550);
    // Every row menu is still there, one per person who isn't removed.
    const menus = peopleAt(149).people.filter((person) => person.removedAt === null).length;
    expect(count(large.html, /aria-label="More for /g)).toBe(menus);
    expect(perRow(small, large, paths)).toBe(0);
    expect(perRow(small, large, tooltips)).toBeLessThanOrEqual(1);
    expect(perRow(small, large, tooltipProviders)).toBe(0);
  });

  it("Sources rows stay light: glyphs drawn once, tooltips only on icon buttons", () => {
    const small = sources(82);
    const large = sources(182);
    expect(perRow(small, large, bytes)).toBeLessThan(3_950);
    expect(perRow(small, large, paths)).toBe(0);
    expect(perRow(small, large, tooltips)).toBeLessThanOrEqual(2);
    expect(perRow(small, large, tooltipProviders)).toBe(0);
  });
});
