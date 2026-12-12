import type { ReactElement } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";

const brainJson = vi.fn();

vi.mock("@/lib/cf/brain-client", () => ({ brainJson: (...args: unknown[]) => brainJson(...args) }));
vi.mock("@/components/admin/sources/sources-page-client", () => ({ SourcesPageClient: () => null }));
vi.mock("@/components/admin/sources/sources-load-error", () => ({ SourcesLoadError: () => null }));

import { SourcesLoadError } from "@/components/admin/sources/sources-load-error";
import { SourcesPageClient } from "@/components/admin/sources/sources-page-client";

import SourcesPage from "./page";

const SOURCES = { active: null, draft: null };
const PEOPLE = { people: [], total: 9, enabledTotal: 7, activeDocuments: 0 };

function respond(people: "ok" | "fail", sources: "ok" | "fail" = "ok") {
  brainJson.mockImplementation(async (path: string) => {
    if (path === "/admin/sources") {
      if (sources === "fail") throw new Error("sources down");
      return SOURCES;
    }
    if (path === "/admin/people") {
      if (people === "fail") throw new Error("people down");
      return PEOPLE;
    }
    throw new Error(`unexpected ${path}`);
  });
}

async function content(): Promise<ReactElement<Record<string, unknown>>> {
  const page = (await SourcesPage({ searchParams: Promise.resolve({}) })) as ReactElement<{ children: ReactElement }>;
  return page.props.children as ReactElement<Record<string, unknown>>;
}

beforeEach(() => {
  brainJson.mockReset();
  vi.spyOn(console, "error").mockImplementation(() => undefined);
});

describe("sources page", () => {
  it("passes the enabled people count, not the total with removed people", async () => {
    respond("ok");
    const child = await content();
    expect(child.type).toBe(SourcesPageClient);
    expect(child.props.peopleTotal).toBe(7);
  });

  it("still renders the sources when the people count fails, and claims no number", async () => {
    respond("fail");
    const child = await content();
    expect(child.type).toBe(SourcesPageClient);
    expect(child.props.initial).toEqual(SOURCES);
    expect(child.props.peopleTotal).toBeNull();
  });

  it("shows the load error when the sources themselves fail", async () => {
    respond("ok", "fail");
    expect((await content()).type).toBe(SourcesLoadError);
  });
});
