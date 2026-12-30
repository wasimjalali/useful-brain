// One composer's dictation: the press, the recording, the text landing, and setting the model up the first time.
import { flushSync } from "react-dom";

import { cleanDictation } from "@/lib/dictation/clean";
import { correctTitles, titleNames } from "@/lib/dictation/titles";

import { DictationFailed, type DictationEngine, type Listening } from "./engine";
import { FieldLayer } from "./field-layer";
import { closeMicrophone, COULD_NOT, microphonePermission, microphoneProblem, openMicrophone } from "./microphone";
import { fadeRow, flyMic, keepDisc, morph, placeOf } from "./motion";
import {
  ALMOST_MS,
  CAP_MS,
  fitText,
  hintFor,
  LAST_MS,
  NO_SEND_MS,
  NOBODY_MS,
  startsByItself,
  timerFor,
  VOICE,
  type Hint,
  type Landing,
} from "./rules";
import { IDLE_VIEW, type DictationHost, type DictationView, type Problem, type SetupStep } from "./view";

const NOTHING_HEARD = "Didn't hear anything. Try again, a little closer to the microphone.";
const CANNOT_RUN = "This browser can't run dictation. Use a current Chrome or Edge.";
const OFFLINE_FIRST = "You're offline. Connect to the internet once to set up dictation.";
const COULD_NOT_START = "Couldn't start dictation. Check your connection and try again.";
const FAULTS = {
  unable: CANNOT_RUN,
  memory: "Couldn't start dictation. Close some tabs, then try again.",
  damaged: "Dictation's files on this computer were damaged. Press the mic to set it up again.",
  network: COULD_NOT_START,
  loading: "Dictation took too long to load on this computer. Close some tabs, then try again.",
  slow: "That took too long on this computer. Try again with a shorter question.",
  stopped: "Dictation stopped working. Try again.",
} as const;

const note = (lead: string): Hint => ({ lead, keys: "" });
const READY_WAITING = "Dictation is ready. Press the mic to talk";
const READY_MS = 850;
const READY_NOTE_MS = 7_000;
const NOTE_MS = 4_000;
const TICK_MS = 100;
/** How long the trace takes to close, and a little more. */
const CLOSED_MS = 260;
/** The level follows a voice up fast and down slowly, so the trace reads as speech and not as noise. */
const RISE_MS = 35;
const FALL_MS = 110;
/** A problem line fits the pill from this width. In a narrower one it gets a row, where it can wrap. */
const PROBLEM_WIDTH = 620;

const problemOf = (error: unknown): string => (error instanceof DictationFailed ? FAULTS[error.fault] : COULD_NOT);

/** The composer that asked for the model, while it's on the page: it says when the model is ready. With none, a toast does. */
let asker: DictationControl | null = null;
const askFor = (control: DictationControl): void => {
  asker = control;
};
const controls = new Set<DictationControl>();
const engines = new WeakMap<DictationHost["engine"], Promise<DictationEngine>>();

/** One engine for the page. The first call also starts telling every composer how the download goes. */
function theEngine({ engine: make, notify }: DictationHost): Promise<DictationEngine> {
  const made = engines.get(make);
  if (made) return made;
  const engine = make().then((e) => {
    let was = e.status().state;
    e.subscribe(() => {
      const { state } = e.status();
      const finished = state === "ready" && was === "open";
      was = state;
      // Read first: the composer that asked lets go of it as it hears.
      const nobody = asker === null;
      for (const control of controls) control.modelChanged(finished && control === asker);
      if (finished && nobody) notify("Dictation is ready");
    });
    return e;
  });
  engines.set(make, engine);
  engine.catch(() => engines.delete(make));
  return engine;
}

/** Something open over the page, or another field: its Enter and Escape are its own, and so is the focus. */
function busyElsewhere(at: EventTarget | null, box: HTMLElement | null): boolean {
  if (!(at instanceof HTMLElement) || box?.contains(at)) return false;
  return (
    at.isContentEditable ||
    at.closest("input, textarea, select, [role=dialog], [role=alertdialog], [role=menu], [role=listbox]") !== null
  );
}

export class DictationControl {
  private now: DictationView = IDLE_VIEW;
  private readonly listeners = new Set<() => void>();
  private readonly host: DictationHost;
  /** Set once the engine is here. */
  private engine: DictationEngine | null = null;
  private listening: Listening | null = null;
  private layer: FieldLayer | null = null;
  private ink: HTMLElement | null = null;
  private readonly inkSize = new ResizeObserver(() => this.measureInk());
  /** Goes up whenever what was running is over: an answer that comes later is dropped. */
  private turn = 0;
  private selection = { start: 0, end: 0 };
  private startedAt = 0;
  private level = 0;
  private drawnAt = 0;
  private heard = false;
  private byItself = false;
  /** "Start talking" stands beside the trace. The empty pill says it in its own line instead. */
  private cued = false;
  private capped = false;
  private frame = 0;
  private tick: ReturnType<typeof setInterval> | undefined;
  private readonly timers = new Map<string, ReturnType<typeof setTimeout>>();
  private landing = false;
  private gone = false;

  constructor(host: DictationHost) {
    this.host = host;
    controls.add(this);
    document.addEventListener("pointerdown", this.pressedOutside, true);
    // A composer that comes to the page while the model downloads shows it on its mic. A failure is told on the press.
    void theEngine(host).then(
      (e) => {
        if (this.gone) return;
        this.engine = e;
        this.modelChanged(false);
      },
      () => {},
    );
  }

  view = (): DictationView => this.now;
  subscribe = (changed: () => void): (() => void) => {
    this.listeners.add(changed);
    return () => {
      this.listeners.delete(changed);
    };
  };
  private set(change: Partial<DictationView>): void {
    this.now = { ...this.now, ...change };
    for (const changed of this.listeners) changed();
  }
  /** A change that may turn the pill into the box, or back. */
  private move(change: Partial<DictationView>): void {
    morph(this.host.box(), () => flushSync(() => this.set(change)));
  }
  private later(name: string, ms: number, act: () => void): void {
    clearTimeout(this.timers.get(name));
    this.timers.set(name, setTimeout(act, ms));
  }
  private forget(...names: string[]): void {
    for (const name of names) clearTimeout(this.timers.get(name));
  }

  get busy(): boolean {
    return this.now.phase !== "idle";
  }
  /** The empty pill: what there is to say goes in the field's own line. */
  private get atRest(): boolean {
    return !this.host.boxed() && this.host.value() === "";
  }

  /** The layer's words (ui.tsx mounts them with the first view that needs them). */
  setInk = (ink: HTMLElement | null): void => {
    this.inkSize.disconnect();
    this.ink = ink;
    if (ink) this.inkSize.observe(ink);
  };
  private measureInk(): void {
    const height = this.layer?.height ?? 0;
    if (height !== this.now.inkHeight) this.set({ inkHeight: height });
  }

  /** Loads the model ahead of a press, if it's on this computer. */
  async warm(): Promise<void> {
    try {
      const engine = await theEngine(this.host);
      await engine.ready();
      engine.warm();
    } catch (error) {
      console.error(error); // Nobody asked for anything yet. The press asks again, and says what's wrong.
    }
  }

  // ---------- the press ----------

  async press(): Promise<void> {
    if (this.now.phase === "recording") {
      void this.finish();
      return;
    }
    if (this.busy) return;
    this.clearProblem();
    this.turn += 1;
    const { turn } = this;
    try {
      this.engine = await theEngine(this.host);
      await this.engine.ready();
    } catch (error) {
      console.error(error);
      if (turn === this.turn) this.problem({ text: COULD_NOT_START, plain: false });
      return;
    }
    // The first check for the model takes a moment.
    if (turn !== this.turn || this.gone) return;
    const { state } = this.engine.status();
    if (state === "unable") {
      this.problem({ text: CANNOT_RUN, plain: false });
      return;
    }
    if (state === "ready") {
      await this.record(false);
      return;
    }
    if (state === "none" && !navigator.onLine) {
      this.problem({ text: OFFLINE_FIRST, plain: false });
      return;
    }
    for (const other of controls) if (other !== this) other.closePanel();
    askFor(this);
    this.setUp(state === "none" ? "ask" : state);
    // The mic they pressed is in the panel now, so the keyboard goes there too.
    this.host.box()?.querySelector<HTMLElement>("[data-dictation-first]")?.focus({ preventScroll: true });
  }

  /** The caret's place counts when the person put it there. In a draft they haven't touched yet, text goes at the end. */
  private placeInDraft(): { start: number; end: number } {
    const field = this.host.field();
    const value = this.host.value();
    if (field && this.host.touched()) {
      return { start: field.selectionStart, end: field.selectionEnd };
    }
    return { start: value.length, end: value.length };
  }

  private async record(byItself: boolean): Promise<void> {
    const { limit, value } = this.host;
    const place = this.placeInDraft();
    if (value().length - (place.end - place.start) >= limit - 1) {
      this.problem({
        text: `Your question is already ${limit.toLocaleString("en-US")} characters. Shorten it, then dictate.`,
        plain: true,
      });
      return;
    }
    this.turn += 1;
    const { turn } = this;
    for (const other of controls) if (other !== this && other.busy) void other.finish();
    this.forget("foot");
    this.move({ phase: "asking", armed: false, waiting: false, foot: null, slot: null, said: "" });
    this.listenForKeys(true);
    let listening: Listening;
    try {
      listening = await this.engine!.listen({
        onEnd: () => {
          if (turn === this.turn) void this.finish();
        },
        onFail: (error) => {
          if (turn === this.turn) this.fail(error);
        },
      });
    } catch (error) {
      if (turn !== this.turn) return;
      this.over();
      this.problem({ text: microphoneProblem(error), plain: false });
      return;
    }
    if (turn !== this.turn) {
      listening.cancel();
      return;
    }
    this.listening = listening;
    this.byItself = byItself;
    this.heard = false;
    this.capped = false;
    this.level = 0;
    this.startedAt = this.drawnAt = performance.now();
    this.selection = this.placeInDraft();
    const draft = value();
    this.cued = byItself && !this.atRest && this.selection.end === draft.length;
    const hint = hintFor({ ms: 0, heard: false, byItself, cued: this.cued });
    const scrolled = this.host.field()?.scrollTop ?? 0;
    this.move({
      phase: "recording",
      layered: true,
      timer: timerFor(0),
      lastTen: null,
      micLabel: "Finish",
      ...(this.atRest ? { slot: { kind: "hint", hint, traced: true } } : { foot: hint }),
      said: "Recording. Press Enter to finish, Escape to cancel.",
    });
    this.drawDraft(this.startedAt);
    if (this.cued) this.layer?.startCue("Start talking");
    if (this.ink) this.ink.parentElement!.scrollTop = scrolled;
    this.host.box()?.querySelector<HTMLElement>("[data-composer-mic]")?.focus({ preventScroll: true });
    // The clock keeps time in a tab at the back, where nothing is drawn.
    this.tick = setInterval(() => this.keepTime(), TICK_MS);
    this.frame = requestAnimationFrame(this.draw);
  }

  /** Draws the draft with the trace in it, opening from `openedAt`. */
  private drawDraft(openedAt: number): void {
    if (!this.ink) return;
    this.layer?.clear();
    this.layer = new FieldLayer(this.ink, this.host.value(), this.selection.start, this.selection.end);
    this.layer.turn(true, openedAt);
    this.measureInk();
  }

  private readonly draw = (at: number): void => {
    const ms = Math.min(120, Math.max(0, at - this.drawnAt));
    this.drawnAt = at;
    const goal = this.now.phase === "recording" ? (this.listening?.level() ?? 0) : 0;
    this.level += (goal - this.level) * (1 - Math.exp(-ms / (goal > this.level ? RISE_MS : FALL_MS)));
    this.layer?.draw(this.level, at);
    if (this.now.layered) this.frame = requestAnimationFrame(this.draw);
  };

  private keepTime(): void {
    if (this.now.phase !== "recording") return;
    const ms = performance.now() - this.startedAt;
    if (ms >= CAP_MS) {
      this.capped = true;
      void this.finish();
      return;
    }
    if (!this.heard && (this.listening?.level() ?? 0) > VOICE) {
      this.heard = true;
      this.layer?.dropCue();
    }
    if (this.byItself && !this.heard && ms > NOBODY_MS) {
      this.cancel();
      this.waitForPress();
      return;
    }
    const hint = hintFor({ ms, heard: this.heard, byItself: this.byItself, cued: this.cued });
    const timer = timerFor(ms);
    const lastTen = ms >= LAST_MS ? (CAP_MS - ms) / (CAP_MS - LAST_MS) : null;
    const { slot, foot } = this.now;
    const shown = slot?.kind === "hint" ? slot.hint : foot;
    if (
      timer === this.now.timer &&
      lastTen === this.now.lastTen &&
      shown?.lead === hint.lead &&
      shown.keys === hint.keys
    )
      return;
    this.set({ timer, lastTen, ...(slot?.kind === "hint" ? { slot: { ...slot, hint } } : { foot: hint }) });
  }

  // ---------- the text ----------

  private async finish(): Promise<void> {
    if (this.now.phase !== "recording" || !this.listening) return;
    const { turn, listening } = this;
    this.layer?.dropCue();
    this.layer?.turn(false, performance.now());
    // In the box the words beside the trace keep their room, so nothing moves twice.
    this.set({ phase: "finishing", slot: null, foot: null, lastTen: null, micLabel: "Dictate" });
    this.later("almost", ALMOST_MS, () => {
      this.layer?.waiting(true);
      const hint = note("Almost there");
      this.set(this.atRest ? { slot: { kind: "hint", hint, traced: false } } : { foot: hint });
    });
    let heard: string;
    try {
      heard = cleanDictation((await listening.finish()).trim());
    } catch (error) {
      if (turn !== this.turn) return;
      console.error(error);
      this.fail(error);
      return;
    }
    if (turn !== this.turn) return;
    if (!/[\p{L}\p{N}]/u.test(heard)) {
      this.over();
      this.problem({ text: NOTHING_HEARD, plain: true });
      return;
    }
    this.land(heard);
  }

  /** The field holds the text, the caret and focus before anything moves, so typing never waits for the animation. */
  private land(heard: string): void {
    const { start, end } = this.selection;
    const titles = this.host.titles();
    const names = titleNames(titles);
    const fit = (said: string) => fitText(this.host.value(), said, start, end, names, this.host.limit);
    const corrected = correctTitles(heard, titles);
    const steps = corrected === heard ? [fit(heard)] : [fit(heard), fit(corrected)];
    const last = steps[steps.length - 1];
    const field = this.host.field();
    const away = busyElsewhere(document.activeElement, this.host.box());
    const foot = last.cut
      ? note(`Your dictation was cut to fit ${this.host.limit.toLocaleString("en-US")} characters`)
      : this.capped
        ? note("Stopped at one minute")
        : null;
    this.stopRunning();
    this.landing = true;
    morph(this.host.box(), () => {
      // First, so the field takes text again.
      flushSync(() =>
        this.set({ phase: "idle", slot: null, foot, said: `${foot ? `${foot.lead}. ` : ""}Text added.` }),
      );
      if (field && !away) field.focus({ preventScroll: true });
      const typed = field !== null && !away && typeInto(field, start, end, steps);
      if (!typed) flushSync(() => this.host.set(last.value));
      if (!away) field?.setSelectionRange(last.caret, last.caret);
    });
    this.landing = false;
    this.holdEnterAWhile();
    if (foot) this.later("foot", NOTE_MS, () => this.move({ foot: null }));
    if (!this.layer) {
      this.unlayer();
      return;
    }
    const ms = this.layer.write(last.text);
    this.measureInk();
    for (const event of ["keydown", "pointerdown", "input", "paste"]) {
      field?.addEventListener(event, this.unlayer, { capture: true });
    }
    this.later("unlayer", ms + 40, this.unlayer);
  }

  /** The real field shows again. */
  private readonly unlayer = (): void => {
    this.forget("unlayer");
    const field = this.host.field();
    for (const event of ["keydown", "pointerdown", "input", "paste"]) {
      field?.removeEventListener(event, this.unlayer, { capture: true });
    }
    if (!this.now.layered) return;
    cancelAnimationFrame(this.frame);
    if (field && this.ink) field.scrollTop = this.ink.parentElement!.scrollTop;
    this.layer?.clear();
    this.layer = null;
    this.set({ layered: false, inkHeight: 0 });
  };

  cancel(): void {
    if (!this.busy) return;
    const { layered } = this.now;
    this.listening?.cancel();
    this.stopRunning();
    this.layer?.close(performance.now());
    this.move({
      phase: "idle",
      slot: null,
      foot: null,
      lastTen: null,
      micLabel: this.idleLabel(),
      said: "Dictation cancelled",
    });
    const field = this.host.field();
    if (field && layered && !busyElsewhere(document.activeElement, this.host.box())) {
      field.focus({ preventScroll: true });
      field.setSelectionRange(this.selection.start, this.selection.end);
    }
    if (layered) this.later("unlayer", CLOSED_MS, this.unlayer);
  }

  /** Ends a dictation that has no text to land. */
  private over(): void {
    this.stopRunning();
    this.move({ phase: "idle", slot: null, foot: null, lastTen: null, micLabel: this.idleLabel() });
    this.unlayer();
    // Focus is still on the mic, which a second Enter would press.
    this.holdEnterAWhile();
  }
  private fail(error: unknown): void {
    this.listening?.cancel();
    this.over();
    this.problem({ text: problemOf(error), plain: false });
  }

  private stopRunning(): void {
    this.turn += 1;
    this.listening = null;
    clearInterval(this.tick);
    this.forget("almost");
    this.listenForKeys(false);
  }

  /** The draft changed under a recording (a question that never went out came back): the trace goes to its new end. */
  draftChanged(): void {
    if (this.landing || !this.now.layered || !this.busy) return;
    this.selection = this.placeInDraft();
    const field = this.host.field();
    if (document.activeElement !== field) {
      const end = this.host.value().length;
      this.selection = { start: end, end };
    }
    const { slot } = this.now;
    if (slot?.kind === "hint" && !this.atRest) this.move({ slot: null, foot: slot.hint });
    this.drawDraft(this.now.phase === "recording" ? 0 : performance.now());
    if (this.now.phase === "finishing") this.layer?.turn(false, 0);
  }

  // ---------- the keys ----------

  /** A quick second Enter, or one still held, does nothing. */
  private holdEnterAWhile(): void {
    window.addEventListener("keydown", this.holdEnter, true);
    this.later("enter", NO_SEND_MS, () => window.removeEventListener("keydown", this.holdEnter, true));
  }
  private readonly holdEnter = (e: KeyboardEvent): void => {
    if (e.key !== "Enter" || e.shiftKey || e.isComposing || busyElsewhere(e.target, this.host.box())) return;
    e.preventDefault();
    e.stopPropagation();
    if (e.repeat) this.holdEnterAWhile();
  };
  /** Ahead of the field, wherever focus is, so Enter can't send. */
  private listenForKeys(on: boolean): void {
    window[on ? "addEventListener" : "removeEventListener"]("keydown", this.key as EventListener, true);
  }
  private readonly key = (e: KeyboardEvent): void => {
    if (busyElsewhere(e.target, this.host.box())) return;
    if (e.key === "Escape") {
      e.preventDefault();
      e.stopPropagation();
      this.cancel();
    } else if (e.key === "Enter" && !e.isComposing) {
      // Cancel, Stop and any other button they moved to is what their Enter is for.
      const button = e.target instanceof HTMLElement ? e.target.closest("button, a") : null;
      if (button && !button.matches("[data-composer-mic]")) return;
      e.preventDefault();
      e.stopPropagation();
      void this.finish();
    }
  };

  // ---------- what went wrong ----------

  private problem(problem: Problem): void {
    if (problem.plain) this.set({ said: problem.text });
    if (this.atRest && (this.host.box()?.offsetWidth ?? 0) >= PROBLEM_WIDTH)
      this.set({ slot: { kind: "problem", problem } });
    else this.setRow({ kind: "problem", problem });
  }
  private clearProblem(): void {
    if (this.now.slot && !this.busy) this.set({ slot: null });
    if (this.now.row?.kind === "problem") this.setRow(null);
  }
  dismiss(): void {
    this.clearProblem();
    this.host.field()?.focus({ preventScroll: true });
  }

  /** They typed or sent something: whatever the bar was saying has been read, and dictation no longer starts by itself. */
  movedOn(): void {
    if (this.landing) return;
    this.clearProblem();
    if (this.now.foot !== null && !this.busy) this.move({ foot: null });
    if (!this.now.waiting) return;
    this.set({ waiting: false });
    if (this.panel === "go") this.waitForPress();
  }

  // ---------- the first time ----------

  private get panel(): SetupStep | null {
    return this.now.row?.kind === "setup" ? this.now.row.step : null;
  }

  private setRow(row: DictationView["row"]): void {
    const box = this.host.box();
    const wasUp = this.panel !== null;
    const isUp = row?.kind === "setup";
    const place = box && wasUp ? placeOf(box, box.querySelector("[data-mic-disc]")) : null;
    if (box && wasUp) keepDisc(box);
    if (box && row === null) fadeRow(box);
    const pressed = document.activeElement;
    const leaves = row === null && pressed instanceof HTMLElement && pressed.closest("[data-dictation-row]") !== null;
    morph(
      box,
      () => flushSync(() => this.set({ row })),
      () => {
        if (!box || wasUp === isUp) return;
        const panel = isUp ? placeOf(box, box.querySelector("[data-mic-disc]")) : place;
        flyMic(box, panel, { up: isUp, intoCheck: this.now.waiting && !isUp });
      },
    );
    // A focused button that's taken away would drop focus to the page.
    if (leaves) this.host.field()?.focus({ preventScroll: true });
  }
  private setUp(step: SetupStep): void {
    this.setRow({ kind: "setup", step });
  }
  private closePanel(): void {
    if (this.panel !== null) this.setRow(null);
  }

  notNow(): void {
    this.closePanel();
    if (asker === this) asker = null;
  }

  /** "Download and start", and "Try again". The browser asks for the microphone now, so nothing interrupts the start later. */
  async getModel(): Promise<void> {
    this.turn += 1;
    const { turn } = this;
    // From the press: whatever they type after it, even while the browser asks, means they've moved on.
    this.set({ waiting: true });
    this.host.field()?.focus({ preventScroll: true });
    if ((await microphonePermission()) !== "granted" && turn === this.turn) this.setUp("permission");
    try {
      closeMicrophone(await openMicrophone());
    } catch (error) {
      if (turn !== this.turn) return;
      this.set({ waiting: false });
      this.closePanel();
      this.problem({ text: microphoneProblem(error), plain: false });
      return;
    }
    if (turn !== this.turn) return;
    this.engine!.download();
  }

  cancelSetUp(): void {
    this.turn += 1;
    this.set({ waiting: false });
    // Both first: a model that goes while they still wait for it went by itself (modelChanged).
    if (asker === this) asker = null;
    this.closePanel();
    this.engine!.cancelDownload();
    this.host.field()?.focus({ preventScroll: true });
  }

  modelChanged(finished: boolean): void {
    if (!this.engine) return;
    const { state, share, left } = this.engine.status();
    const kind =
      state === "down" || state === "open"
        ? "going"
        : state === "offline"
          ? "waiting"
          : state === "failed" || state === "full"
            ? "stopped"
            : null;
    const wasOnItsWay = this.now.ring !== null;
    this.set({ share, left, ring: kind && { kind, share } });
    if (!this.busy) this.set({ micLabel: this.idleLabel() });
    if (finished) {
      void this.modelReady();
      return;
    }
    // Its files were damaged, and are gone. They didn't cancel, so it's news to them.
    if (state === "none" && wasOnItsWay && asker === this) {
      asker = null;
      this.set({ waiting: false });
      this.closePanel();
      this.problem({ text: FAULTS.damaged, plain: false });
      return;
    }
    // The panel follows the download, once the microphone question is out of the way.
    if (this.panel === null || this.panel === state || this.panel === "go") return;
    if (state === "unable") {
      this.set({ waiting: false });
      this.closePanel();
      this.problem({ text: CANNOT_RUN, plain: false });
    } else if (state !== "none" && state !== "ready") this.setUp(state);
  }

  private idleLabel(): string {
    const status = this.engine?.status();
    const percent = Math.floor((status?.share ?? 0) * 100);
    switch (status?.state) {
      case "down":
        return `Setting up, ${percent}%`;
      case "open":
        return "Almost ready";
      case "offline":
        return `Setup paused, ${percent}%`;
      case "failed":
      case "full":
        return "Setup stopped";
      default:
        return "Dictate";
    }
  }

  private async modelReady(): Promise<void> {
    asker = null;
    this.turn += 1;
    const { turn } = this;
    this.set({ said: "Dictation is ready" });
    const microphone = await microphonePermission();
    if (turn !== this.turn) return;
    const go = (): boolean =>
      startsByItself({
        panelOpen: this.panel !== null,
        typed: !this.now.waiting,
        inFront: !document.hidden,
        microphone,
      });
    if (!go()) {
      this.waitForPress();
      return;
    }
    this.setUp("go");
    this.later("go", READY_MS, () => {
      if (turn !== this.turn) return;
      // Asked again: they may have typed or left while it said "Ready".
      if (!go()) {
        this.waitForPress();
        return;
      }
      this.closePanel();
      void this.record(true);
    });
  }

  /** Set up, but they're typing or gone: the mic waits, tinted, and the composer says so where there's room. */
  private waitForPress(): void {
    this.forget("go");
    this.closePanel();
    const hint = note(READY_WAITING);
    this.set({ armed: true, waiting: false });
    if (this.atRest) this.set({ slot: { kind: "hint", hint, traced: false } });
    else if (this.host.boxed()) this.set({ foot: hint });
    this.later("foot", READY_NOTE_MS, () => {
      if (this.now.slot?.kind === "hint" && this.now.slot.hint === hint) this.set({ slot: null });
      if (this.now.foot === hint) this.move({ foot: null });
    });
  }

  /** A press outside the composer closes the panel. The download carries on, shown on the mic. */
  private readonly pressedOutside = (e: PointerEvent): void => {
    if (this.panel === null || this.host.box()?.contains(e.target as Node)) return;
    this.set({ waiting: false });
    if (this.panel === "go") this.waitForPress();
    else this.closePanel();
  };

  /** The composer left the page: the microphone goes off, and nothing lands anywhere. */
  dispose(): void {
    this.gone = true;
    if (this.busy) {
      this.listening?.cancel();
      this.stopRunning();
    }
    this.turn += 1;
    cancelAnimationFrame(this.frame);
    for (const timer of this.timers.values()) clearTimeout(timer);
    this.layer?.clear();
    this.inkSize.disconnect();
    document.removeEventListener("pointerdown", this.pressedOutside, true);
    window.removeEventListener("keydown", this.holdEnter, true);
    controls.delete(this);
    if (asker === this) asker = null;
  }
}

/**
 * Types each step in place of the last, as the browser's own edits, so Undo brings back what was heard and then the
 * draft. Answers false when the browser won't: the caller sets the text itself.
 */
function typeInto(field: HTMLTextAreaElement, start: number, end: number, steps: readonly Landing[]): boolean {
  if (typeof document.execCommand !== "function") return false;
  let to = end;
  for (const { value, inserted } of steps) {
    if (inserted === "") continue;
    field.setSelectionRange(start, to);
    if (!document.execCommand("insertText", false, inserted) || field.value !== value) return false;
    to = start + inserted.length;
  }
  return true;
}
