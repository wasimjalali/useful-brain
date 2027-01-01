// The file of each chat, as this tab knows it (decision 0028). It outlives the page that added it, so a file added before
// a chat's first question is still there, still being read, after a look at another page. Signing in or out is a new
// document, which drops it all. Not in the first load, and never asked for while files are off (chat-file-link.ts).
import { SESSION_ENDED } from "@/components/auth/sign-in-again";
import type { ChatFile, ChatFileOfChat, ChatFileReason } from "@/lib/contracts/chat-files";
import { chatFileMessage, chatFileRefusal } from "@/lib/ingest/chat-file-rules";
import { createId } from "@/lib/rag/chat-history";

/** What a notice offers: the same file again, another look at the chat, or sign-in. */
export type NoticeAction = "again" | "recheck" | "sign_in";
export type Notice = { text: string; action: NoticeAction | null };

export type ChatFileView = {
  /** `checking`: whether the chat has a file isn't known yet. `failed`: Brain couldn't read it, or it was never sent. */
  state: "checking" | "none" | "reading" | "ready" | "failed";
  /** The file's id, once Brain has given it one. */
  id: string | null;
  name: string;
  /** It hasn't been sent yet: the last file is still being read, or the chat has no id until its first question ends. */
  waiting: boolean;
  removing: boolean;
  /** It's being removed for the next one, which goes in as soon as it's gone. */
  replacing: boolean;
  /** Brain had the file and couldn't read it. False for one that was never added. */
  unreadable: boolean;
  /** The check takes long enough to say so. */
  slow: boolean;
  /** What went wrong last, and what to do. */
  notice: Notice | null;
  /** The name of a second file, waiting for a yes to take this one's place. */
  offer: string | null;
};

const NONE: ChatFileView = { state: "none", id: null, name: "", waiting: false, removing: false, replacing: false, unreadable: false, slow: false, notice: null, offer: null };

type Entry = {
  view: ChatFileView;
  /** The chat it's in, null before its first question. */
  chatId: string | null;
  /** The file itself, when it was added in this tab: it can be sent again. */
  file: File | null;
  offered: File | null;
  requestId: string;
  /** Goes up with everything that takes over, so an answer to what came before never lands. */
  run: number;
  /** This tab is adding, reading or removing it: a look at the chat would only be older. */
  busy: boolean;
  /** A first question went out with it. It's that chat's from then on, not the blank chat's. */
  asked: boolean;
  /** The request id of the blank chat's first question while it runs: a file added now waits for the chat that makes. */
  asking: string | null;
  /** Brain couldn't say whether the chat has a file, and hasn't since. */
  unchecked: boolean;
};

const SLOW_MS = 1000;
const LOOK_MS = 10_000;
const POLL_MS = 2000;

/** The ones another try can fix. */
const PASSING: ReadonlySet<ChatFileReason> = new Set(["READ_FAILED", "MODELS_UNAVAILABLE", "INTERNAL", "TIMED_OUT", "NOT_RECEIVED", "BUSY", "STILL_READING"]);
/** Said once the file was sent, but before it was read. */
const NOT_TAKEN: ReadonlySet<ChatFileReason> = new Set(["BUSY", "STILL_READING", "DAILY_LIMIT"]);
const CONNECTION_LOST: Notice = { text: "The connection was lost before this file was read. Check it, then try again.", action: "again" };
const FAILED: Notice = { text: "Something went wrong while this file was added.", action: "again" };
const NOT_HERE: Notice = { text: "A file can't be added to this chat right now. An admin may have turned files off. Ask without it, or reload the page to check.", action: null };
const UNCHECKED: Notice = { text: "Couldn't check whether this chat has a file. Until that works, questions go without it.", action: "recheck" };
const SIGNED_OUT: Notice = { text: SESSION_ENDED, action: "sign_in" };

const entries = new Map<string, Entry>();
const listeners = new Set<() => void>();

export function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => void listeners.delete(listener);
}

/** The chat's file. Null when this tab hasn't looked yet. */
export const read = (key: string): ChatFileView | null => entries.get(key)?.view ?? null;

function show(entry: Entry, view: Partial<ChatFileView>): void {
  entry.view = { ...entry.view, ...view };
  for (const listener of listeners) listener();
}

function entryOf(key: string, chatId: string | null): Entry {
  const known = entries.get(key);
  if (known) return known;
  const entry: Entry = { view: NONE, chatId, file: null, offered: null, requestId: "", run: 0, busy: false, asked: false, asking: null, unchecked: false };
  entries.set(key, entry);
  return entry;
}

type Refused = { ok: false; status: number; reason?: ChatFileReason; message?: string };
type Reply<T> = { ok: true; body: T } | Refused;

/** Status 0 is no answer at all: offline, stopped, or cut off halfway. */
async function call<T>(path: string, init: RequestInit = {}): Promise<Reply<T>> {
  try {
    const response = await fetch(`/api/chat-files${path}`, { cache: "no-store", ...init });
    if (response.ok) return { ok: true, body: (await response.json()) as T };
    const refusal = (await response.json().catch(() => null)) as { reason?: ChatFileReason; message?: string } | null;
    return { ok: false, status: response.status, reason: refusal?.reason, message: refusal?.message };
  } catch {
    return { ok: false, status: 0 };
  }
}

const JSON_BODY = { "content-type": "application/json" };
const byId = (id: string) => `/${encodeURIComponent(id)}`;
const erase = (id: string) => call<{ ok: true }>(byId(id), { method: "DELETE", headers: JSON_BODY });

/** Whether the file is off the server, however it got there. */
const isErased = (reply: Reply<unknown>) => reply.ok || reply.status === 404;

/**
 * Brain reads one file of a person at a time, so this tab's wait for each other. A read is never cut off: Brain would
 * refuse the next file until it had given up on this one, minutes later.
 */
let line: Promise<unknown> = Promise.resolve();
/** How many files are in it. */
let inLine = 0;

/** `sent`: Brain had the whole file, so what it says is about reading it. */
function fail(entry: Entry, reply: Refused, sent = false): void {
  const { status, reason, message } = reply;
  const notice: Notice =
    status === 401
      ? SIGNED_OUT
      : reason && message
        ? { text: message, action: entry.file && PASSING.has(reason) ? "again" : null }
        : status === 404
          ? NOT_HERE
          : status === 0
            ? CONNECTION_LOST
            : FAILED;
  const unreadable = sent && reason !== undefined && !NOT_TAKEN.has(reason);
  show(entry, { state: "failed", unreadable, notice });
}

/** Shows the file as Brain has it. */
function settle(entry: Entry, file: ChatFile): void {
  const { id, name, state, failure } = file;
  entry.unchecked = false;
  if (state === "waiting" || state === "reading") {
    show(entry, { ...NONE, state: "reading", id, name, offer: entry.view.offer });
    void follow(entry, id);
    return;
  }
  entry.busy = false;
  show(entry, {
    ...NONE,
    state,
    id,
    name,
    offer: entry.view.offer,
    unreadable: failure !== null,
    notice: failure && { text: failure.message, action: entry.file && PASSING.has(failure.reason) ? "again" : null },
  });
}

const later = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/** A file that's being read without this tab waiting for the answer: another tab's, one from before a reload, or one whose answer was lost. */
async function follow(entry: Entry, id: string): Promise<void> {
  entry.busy = true;
  const run = ++entry.run;
  for (;;) {
    await later(POLL_MS);
    if (entry.run !== run) return;
    const reply = await call<ChatFile>(byId(id));
    if (entry.run !== run) return;
    if (reply.ok) {
      if (reply.body.state === "waiting" || reply.body.state === "reading") continue;
      return settle(entry, reply.body);
    }
    // No answer, or a passing problem: the next look may have one. Brain gives up on a file within minutes.
    if (reply.status === 401 || reply.status === 404) {
      entry.busy = false;
      return fail(entry, reply.status === 401 ? reply : { ...reply, reason: "NOT_RECEIVED", message: chatFileMessage("NOT_RECEIVED") });
    }
  }
}

async function send(entry: Entry, file: File, run: number): Promise<void> {
  const isCurrent = () => entry.run === run;
  if (!isCurrent()) return;
  show(entry, { waiting: false });
  const add = () =>
    call<ChatFile>("", {
      method: "POST",
      headers: JSON_BODY,
      body: JSON.stringify({ requestId: entry.requestId, name: file.name, size: file.size, conversationId: entry.chatId }),
    });
  let reply = await add();
  // Tried again after it failed: Brain answers the same request with the same failure, so this is a new one.
  if (isCurrent() && reply.ok && reply.body.state === "failed") {
    entry.requestId = createId();
    reply = await add();
  }
  if (!isCurrent()) {
    // Removed before Brain had given it an id.
    if (reply.ok) await erase(reply.body.id);
    return;
  }
  if (!reply.ok) {
    entry.busy = false;
    // Another tab added one: this is the second file.
    if (reply.reason === "CHAT_HAS_FILE") {
      entry.file = null;
      entry.offered = file;
      show(entry, { ...NONE, state: "checking", offer: file.name });
      return look(entry);
    }
    return fail(entry, reply);
  }
  const { id } = reply.body;
  show(entry, { id });
  if (reply.body.state !== "waiting") return settle(entry, reply.body);
  const answer = await call<ChatFile>(`${byId(id)}/content`, { method: "PUT", body: file });
  if (!isCurrent()) return;
  if (answer.ok) return settle(entry, answer.body);
  if (answer.reason || (answer.status > 0 && answer.status < 500)) {
    entry.busy = false;
    return fail(entry, answer, true);
  }
  // The answer was lost on its way. The file may be read, or still in the works.
  const known = await call<ChatFile>(byId(id));
  if (!isCurrent()) return;
  if (known.ok && (known.body.state === "ready" || known.body.state === "reading")) return settle(entry, known.body);
  entry.busy = false;
  fail(entry, known.ok || known.status !== 401 ? { ok: false, status: 0 } : known);
}

function start(entry: Entry, file: File, requestId = createId()): void {
  Object.assign(entry, { file, offered: null, requestId, busy: true, asked: false });
  const run = ++entry.run;
  show(entry, { ...NONE, state: "reading", name: file.name, waiting: entry.asking !== null || inLine > 0 });
  // asking() or move() starts it.
  if (entry.asking) return;
  inLine += 1;
  line = line
    .then(() => send(entry, file, run))
    .catch((error: unknown) => {
      console.error("chat_file_add_failed", error);
      if (entry.run !== run) return;
      entry.busy = false;
      fail(entry, { ok: false, status: 500 });
    })
    .finally(() => (inLine -= 1));
}

/**
 * Adds a file. One that can't be read here is refused before it's sent, and a second one waits for a yes. Returns
 * whether it took this file.
 */
export function add(key: string, chatId: string | null, files: readonly File[]): boolean {
  const [file] = files;
  if (!file) return false;
  const entry = entryOf(key, chatId);
  const { state } = entry.view;
  const holds = state === "ready" || state === "reading";
  const reason = chatFileRefusal({ name: file.name.trim(), size: file.size });
  if (files.length > 1 || reason) {
    const why = files.length > 1 ? "One file per chat. Add only the one you want to ask about." : chatFileMessage(reason!);
    // The chat has a file, or may have one: that stays, and the words say which one they're about.
    if (holds || state === "checking") {
      entry.offered = null;
      show(entry, { notice: { text: files.length > 1 ? why : `${file.name} wasn't added. ${why}`, action: null }, offer: null });
      return false;
    }
    entry.run += 1;
    entry.busy = false;
    entry.file = null;
    const name = files.length > 1 ? `${files.length} files` : file.name;
    show(entry, { ...NONE, state: "failed", name, notice: { text: why, action: null } });
    return false;
  }
  if (holds) {
    entry.offered = file;
    show(entry, { offer: file.name, notice: null });
    return false;
  }
  start(entry, file);
  return true;
}

/** Sends the file that failed once more. */
export function again(key: string): void {
  const entry = entries.get(key);
  if (entry?.file) start(entry, entry.file, entry.requestId || undefined);
}

/** The chat's file is gone. The one that waited for its place goes in. */
function makeWay(entry: Entry, notice: Notice | null = null): void {
  const next = entry.offered;
  Object.assign(entry, { file: null, offered: null, busy: false, asked: false });
  if (next) start(entry, next);
  else show(entry, { ...NONE, notice: notice ?? (entry.unchecked ? UNCHECKED : null) });
}

/** Removes the chat's file. Resolves to whether it's gone, and with it what answers quoted from it. */
export async function remove(key: string): Promise<boolean> {
  const entry = entries.get(key);
  return entry ? removeFrom(entry) : false;
}

/** Yes to the second file. Resolves to whether the first one is gone. */
export async function replace(key: string): Promise<boolean> {
  const entry = entries.get(key);
  if (!entry?.offered || entry.view.removing) return false;
  show(entry, { offer: null, replacing: true });
  return removeFrom(entry);
}

async function removeFrom(entry: Entry): Promise<boolean> {
  if (entry.view.removing) return false;
  const { id, state } = entry.view;
  const run = ++entry.run;
  if (!id) {
    makeWay(entry);
    return true;
  }
  entry.busy = true;
  show(entry, { removing: true, notice: null });
  const erasing = erase(id);
  // The next file waits until this one is gone.
  line = Promise.all([line, erasing]);
  const reply = await erasing;
  if (entry.run !== run) return isErased(reply);
  if (isErased(reply)) {
    makeWay(entry);
    return true;
  }
  entry.busy = false;
  const notice = !reply.ok && reply.status === 401 ? SIGNED_OUT : { text: "This file couldn't be removed. Try again.", action: null };
  show(entry, { removing: false, replacing: false, offer: entry.offered?.name ?? null, notice });
  if (state === "reading") void follow(entry, id);
  return false;
}

/** No to the second file. */
export function keep(key: string): void {
  const entry = entries.get(key);
  if (!entry) return;
  entry.offered = null;
  show(entry, { offer: null });
}

export function dismiss(key: string): void {
  const entry = entries.get(key);
  if (entry) show(entry, { notice: null });
}

/** Reads what the chat has. What's shown stays until the answer. */
async function look(entry: Entry): Promise<void> {
  if (entry.busy) return;
  const { id, state } = entry.view;
  if (!entry.chatId && !id) return;
  const run = ++entry.run;
  const slow = state === "checking" ? setTimeout(() => entry.run === run && show(entry, { slow: true }), SLOW_MS) : undefined;
  const signal = AbortSignal.timeout(LOOK_MS);
  const reply = entry.chatId
    ? await call<ChatFileOfChat>(`?conversationId=${encodeURIComponent(entry.chatId)}`, { signal })
    : await call<ChatFile>(byId(id!), { signal });
  clearTimeout(slow);
  if (entry.run !== run) return;
  // Another file was refused while this ran.
  const said = state === "checking" ? entry.view.notice : null;
  if (!reply.ok && reply.status !== 404) {
    if (state !== "checking") return;
    entry.unchecked = true;
    return show(entry, { ...NONE, notice: reply.status === 401 ? SIGNED_OUT : UNCHECKED });
  }
  entry.unchecked = false;
  const found = !reply.ok ? null : "file" in reply.body ? reply.body.file : reply.body;
  // A file of no chat yet that has one now went with a question from the blank chat, here or in another tab.
  const file = !entry.chatId && found?.conversationId ? null : found;
  if (file) {
    // Nothing new, and what was said here since the look began stays.
    if (file.id === id && file.state === entry.view.state) return;
    if (file.id !== id) entry.file = null;
    settle(entry, file);
    if (said && !entry.view.notice) show(entry, { notice: said });
    return;
  }
  const lost =
    state === "ready"
      ? { text: `${entry.view.name} can't be used any more. It was removed, its 24 hours are over or files were turned off. Ask without it, or add it again.`, action: null }
      : null;
  // One that was never added, or a second one that waits, is only known here.
  if (id || state === "checking" || entry.view.notice?.action === "recheck") {
    makeWay(entry, lost ?? said);
  }
}

/** The chat is on screen, or on screen again: another tab may have changed its file. */
export function open(key: string, chatId: string | null): void {
  const known = entries.get(key);
  const entry = known ?? entryOf(key, chatId);
  if (!known) entry.view = chatId ? { ...NONE, state: "checking" } : NONE;
  entry.chatId = chatId;
  if (!known) show(entry, {});
  void look(entry);
}

/** Looks again, for a check that failed. */
export function recheck(key: string): void {
  const entry = entries.get(key);
  if (!entry) return;
  if (entry.view.state === "none") show(entry, { ...NONE, state: "checking" });
  void look(entry);
}

/** A first question goes out with this chat's file. */
export function markAsked(key: string): void {
  const entry = entries.get(key);
  if (entry) entry.asked = true;
}

/** The blank chat's first question runs as `requestId`, or ended (null). One that ended without a chat leaves the file to the blank chat. */
export function asking(key: string, requestId: string | null): void {
  const entry = entryOf(key, null);
  if (entry.asking === requestId) return;
  entry.asking = requestId;
  if (!requestId && entry.file && entry.view.waiting && !entry.view.id) start(entry, entry.file);
}

/** A file the running first question went out without: Brain ties a file to a chat only as it's added, so it's added again. */
const isLate = ({ asked, file, view }: Entry) => !asked && file !== null && (view.state === "ready" || view.state === "reading");

/** The blank chat got its id: its file goes along. */
export function move(from: string, chatId: string): void {
  const entry = entries.get(from);
  entries.delete(from);
  if (!entry) {
    // Nothing to look for in a chat that has just begun.
    return show(entryOf(chatId, chatId), {});
  }
  entry.chatId = chatId;
  entry.asking = null;
  entries.set(chatId, entry);
  show(entry, {});
  if (isLate(entry)) {
    const { id } = entry.view;
    entry.run += 1;
    if (id) line = line.then(() => erase(id));
    start(entry, entry.file!);
  }
}

const leftKey = (requestId: string) => `left:${requestId}`;

/** Keeps a late file, also one taking another's place, for the chat its question makes, which the page won't see. Whether it did. */
function keepForChat(key: string, entry: Entry): boolean {
  const takesPlace = entry.offered !== null && entry.view.removing;
  if (!entry.asking || !(takesPlace || isLate(entry))) return false;
  entries.delete(key);
  entries.set(leftKey(entry.asking), entry);
  return true;
}

/**
 * The first question of a blank chat that was left ended: a file added meanwhile goes to the chat it made. With none, gives
 * the name of the file that goes nowhere.
 */
export function arrive(requestId: string, chatId: string | null): string | null {
  const key = leftKey(requestId);
  const entry = entries.get(key);
  if (!entry) return null;
  if (chatId) {
    move(key, chatId);
    return null;
  }
  const name = entry.offered?.name ?? entry.view.name;
  entry.asking = null;
  forget(key);
  return name;
}

/** The blank chat is left. A file that went out with a question is that chat's, not the next blank one's. */
export function leave(key: string): void {
  const entry = entries.get(key);
  if (entry && !keepForChat(key, entry) && entry.asked) entries.delete(key);
}

/** New chat empties the blank chat: its file goes, unless it's the chat's that a question of it makes. */
export function forget(key: string): void {
  const entry = entries.get(key);
  if (!entry || keepForChat(key, entry)) return;
  entries.delete(key);
  entry.offered = null;
  // Left behind, it would still go within 24 hours.
  if (!entry.asked) void removeFrom(entry).then((gone) => gone || console.error("chat_file_left_behind"));
}
