import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { forgetTitles, knownTitles, loadTitles } from "./title-list";

const answer = (titles: string[]) => Response.json({ titles });
const fetchTitles = vi.fn<() => Promise<Response>>();

beforeEach(() => {
  forgetTitles();
  fetchTitles.mockReset();
  vi.stubGlobal("fetch", fetchTitles);
  vi.useFakeTimers();
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("the titles kept for dictation", () => {
  it("are fetched once, and again after ten minutes", async () => {
    fetchTitles.mockImplementation(async () => answer(["Subprocessor Register"]));
    await loadTitles();
    await loadTitles();
    expect(fetchTitles).toHaveBeenCalledExactlyOnceWith("/api/library/titles");
    expect(knownTitles()).toEqual(["Subprocessor Register"]);
    vi.advanceTimersByTime(10 * 60_000);
    await loadTitles();
    expect(fetchTitles).toHaveBeenCalledTimes(2);
  });

  it("go when who's asking changes, and an answer for the last person never lands", async () => {
    let answered!: (response: Response) => void;
    fetchTitles.mockReturnValueOnce(new Promise((resolve) => (answered = resolve)));
    const asked = loadTitles();
    forgetTitles();
    answered(answer(["Executive Severance Policy"]));
    await asked;
    expect(knownTitles()).toEqual([]);

    fetchTitles.mockResolvedValueOnce(answer(["Travel Policy"]));
    await loadTitles();
    expect(knownTitles()).toEqual(["Travel Policy"]);
    forgetTitles();
    expect(knownTitles()).toEqual([]);
  });

  it("stay empty when they can't be fetched, and the next dictation asks again", async () => {
    const logged = vi.spyOn(console, "error").mockImplementation(() => {});
    fetchTitles.mockResolvedValueOnce(new Response(null, { status: 503 }));
    await loadTitles();
    expect(knownTitles()).toEqual([]);
    expect(logged).toHaveBeenCalled();
    fetchTitles.mockResolvedValueOnce(answer(["Travel Policy"]));
    await loadTitles();
    expect(knownTitles()).toEqual(["Travel Policy"]);
  });
});
