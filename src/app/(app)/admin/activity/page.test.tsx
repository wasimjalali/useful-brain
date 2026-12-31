import { fireEvent, render as renderAlone, screen, waitFor } from "@testing-library/react";
import { expect, it, vi } from "vitest";

import type { ActivityPage as Rows } from "@/app/admin-insights-actions";
import { shellStub } from "@/components/shell/test-support";

const loadActivity = vi.fn();
const loadTrace = vi.fn();
const loadChanges = vi.fn();
vi.mock("@/app/admin-insights-actions", () => ({
  loadActivityAction: (...a: unknown[]) => loadActivity(...a),
  loadActivityTraceAction: (...a: unknown[]) => loadTrace(...a),
  loadChangesAction: (...a: unknown[]) => loadChanges(...a),
}));
vi.mock("@/lib/cf/brain-client", () => ({
  brainJson: async () => ({ questions: 0, documents: 0, conflicts: 0 }),
}));
vi.mock("@/app/shell-data", async () => ({
  loadShellData: async () => ({ retrievalReady: true, workspace: (await import("@/lib/workspace-branding")).SAMPLE_WORKSPACE_BRANDING }),
}));
vi.mock("next/navigation", () => ({
  useRouter: () => ({ refresh: vi.fn() }),
  useSearchParams: () => new URLSearchParams(window.location.search),
}));

import ActivityPage from "./page";

const wrapper = shellStub(vi.fn());
const render = (ui: React.ReactElement) => renderAlone(ui, { wrapper });

const rows: Rows = {
  rows: [{ id: "a", createdAt: 0, person: "Maya", question: "Question a", outcome: "error", sources: 1, latency: "3.4 s", feedback: "down", feedbackReason: null }],
  filters: [
    { value: "all", label: "All", count: 3 },
    { value: "error", label: "Error", count: 1 },
  ],
  feedbackFilters: [
    { value: "any", label: "Any feedback" },
    { value: "down", label: "Thumbs down", count: 1 },
  ],
  nextCursor: null,
};

it("a refresh after a pick changed the URL keeps the feedback filter and the open row", async () => {
  loadActivity.mockImplementation(async () => ({ ok: true, data: { ...rows } }));
  loadTrace.mockResolvedValue({ ok: true, data: [{ step: "retrieve", detail: "chunks: 6", duration: "420 ms" }] });
  window.history.replaceState(null, "", "/admin/activity");
  const view = render(await ActivityPage({ searchParams: Promise.resolve({}) }));
  fireEvent.click(screen.getByRole("radio", { name: /Error/ }));
  await waitFor(() => expect(window.location.search).toBe("?outcome=error"));
  fireEvent.click(screen.getByRole("radio", { name: /Thumbs down/ }));
  await waitFor(() => expect(loadActivity).toHaveBeenLastCalledWith({ outcome: "error", feedback: "down", cursor: null, range: "7d" }));
  fireEvent.click(screen.getByRole("button", { name: /Question a/ }));
  await waitFor(() => expect(screen.getByText("0.4 s")).toBeInTheDocument());

  view.rerender(await ActivityPage({ searchParams: Promise.resolve({ outcome: "error" }) }));
  expect(screen.getByRole("radio", { name: /Error/ })).toBeChecked();
  expect(screen.getByRole("radio", { name: /Thumbs down/ })).toBeChecked();
  expect(screen.getByText("0.4 s")).toBeInTheDocument();
  expect(loadTrace).toHaveBeenCalledOnce();
});

it("opens the admin changes a link names, and reads no questions for them", async () => {
  loadActivity.mockClear();
  loadChanges.mockResolvedValue({ ok: true, data: { rows: [{ id: "c", createdAt: 0, sentence: "Wasim removed Priya" }], people: [], nextCursor: null } });
  render(await ActivityPage({ searchParams: Promise.resolve({ view: "changes", kind: "people", person: "p-1" }) }));
  expect(screen.getByRole("radio", { name: "Admin changes" })).toBeChecked();
  expect(screen.getByText("Wasim removed Priya")).toBeInTheDocument();
  expect(loadChanges).toHaveBeenCalledExactlyOnceWith({ kind: "people", person: "p-1" });
  expect(loadActivity).not.toHaveBeenCalled();
  await ActivityPage({ searchParams: Promise.resolve({ view: "changes", kind: "secrets", person: "../x" }) });
  expect(loadChanges).toHaveBeenLastCalledWith({ kind: "all", person: null });
});
