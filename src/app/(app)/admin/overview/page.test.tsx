// @vitest-environment jsdom
import { act, cleanup, render, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

import type { HealthResponse, OverviewResponse, OverviewTotals } from "@/lib/contracts/admin-metrics";
import { AppError } from "@/lib/rag/app-errors";

const brain = vi.hoisted(() => ({ brainJson: vi.fn(), brainFetch: vi.fn() }));
vi.mock("@/lib/cf/brain-client", () => brain);
vi.mock("@/app/shell-data", () => ({ loadShellData: async () => ({ workspace: { sample: false } }) }));
// It needs the whole shell around it.
vi.mock("@/components/admin/overview/period-control", () => ({ PeriodControl: () => null }));
const router = vi.hoisted(() => ({ refresh: vi.fn() }));
vi.mock("next/navigation", () => ({ useRouter: () => router }));

import { READ_AGAIN_MS } from "@/components/admin/overview/read-again";

import OverviewPage from "./page";

const NOW = Date.UTC(2026, 11, 21, 12);
const TOTALS: OverviewTotals = {
  questions: 3, grounded: 3, groundedPercent: 100, noEvidence: 0, medianLatencyMs: 2000, latencySamples: 3, p95LatencyMs: 3000, errors: 0, rated: 0,
  thumbsDown: 0, retrievals: 3, keywordOnly: 0,
};
const HEALTH: HealthResponse = { services: [{ service: "corpus_db", status: "ok", detail: "ok" }], checkedAt: NOW };
const OVERVIEW: OverviewResponse = { range: "7d", generatedAt: NOW, current: TOTALS, previous: TOTALS, daily: [{ day: "2026-12-21", ...TOTALS }] };
const READS: Record<string, unknown> = {
  "/admin/overview?range=7d": OVERVIEW,
  "/admin/to-fix/summary": { questions: 0, documents: 0, conflicts: 0 },
  "/admin/health": HEALTH,
};
const FOLDER = {
  id: "hr", name: "HR policies", state: "connected", autoPublish: { on: false, by: null, stopped: false, held: false }, documents: 12, waiting: false,
  unsynced: false, failingSince: NOW - 5 * 60_000, unpublishedSince: null, issues: [], lastChange: null,
  lastSync: { status: "failed", startedAt: NOW, finishedAt: NOW, error: "No." },
};

const open = async () => render(await OverviewPage({ searchParams: Promise.resolve({}) }));

beforeEach(() => {
  vi.spyOn(console, "error").mockImplementation(() => undefined);
  brain.brainJson.mockImplementation(async (path: string) => READS[path] ?? Promise.reject(new Error(path)));
  brain.brainFetch.mockImplementation(async () => new Response("Not found", { status: 404 }));
});
afterEach(cleanup);

it("reads the connectors and names one that fails, with the way to it", async () => {
  brain.brainFetch.mockImplementation(async (path: string) =>
    Response.json(path === "/admin/connectors/drive" ? { shareAddress: null, folders: [FOLDER] } : { connector: null, keyReady: true }),
  );
  await open();
  expect(screen.getByRole("heading", { name: "1 thing needs a look" })).toBeInTheDocument();
  const problems = within(screen.getByRole("list", { name: "Needs a look" }));
  expect(problems.getByRole("link", { name: /Google Drive, HR policies/ })).toHaveAttribute("href", "/admin/overview?settings=google-drive");
});

it.each([
  ["while a sync runs", "running", 1],
  ["not once it's done", "failed", 0],
])("reads itself again %s", async (_, status, times) => {
  const lastSync = { ...FOLDER.lastSync, status };
  brain.brainFetch.mockImplementation(async (path: string) =>
    Response.json(path === "/admin/connectors/drive" ? { shareAddress: null, folders: [{ ...FOLDER, lastSync }] } : { connector: null, keyReady: true }),
  );
  router.refresh.mockClear();
  vi.useFakeTimers();
  try {
    await open();
    act(() => vi.advanceTimersByTime(READ_AGAIN_MS));
    expect(router.refresh).toHaveBeenCalledTimes(times);
  } finally {
    vi.useRealTimers();
  }
});

it("is healthy where there are no connectors to ask, and not where one couldn't be read", async () => {
  await open();
  expect(screen.getByRole("heading", { name: "Everything is healthy" })).toBeInTheDocument();
  cleanup();
  brain.brainFetch.mockImplementation(async () => new Response("", { status: 500 }));
  await open();
  expect(screen.getByRole("heading", { name: "2 things need a look" })).toBeInTheDocument();
});

it("offers Sign in when the session ended", async () => {
  brain.brainJson.mockRejectedValue(new AppError("AUTH_REQUIRED", "Sign in to continue.", false));
  await open();
  expect(screen.getByRole("alert")).toHaveTextContent("Your session has ended. Sign in to continue.");
  expect(screen.getByRole("button", { name: "Sign in" })).toBeInTheDocument();
  expect(screen.queryByRole("button", { name: "Retry" })).toBeNull();
});
