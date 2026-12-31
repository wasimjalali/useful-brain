import { render, screen } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

import type { EvalRunDetailResponse, EvalRunListItem } from "@/lib/contracts/admin-metrics";
import { AppError } from "@/lib/rag/app-errors";

const brainJson = vi.hoisted(() => vi.fn());
vi.mock("@/lib/cf/brain-client", () => ({ brainJson }));
vi.mock("@/app/shell-data", async () => ({
  loadShellData: async () => ({ retrievalReady: true, workspace: (await import("@/lib/workspace-branding")).SAMPLE_WORKSPACE_BRANDING }),
}));
vi.mock("next/navigation", () => ({
  usePathname: () => "/admin/evals",
  useRouter: () => ({ push: vi.fn(), refresh: vi.fn() }),
  useSearchParams: () => new URLSearchParams(),
}));

import EvalsPage from "./page";

function run(id: string, passed: number, status: EvalRunListItem["status"] = "completed"): EvalRunListItem {
  return {
    id,
    status,
    startedAt: 1000,
    finishedAt: status === "running" ? null : 2000,
    startedBy: "Jordan Ellis",
    total: 12,
    done: 12,
    passed,
    unchecked: 0,
    scored: 12,
    expectedSources: 0,
    expectedCited: 0,
    medianLatencyMs: null,
    answerModel: null,
    corpusGenerationId: null,
    promptVersion: null,
    retrievalConfigVersion: null,
    previousId: null,
  };
}

const newest = run("eval-new", 7);
const older = run("eval-old", 4);
const RUN = "/admin/evals/runs/";

/** Brain as the page sees it. `latest` is the run it opens when the address names none. */
let brain: { runs: EvalRunListItem[]; latest: EvalRunListItem | null | Error };
let calls: string[];

function detail(of: EvalRunListItem): EvalRunDetailResponse {
  return {
    run: of,
    cases: [],
    previous: null,
    newlyFailing: [],
    newlyPassing: [],
    hidden: 0,
    fullCheckPassed: of.status === "completed" ? of.total : null,
  };
}

async function answer(path: string): Promise<unknown> {
  if (path === "/admin/evals/runs") return { runs: brain.runs, askable: 99 };
  if (!path.startsWith(RUN)) throw new Error(`unexpected read: ${path}`);
  const id = path.slice(RUN.length);
  if (id === "latest" && brain.latest instanceof Error) throw brain.latest;
  const found = id === "latest" ? (brain.latest as EvalRunListItem | null) : brain.runs.find((item) => item.id === id);
  if (!found) throw new AppError("NOT_FOUND", "Not found.", false);
  return detail(found);
}

async function open(params: { run?: string } = {}) {
  render(await EvalsPage({ searchParams: Promise.resolve(params) }));
}

const runReads = () => calls.filter((path) => path.startsWith(RUN)).map((path) => path.slice(RUN.length));

beforeEach(() => {
  brain = { runs: [newest, older], latest: newest };
  calls = [];
  vi.spyOn(console, "error").mockImplementation(() => {});
  brainJson.mockReset().mockImplementation((path: string) => {
    calls.push(path);
    return answer(path);
  });
});

afterEach(() => {
  vi.restoreAllMocks();
});

it("asks for the open run together with the list, not after it", async () => {
  let release!: () => void;
  const held = new Promise<void>((resolve) => {
    release = resolve;
  });
  brainJson.mockImplementation(async (path: string) => {
    calls.push(path);
    await held;
    return answer(path);
  });
  const page = EvalsPage({ searchParams: Promise.resolve({}) });
  await vi.waitFor(() => expect(calls).toContain("/admin/evals/runs"));
  const beforeAnyAnswer = [...calls];
  release();
  render(await page);
  expect(beforeAnyAnswer).toContain(`${RUN}latest`);
  expect(runReads()).toEqual(["latest"]);
  expect(screen.getByText("7 of 12 passed")).toBeInTheDocument();
});

it("opens the run the address names in one read", async () => {
  await open({ run: "eval-old" });
  expect(runReads()).toEqual(["eval-old"]);
  expect(screen.getByText("4 of 12 passed")).toBeInTheDocument();
});

it("falls back to the newest finished run when the address names one that isn't there", async () => {
  await open({ run: "eval-gone" });
  expect(runReads()).toEqual(["eval-gone", "eval-new"]);
  expect(screen.getByText("7 of 12 passed")).toBeInTheDocument();
});

it("reads the listed run when another finished in between, so the report matches the list", async () => {
  brain.latest = run("eval-just-finished", 9);
  await open();
  expect(runReads()).toEqual(["latest", "eval-new"]);
  expect(screen.getByText("7 of 12 passed")).toBeInTheDocument();
});

it("says there are no runs yet without logging an error for the missing run", async () => {
  brain = { runs: [], latest: null };
  await open();
  expect(screen.getByText("No eval runs yet")).toBeInTheDocument();
  expect(console.error).not.toHaveBeenCalled();
});

it("reads a run again when it moved on after the list read or before it, so the report matches the list", async () => {
  // The opened run was read while it still had a question to go; the list, read just after, has it finished.
  brain.latest = { ...newest, status: "running", finishedAt: null };
  await open();
  expect(runReads()).toEqual(["latest", "eval-new"]);

  calls = [];
  brain = { runs: [run("eval-now", 5, "running")], latest: { ...run("eval-now", 4, "running"), done: 11, scored: 11 } };
  await open();
  expect(runReads()).toEqual(["latest", "eval-now"]);
});

it("opens the newest finished run when the address names none after all", async () => {
  await open({ run: "" });
  expect(runReads()).toEqual(["latest"]);
  expect(screen.getByText("7 of 12 passed")).toBeInTheDocument();
});

it("falls back to the newest finished run when Brain refuses the address's id", async () => {
  brainJson.mockImplementation(async (path: string) => {
    calls.push(path);
    // "." drops out of the path, so Brain answers a plain-text 404, which brain-client.ts reads as INTERNAL_ERROR.
    if (path === `${RUN}.`) throw new AppError("INTERNAL_ERROR", "The request could not be completed.", false);
    return answer(path);
  });
  await open({ run: "." });
  expect(runReads()).toEqual([".", "eval-new"]);
  expect(screen.getByText("7 of 12 passed")).toBeInTheDocument();
});

it("keeps the list and offers a retry when the run can't load, without asking twice", async () => {
  brain.latest = new AppError("INTERNAL_ERROR", "Down.", true);
  await open();
  expect(screen.getByText("Couldn't load this run.")).toBeInTheDocument();
  expect(screen.getByRole("heading", { name: "Runs" })).toBeInTheDocument();
  expect(runReads()).toEqual(["latest"]);
});
