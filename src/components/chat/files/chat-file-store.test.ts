import { afterEach, beforeEach, expect, it, vi } from "vitest";

import { CHAT_FILE_MAX_BYTES, type ChatFile } from "@/lib/contracts/chat-files";
import { chatFileMessage } from "@/lib/ingest/chat-file-rules";

import * as store from "./chat-file-store";

type Sent = { method: string; path: string; json: Record<string, unknown> | null };
type Answer = Response | Promise<Response> | Error;

let sent: Sent[];
/** What Brain answers, by "METHOD path"; ids and queries are left out of the path. */
let brain: Record<string, (request: Sent, init: RequestInit) => Answer>;
let chats = 0;
let KEY: string;

const file = (over: Partial<ChatFile> = {}): ChatFile => ({
  id: "cf-1", conversationId: KEY, name: "contract.pdf", size: 5, state: "ready", failure: null, addedAt: 1, expiresAt: 2, ...over,
});
const refused = (reason: Parameters<typeof chatFileMessage>[0], status = 422) =>
  Response.json({ code: "FILE_REFUSED", reason, message: chatFileMessage(reason) }, { status });
const gone = () => Response.json({ code: "NOT_FOUND", message: "x" }, { status: 404 });
const pick = (name = "contract.pdf", bytes = "hello") => new File([bytes], name);
const view = (key = KEY) => store.read(key);
const settled = () => vi.waitFor(() => expect(view()?.state).not.toMatch(/checking|reading/));
const calls = () => sent.map(({ method, path }) => `${method} ${path}`);
/** A chat whose check found nothing. */
async function emptyChat() {
  store.open(KEY, KEY);
  await settled();
  sent = [];
}

beforeEach(() => {
  KEY = `chat-${++chats}`;
  sent = [];
  brain = {
    "GET ?": () => Response.json({ file: null }),
    "GET /id": () => Response.json(file()),
    "POST ": () => Response.json(file({ state: "waiting" })),
    "PUT /id/content": () => Response.json(file()),
    "DELETE /id": () => Response.json({ ok: true }),
  };
  vi.stubGlobal("fetch", async (url: string, init: RequestInit = {}) => {
    const path = url.replace("/api/chat-files", "");
    const request = { method: init.method ?? "GET", path, json: typeof init.body === "string" ? JSON.parse(init.body) : null };
    sent.push(request);
    const answer = await brain[`${request.method} ${path.replace(/^\/cf-[^/]+/, "/id").replace(/\?.*/, "?")}`](request, init);
    if (answer instanceof Error) throw answer;
    return answer;
  });
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

it("adds a file: its room, then its bytes, then it's ready", async () => {
  await emptyChat();
  store.add(KEY, KEY, [pick()]);
  expect(view()).toMatchObject({ state: "reading", name: "contract.pdf" });
  await settled();
  expect(view()).toMatchObject({ state: "ready", id: "cf-1", notice: null });
  expect(calls()).toEqual(["POST ", "PUT /cf-1/content"]);
  expect(sent[0].json).toEqual({ requestId: expect.any(String), name: "contract.pdf", size: 5, conversationId: KEY });
});

it.each([
  ["type", pick("payroll.xlsx"), "UNSUPPORTED_FORMAT"],
  ["emptiness", pick("a.pdf", ""), "EMPTY_FILE"],
  ["size", Object.defineProperty(pick("a.pdf"), "size", { value: CHAT_FILE_MAX_BYTES + 1 }), "FILE_TOO_LARGE"],
] as const)("refuses a file for its %s before anything is sent", async (_, bad, reason) => {
  await emptyChat();
  store.add(KEY, KEY, [bad]);
  expect(view()).toMatchObject({ state: "failed", unreadable: false, notice: { text: chatFileMessage(reason), action: null } });
  expect(sent).toEqual([]);
});

it("keeps the chat's file when the next one can't be added", async () => {
  await emptyChat();
  store.add(KEY, KEY, [pick()]);
  await settled();
  store.add(KEY, KEY, [pick("payroll.xlsx")]);
  const refusal = `payroll.xlsx wasn't added. ${chatFileMessage("UNSUPPORTED_FORMAT")}`;
  expect(view()).toMatchObject({ state: "ready", id: "cf-1", offer: null, notice: { text: refusal } });
  store.add(KEY, KEY, [pick("a.pdf"), pick("b.pdf")]);
  expect(view()).toMatchObject({ state: "ready", notice: { text: expect.stringContaining("One file per chat") } });
});

it("a full day is said before the file is sent, and nothing offers to try again", async () => {
  await emptyChat();
  brain["POST "] = () => refused("DAILY_LIMIT", 429);
  store.add(KEY, KEY, [pick()]);
  await settled();
  expect(view()).toMatchObject({ state: "failed", unreadable: false, notice: { text: chatFileMessage("DAILY_LIMIT"), action: null } });
  expect(calls()).toEqual(["POST "]);
});

it("a file that can't be read says why, and a passing problem can be tried again as a new request", async () => {
  await emptyChat();
  brain["PUT /id/content"] = () => refused("NO_TEXT");
  store.add(KEY, KEY, [pick()]);
  await settled();
  expect(view()).toMatchObject({ state: "failed", unreadable: true, notice: { text: chatFileMessage("NO_TEXT"), action: null } });

  brain["PUT /id/content"] = () => refused("READ_FAILED");
  store.add(KEY, KEY, [pick()]);
  await settled();
  expect(view()).toMatchObject({ notice: { text: chatFileMessage("READ_FAILED"), action: "again" } });
  // Brain answers the same request with the same failure.
  const first = sent.at(-2)!.json!.requestId;
  brain["POST "] = ({ json }) => Response.json(json!.requestId === first ? file({ state: "failed" }) : file({ state: "waiting" }));
  brain["PUT /id/content"] = () => Response.json(file());
  sent = [];
  store.again(KEY);
  await settled();
  expect(view()).toMatchObject({ state: "ready", notice: null });
  expect(sent.filter(({ method }) => method === "POST").map(({ json }) => json!.requestId === first)).toEqual([true, false]);
});

it("offline halfway, it says so and sends the same request again", async () => {
  await emptyChat();
  brain["PUT /id/content"] = () => new TypeError("offline");
  brain["GET /id"] = () => new TypeError("offline");
  store.add(KEY, KEY, [pick()]);
  await settled();
  expect(view()).toMatchObject({ state: "failed", unreadable: false, notice: { text: expect.stringContaining("connection was lost"), action: "again" } });
  brain["PUT /id/content"] = () => Response.json(file());
  store.again(KEY);
  await settled();
  expect(view()?.state).toBe("ready");
  const ids = sent.flatMap(({ method, json }) => (method === "POST" ? [json!.requestId] : []));
  expect(new Set(ids).size).toBe(1);
});

it("when only the answer was lost, it takes the file Brain has read", async () => {
  await emptyChat();
  brain["PUT /id/content"] = () => new Response("bad gateway", { status: 502 });
  store.add(KEY, KEY, [pick()]);
  await settled();
  expect(view()).toMatchObject({ state: "ready", id: "cf-1" });
});

it("an ended session offers sign-in", async () => {
  await emptyChat();
  brain["POST "] = () => Response.json({ code: "AUTH_REQUIRED" }, { status: 401 });
  store.add(KEY, KEY, [pick()]);
  await settled();
  expect(view()?.notice?.action).toBe("sign_in");
});

it("removes the file, and says when it couldn't", async () => {
  await emptyChat();
  store.add(KEY, KEY, [pick()]);
  await settled();
  brain["DELETE /id"] = () => new Response(null, { status: 503 });
  expect(await store.remove(KEY)).toBe(false);
  expect(view()).toMatchObject({ state: "ready", removing: false, notice: { text: "This file couldn't be removed. Try again." } });
  brain["DELETE /id"] = () => Response.json({ ok: true });
  expect(await store.remove(KEY)).toBe(true);
  expect(view()?.state).toBe("none");
});

/** Brain while it reads one file: it refuses the next one until that read has ended, also when the file was removed. */
function readsOneAtATime() {
  let open = false;
  let made = 0;
  const finish: Array<() => void> = [];
  brain["POST "] = ({ json }) => (open ? refused("STILL_READING", 409) : Response.json(file({ id: `cf-${++made}`, name: String(json!.name), state: "waiting" })));
  brain["PUT /id/content"] = ({ path }, init) =>
    new Promise((resolve) => {
      open = true;
      const end = () => ((open = false), resolve(Response.json(file({ id: path.split("/")[1], name: (init.body as File).name }))));
      finish.push(end);
      // A page that goes away leaves the read open in Brain.
      init.signal?.addEventListener("abort", () => resolve(Response.error()));
    });
  return finish;
}

it.each([
  ["replaced", async () => (store.add(KEY, KEY, [pick("right.pdf")]), await store.replace(KEY))],
  ["removed", async () => (await store.remove(KEY), store.add(KEY, KEY, [pick("right.pdf")]))],
])("a file %s while it's read: the next one waits until that read ends, and says so", async (_, change) => {
  await emptyChat();
  const finish = readsOneAtATime();
  store.add(KEY, KEY, [pick("wrong.pdf")]);
  await vi.waitFor(() => expect(finish).toHaveLength(1));
  expect(view()?.waiting).toBe(false);
  await change();
  expect(view()).toMatchObject({ state: "reading", name: "right.pdf", waiting: true });
  expect(calls()).toEqual(["POST ", "PUT /cf-1/content", "DELETE /cf-1"]);
  finish[0]();
  await vi.waitFor(() => expect(finish).toHaveLength(2));
  expect(view()).toMatchObject({ state: "reading", waiting: false });
  finish[1]();
  await settled();
  expect(view()).toMatchObject({ state: "ready", id: "cf-2", name: "right.pdf" });
});

it("while a file makes way for the next one it says so, and when it can't go the offer stands", async () => {
  await emptyChat();
  store.add(KEY, KEY, [pick()]);
  await settled();
  store.add(KEY, KEY, [pick("offer.docx")]);
  let answer!: (response: Response) => void;
  brain["DELETE /id"] = () => new Promise((resolve) => (answer = resolve));
  const replacing = store.replace(KEY);
  expect(view()).toMatchObject({ removing: true, replacing: true, offer: null });
  answer(new Response(null, { status: 503 }));
  expect(await replacing).toBe(false);
  expect(view()).toMatchObject({ state: "ready", name: "contract.pdf", removing: false, replacing: false, offer: "offer.docx" });
});

it("a file added while the last one is being removed takes its place", async () => {
  await emptyChat();
  store.add(KEY, KEY, [pick()]);
  await settled();
  let answer!: (response: Response) => void;
  brain["DELETE /id"] = () => new Promise((resolve) => (answer = resolve));
  const removing = store.remove(KEY);
  store.add(KEY, KEY, [pick("offer.docx")]);
  answer(Response.json({ ok: true }));
  await removing;
  expect(view()).toMatchObject({ state: "reading", name: "offer.docx" });
  await settled();
});

it("a wrong file while a saved chat is checked says so, and the chat's own file still shows", async () => {
  let answer!: (response: Response) => void;
  brain["GET ?"] = () => new Promise((resolve) => (answer = resolve));
  store.open(KEY, KEY);
  await vi.waitFor(() => expect(answer).toBeDefined());
  store.add(KEY, KEY, [pick("payroll.xlsx")]);
  const notice = { text: expect.stringMatching(/^payroll\.xlsx wasn't added/), action: null };
  expect(view()).toMatchObject({ state: "checking", notice });
  answer(Response.json({ file: file() }));
  await settled();
  expect(view()).toMatchObject({ state: "ready", name: "contract.pdf", notice });
});

it("removed before Brain had named it, it's deleted as soon as it's named", async () => {
  await emptyChat();
  let answer!: (response: Response) => void;
  brain["POST "] = () => new Promise((resolve) => (answer = resolve));
  store.add(KEY, KEY, [pick()]);
  await vi.waitFor(() => expect(sent).toHaveLength(1));
  expect(await store.remove(KEY)).toBe(true);
  expect(view()?.state).toBe("none");
  answer(Response.json(file({ state: "waiting" })));
  await vi.waitFor(() => expect(calls()).toEqual(["POST ", "DELETE /cf-1"]));
});

it("a second file waits for a yes, and takes the place of the first only once that's gone", async () => {
  await emptyChat();
  store.add(KEY, KEY, [pick()]);
  await settled();
  sent = [];
  store.add(KEY, KEY, [pick("offer.docx")]);
  expect(view()).toMatchObject({ state: "ready", name: "contract.pdf", offer: "offer.docx" });
  store.keep(KEY);
  expect(view()).toMatchObject({ state: "ready", name: "contract.pdf", offer: null });
  expect(sent).toEqual([]);

  store.add(KEY, KEY, [pick("offer.docx")]);
  brain["POST "] = () => Response.json(file({ id: "cf-2", name: "offer.docx", state: "waiting" }));
  brain["PUT /id/content"] = () => Response.json(file({ id: "cf-2", name: "offer.docx" }));
  expect(await store.replace(KEY)).toBe(true);
  await settled();
  expect(view()).toMatchObject({ state: "ready", id: "cf-2", name: "offer.docx" });
  expect(calls()).toEqual(["DELETE /cf-1", "POST ", "PUT /cf-2/content"]);
});

it("another tab's file shows, with the offer to replace it", async () => {
  await emptyChat();
  brain["POST "] = () => refused("CHAT_HAS_FILE", 409);
  brain["GET ?"] = () => Response.json({ file: file({ id: "cf-9", name: "theirs.pdf" }) });
  store.add(KEY, KEY, [pick()]);
  await vi.waitFor(() => expect(view()?.state).toBe("ready"));
  expect(view()).toMatchObject({ id: "cf-9", name: "theirs.pdf", offer: "contract.pdf" });
});

it("finds a saved chat's file, and follows one that's still being read", async () => {
  vi.useFakeTimers();
  brain["GET ?"] = () => Response.json({ file: file({ state: "reading" }) });
  store.open(KEY, KEY);
  expect(view()?.state).toBe("checking");
  await vi.advanceTimersByTimeAsync(0);
  expect(view()?.state).toBe("reading");
  brain["GET /id"] = () => Response.json(file({ state: "reading" }));
  await vi.advanceTimersByTimeAsync(2000);
  expect(view()?.state).toBe("reading");
  brain["GET /id"] = () => gone();
  await vi.advanceTimersByTimeAsync(2000);
  expect(view()).toMatchObject({ state: "failed", notice: { text: chatFileMessage("NOT_RECEIVED"), action: null } });
});

it("says that it's checking only once that takes long, and lets questions go when it can't", async () => {
  vi.useFakeTimers();
  let answer!: (response: Response) => void;
  brain["GET ?"] = () => new Promise((resolve) => (answer = resolve));
  store.open(KEY, KEY);
  expect(view()).toMatchObject({ state: "checking", slow: false });
  await vi.advanceTimersByTimeAsync(1000);
  expect(view()?.slow).toBe(true);
  answer(new Response(null, { status: 503 }));
  await vi.advanceTimersByTimeAsync(0);
  expect(view()).toMatchObject({ state: "none", slow: false, notice: { action: "recheck" } });
  brain["GET ?"] = () => Response.json({ file: null });
  store.recheck(KEY);
  await vi.advanceTimersByTimeAsync(0);
  expect(view()).toMatchObject({ state: "none", notice: null });
});

it("a look that finds the same file keeps what was just said: closing the window that picks a file starts one", async () => {
  await emptyChat();
  store.add(KEY, KEY, [pick()]);
  await settled();
  let answer!: (response: Response) => void;
  brain["GET ?"] = () => new Promise((resolve) => (answer = resolve));
  store.open(KEY, KEY);
  await vi.waitFor(() => expect(answer).toBeDefined());
  store.add(KEY, KEY, [pick("payroll.xlsx")]);
  answer(Response.json({ file: file() }));
  await new Promise((resolve) => setTimeout(resolve));
  expect(view()).toMatchObject({ state: "ready", notice: { text: expect.stringMatching(/^payroll\.xlsx wasn't added/) } });
});

it("a file that's gone since says so on the next look, and a failed look changes nothing", async () => {
  await emptyChat();
  store.add(KEY, KEY, [pick()]);
  await settled();
  brain["GET ?"] = () => new Response(null, { status: 503 });
  store.open(KEY, KEY);
  await vi.waitFor(() => expect(calls().at(-1)).toMatch(/^GET \?/));
  expect(view()).toMatchObject({ state: "ready", notice: null });
  brain["GET ?"] = () => Response.json({ file: null });
  store.open(KEY, KEY);
  await vi.waitFor(() => expect(view()?.state).toBe("none"));
  expect(view()?.notice?.text).toMatch(/^contract\.pdf can't be used any more/);
});

it("a blank chat's file outlives the page, goes with its first question and isn't the next blank chat's", async () => {
  const blank = `blank-${KEY}`;
  store.open(blank, null);
  expect(sent).toEqual([]);
  brain["GET /id"] = () => Response.json(file({ conversationId: null }));
  store.add(blank, null, [pick()]);
  await vi.waitFor(() => expect(view(blank)?.state).toBe("ready"));
  expect(sent[0].json!.conversationId).toBeNull();
  store.leave(blank);
  store.open(blank, null);
  expect(view(blank)?.state).toBe("ready");
  store.markAsked(blank);
  store.move(blank, KEY);
  expect([view(blank), view()?.id]).toEqual([null, "cf-1"]);

  store.add(blank, null, [pick()]);
  await vi.waitFor(() => expect(view(blank)?.state).toBe("ready"));
  store.markAsked(blank);
  store.leave(blank);
  expect(view(blank)).toBeNull();
  expect(calls()).not.toContain("DELETE /cf-1");
});

it("New chat deletes the blank chat's file, unless a question went out with it", async () => {
  const blank = `blank-${KEY}`;
  for (const asked of [true, false]) {
    store.add(blank, null, [pick()]);
    await vi.waitFor(() => expect(view(blank)?.state).toBe("ready"));
    if (asked) store.markAsked(blank);
    store.forget(blank);
    expect(view(blank)).toBeNull();
    expect(calls().includes("DELETE /cf-1")).toBe(!asked);
  }
});

it("a file added while a blank chat's first question runs is sent once: to the chat that question makes", async () => {
  const blank = `blank-${KEY}`;
  store.asking(blank, "ask-1");
  store.add(blank, null, [pick()]);
  await new Promise((resolve) => setTimeout(resolve));
  expect(view(blank)).toMatchObject({ state: "reading", waiting: true });
  expect(sent).toEqual([]);
  store.move(blank, KEY);
  await settled();
  expect(view()).toMatchObject({ state: "ready", id: "cf-1" });
  expect(calls()).toEqual(["POST ", "PUT /cf-1/content"]);
  expect(sent[0].json!.conversationId).toBe(KEY);
});

it("when that question ends without a chat, the file is the blank chat's", async () => {
  const blank = `blank-${KEY}`;
  store.asking(blank, "ask-1");
  store.add(blank, null, [pick()]);
  store.asking(blank, null);
  await vi.waitFor(() => expect(view(blank)?.state).toBe("ready"));
  expect(calls()).toEqual(["POST ", "PUT /cf-1/content"]);
  expect(sent[0].json!.conversationId).toBeNull();
});

it("a file the first question went out without is added again for the chat it made", async () => {
  const blank = `blank-${KEY}`;
  store.add(blank, null, [pick()]);
  await vi.waitFor(() => expect(view(blank)?.state).toBe("ready"));
  sent = [];
  store.move(blank, KEY);
  await settled();
  expect(calls()).toEqual(["DELETE /cf-1", "POST ", "PUT /cf-1/content"]);
  expect(sent[1].json!.conversationId).toBe(KEY);
});

it.each([
  ["left", (blank: string) => store.leave(blank)],
  ["emptied by New chat", (blank: string) => store.forget(blank)],
])("a file added while the first question runs waits for that chat when the page is %s", async (_how, go) => {
  const blank = `blank-${KEY}`;
  store.asking(blank, `ask-${KEY}`);
  store.add(blank, null, [pick()]);
  go(blank);
  expect(view(blank)).toBeNull();
  // The next blank chat asks and gets its id first.
  store.asking(blank, "ask-other");
  store.move(blank, `${KEY}-other`);
  expect(view(`${KEY}-other`)?.state).toBe("none");
  expect(sent).toEqual([]);
  expect(store.arrive(`ask-${KEY}`, KEY)).toBeNull();
  await settled();
  expect(view()).toMatchObject({ state: "ready", id: "cf-1" });
  expect(calls()).toEqual(["POST ", "PUT /cf-1/content"]);
  expect(sent[0].json!.conversationId).toBe(KEY);
});

it("names a file whose chat never came, and adds it to no other", async () => {
  const blank = `blank-${KEY}`;
  store.asking(blank, `ask-${KEY}`);
  store.add(blank, null, [pick()]);
  store.leave(blank);
  expect(store.arrive(`ask-${KEY}`, null)).toBe("contract.pdf");
  expect(store.arrive(`ask-${KEY}`, KEY)).toBeNull();
  expect([view(blank), view(), sent]).toEqual([null, null, []]);
});

it.each([true, false])("a file replacing the question's own when the page is left still goes to that chat (removed first: %s)", async (removedFirst) => {
  const blank = `blank-${KEY}`;
  store.add(blank, null, [pick()]);
  await vi.waitFor(() => expect(view(blank)?.state).toBe("ready"));
  store.markAsked(blank);
  store.asking(blank, `ask-${KEY}`);
  let erased!: () => void;
  brain["DELETE /id"] = () => new Promise((resolve) => (erased = () => resolve(Response.json({ ok: true }))));
  store.add(blank, null, [pick("offer.docx")]);
  const replacing = store.replace(blank);
  await vi.waitFor(() => expect(erased).toBeDefined());
  store.leave(blank);
  expect(view(blank)).toBeNull();
  sent = [];
  brain["PUT /id/content"] = () => Response.json(file({ name: "offer.docx" }));
  if (removedFirst) {
    erased();
    await replacing;
  }
  expect(store.arrive(`ask-${KEY}`, KEY)).toBeNull();
  erased();
  await vi.waitFor(() => expect(view()).toMatchObject({ state: "ready", name: "offer.docx" }));
  expect(calls()).toEqual(["POST ", "PUT /cf-1/content"]);
  expect(sent[0].json!.conversationId).toBe(KEY);
});
