import { act, fireEvent, render, screen } from "@testing-library/react";
import type { ReactNode } from "react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

const loadActivity = vi.fn();
const loadChanges = vi.fn();
vi.mock("next/navigation", () => import("@/components/shell/test-router"));
vi.mock("@/app/admin-insights-actions", () => ({
  loadActivityAction: (...a: unknown[]) => loadActivity(...a),
  loadActivityTraceAction: vi.fn(),
  loadChangesAction: (...a: unknown[]) => loadChanges(...a),
}));

import { AppShell } from "@/components/shell/app-shell";
import { TestApp, testRouter, travel } from "@/components/shell/test-router";
import { admin, pickInAccountMenu, setViewport } from "@/components/shell/test-support";
import { emptyEmbeddingStorageStatus } from "@/lib/rag/storage-records";
import { actionSuccess } from "@/lib/rag/app-errors";
import { SAMPLE_WORKSPACE_BRANDING } from "@/lib/workspace-branding";

import { ActivitySwitch } from "./activity/activity-switch";
import { ActivityView } from "./activity/activity-view";
import { ChangesView } from "./activity/changes-view";
import { PeriodControl } from "./overview/period-control";

const filters = [
  { value: "all" as const, label: "All", count: 1 },
  { value: "error" as const, label: "Error", count: 1 },
];
const row = { id: "a", createdAt: 0, person: "Maya", question: "Question a", outcome: "answered" as const, sources: 1, latency: "3.4 s", feedback: null, feedbackReason: null };
const activity = { rows: [row], filters, feedbackFilters: [{ value: "any" as const, label: "Any feedback" }], nextCursor: null };
const changes = { rows: [{ id: "c", createdAt: 0, sentence: "Wasim did c" }], people: [], nextCursor: null };
const address = () => `${window.location.pathname}${window.location.search}`;

beforeEach(() => {
  setViewport(1400);
  loadActivity.mockReset();
  loadChanges.mockReset();
});
afterEach(() => vi.useRealTimers());

function deferred<T>() {
  let resolve: (value: T) => void = () => {};
  const promise = new Promise<T>((done) => (resolve = done));
  return { promise, resolve: (value: T) => act(async () => resolve(value)) };
}

/** `start` shows `page`; every other address is a page still on its way until `next` arrives. */
function open(start: string, page: ReactNode) {
  const next = deferred<ReactNode>();
  render(
    <TestApp
      pages={(href) => (href === start ? page : next.promise)}
      shell={(children) => (
        <AppShell
          canInvite={false}
          connectedApps={null}
          deleteConversation={async () => actionSuccess(null)}
          embeddingStorageStatus={emptyEmbeddingStorageStatus}
          identity={admin}
          initialConversations={[]}
          retrievalMode="keyword"
          retrievalReady
          workspace={SAMPLE_WORKSPACE_BRANDING}
        >
          {children}
        </AppShell>
      )}
      start={start}
    />,
  );
  return next;
}

const click = (role: string, name: RegExp | string) => act(async () => void fireEvent.click(screen.getByRole(role, { name })));
const settings = () => {
  pickInAccountMenu("Settings");
  return act(async () => {});
};

it("Settings pressed right after a period pick doesn't cancel it", async () => {
  const next = open("/admin/overview", <PeriodControl range="7d" />);
  await click("radio", "30 days");
  expect(screen.getByRole("radio", { name: "30 days" })).toBeChecked();
  await settings();
  await next.resolve(<p>the 30 days</p>);
  expect(screen.getByText("the 30 days")).toBeInTheDocument();
  expect(address()).toBe("/admin/overview?range=30d&settings=1");
});

it("a slow period pick keeps the page instead of showing its skeleton", async () => {
  vi.useFakeTimers();
  open("/admin/overview", <PeriodControl range="7d" />);
  await click("radio", "30 days");
  await act(async () => void vi.advanceTimersByTime(2000));
  expect(screen.getByRole("radio", { name: "30 days" })).toBeChecked();
});

it("Settings pressed right after Admin changes doesn't cancel it", async () => {
  const next = open("/admin/activity", <ActivitySwitch view="questions">the questions</ActivitySwitch>);
  await click("radio", "Admin changes");
  await settings();
  await next.resolve(<p>the changes</p>);
  expect(screen.getByText("the changes")).toBeInTheDocument();
});

it("an Activity filter that lands after a later click leaves that page on its way", async () => {
  const rows = deferred<unknown>();
  loadActivity.mockReturnValue(rows.promise);
  const next = open("/admin/activity", <ActivityView toFix={0} initial={activity} />);
  await click("radio", /Error/);
  await click("link", /Library/);
  await rows.resolve({ ok: true, data: activity });
  await next.resolve(<p>the library</p>);
  expect(screen.getByText("the library")).toBeInTheDocument();
  expect(address()).toBe("/library");
});

it("an admin changes filter that lands after a later click leaves that page on its way", async () => {
  const rows = deferred<unknown>();
  loadChanges.mockReturnValue(rows.promise);
  const next = open("/admin/activity?view=changes", <ChangesView initial={changes} initialFilters={{ kind: "all", person: null }} />);
  await click("radio", "People");
  await click("link", /Library/);
  await rows.resolve({ ok: true, data: changes });
  await next.resolve(<p>the library</p>);
  expect(screen.getByText("the library")).toBeInTheDocument();
  expect(address()).toBe("/library");
});

const emptyRows = { ok: true, data: activity };

it("an Activity filter that lands after Settings was opened leaves it open", async () => {
  const rows = deferred<unknown>();
  loadActivity.mockReturnValue(rows.promise);
  open("/admin/activity", <ActivityView toFix={0} initial={activity} />);
  await click("radio", /Error/);
  await settings();
  await rows.resolve(emptyRows);
  expect(address()).toBe("/admin/activity?outcome=error&settings=1");
});

it("an admin changes filter that lands after Settings was opened leaves it open", async () => {
  const rows = deferred<unknown>();
  loadChanges.mockReturnValue(rows.promise);
  open("/admin/activity?view=changes", <ChangesView initial={changes} initialFilters={{ kind: "all", person: null }} />);
  await click("radio", "People");
  await settings();
  await rows.resolve({ ok: true, data: changes });
  expect(address()).toBe("/admin/activity?view=changes&kind=people&settings=1");
});

const questions = () => (
  <ActivitySwitch view="questions">
    <ActivityView toFix={0} initial={{ ...activity }} />
  </ActivitySwitch>
);

it("a filter's late write doesn't name rows the rail's Activity link replaced", async () => {
  const rows = deferred<unknown>();
  loadActivity.mockReturnValue(rows.promise);
  const next = open("/admin/activity?range=7d", questions());
  await click("radio", /Error/);
  await click("link", /Activity/);
  await rows.resolve(emptyRows);
  await next.resolve(questions());
  expect(screen.getByRole("radio", { name: /All/ })).toBeChecked();
  expect(address()).toBe("/admin/activity");
});

it("a filter's late write doesn't name rows that Admin changes and back replaced", async () => {
  const rows = deferred<unknown>();
  loadActivity.mockReturnValue(rows.promise);
  const next = open("/admin/activity?range=7d", questions());
  await click("radio", /Error/);
  await click("radio", "Admin changes");
  await click("radio", "Questions");
  await rows.resolve(emptyRows);
  await next.resolve(questions());
  expect(screen.getByRole("radio", { name: /All/ })).toBeChecked();
  expect(address()).toBe("/admin/activity");
});

it("an admin changes filter's late write doesn't name rows that Questions and back replaced", async () => {
  const rows = deferred<unknown>();
  loadChanges.mockReturnValue(rows.promise);
  const view = () => (
    <ActivitySwitch view="changes">
      <ChangesView initial={{ ...changes }} initialFilters={{ kind: "all", person: null }} />
    </ActivitySwitch>
  );
  const next = open("/admin/activity?view=changes&from=link", view());
  await click("radio", "People");
  await click("radio", "Questions");
  await click("radio", "Admin changes");
  await rows.resolve({ ok: true, data: changes });
  await next.resolve(view());
  expect(screen.getByRole("radio", { name: "All" })).toBeChecked();
  expect(address()).toBe("/admin/activity?view=changes");
});

it("a filter that lands after Back leaves the page gone back to", async () => {
  const rows = deferred<unknown>();
  loadActivity.mockReturnValue(rows.promise);
  const next = open("/admin/overview", <p>the overview</p>);
  await act(async () => testRouter.push("/admin/activity"));
  await next.resolve(<ActivityView toFix={0} initial={activity} />);
  await click("radio", /Error/);
  await travel("back");
  await rows.resolve(emptyRows);
  expect(address()).toBe("/admin/overview");
  expect(screen.getByText("the overview")).toBeInTheDocument();
});
