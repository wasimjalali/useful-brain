// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
import type { ReactElement } from "react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

import { AppError } from "@/lib/rag/app-errors";

const brainJson = vi.hoisted(() => vi.fn());
vi.mock("@/lib/cf/brain-client", () => ({ brainJson }));
vi.mock("@/app/shell-data", () => ({ loadShellData: async () => ({ retrievalReady: true }) }));
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: vi.fn() }) }));

import PeoplePage from "./people/page";
import SourcesPage from "./sources/page";
import ToFixPage from "./to-fix/page";

const PAGES: [name: string, page: () => Promise<ReactElement>][] = [
  ["People", PeoplePage],
  ["Sources", () => SourcesPage({ searchParams: Promise.resolve({}) })],
  ["To fix", ToFixPage],
];

beforeEach(() => void vi.spyOn(console, "error").mockImplementation(() => undefined));
afterEach(cleanup);

it.each(PAGES)("%s offers Sign in when the session ended, and Retry for anything else", async (_, page) => {
  brainJson.mockRejectedValue(new AppError("AUTH_REQUIRED", "Sign in to continue.", false));
  render(await page());
  expect(screen.getByRole("alert")).toHaveTextContent("Your session has ended. Sign in to continue.");
  expect(screen.getByRole("button", { name: "Sign in" })).toBeInTheDocument();
  cleanup();
  brainJson.mockRejectedValue(new AppError("INTERNAL_ERROR", "x", true));
  render(await page());
  expect(screen.getByRole("button", { name: "Retry" })).toBeInTheDocument();
});
