import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { DocumentListError, forgetTitles, knownDocuments, knownTitles, loadTitles, readDocuments } from "./title-list";

const answer = (titles: string[]) => Response.json({ documents: titles.map((title) => ({ id: title, title })) });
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
    const logged = vi.spyOn(console, "error").mockImplementation(() => {});
    const asked = loadTitles();
    forgetTitles();
    answered(answer(["Executive Severance Policy"]));
    await asked;
    expect(logged).toHaveBeenCalledOnce();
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

describe("the documents listed to ask about", () => {
  it("share dictation's read, also one on its way, and are read again once older than asked for", async () => {
    fetchTitles.mockImplementation(async () => answer(["Travel Policy"]));
    const [, listed] = await Promise.all([loadTitles(), readDocuments()]);
    expect(listed).toEqual([{ id: "Travel Policy", title: "Travel Policy" }]);
    expect(fetchTitles).toHaveBeenCalledOnce();
    vi.advanceTimersByTime(61_000);
    await readDocuments();
    expect(fetchTitles).toHaveBeenCalledOnce();
    await readDocuments(60_000);
    expect(fetchTitles).toHaveBeenCalledTimes(2);
  });

  it("say why they can't be read, and keep the last list", async () => {
    fetchTitles.mockResolvedValueOnce(answer(["Travel Policy"]));
    await readDocuments();
    vi.advanceTimersByTime(61_000);
    fetchTitles.mockResolvedValueOnce(new Response(null, { status: 401 }));
    await expect(readDocuments(60_000)).rejects.toEqual(new DocumentListError(401));
    expect(knownDocuments()).toHaveLength(1);
  });
});
