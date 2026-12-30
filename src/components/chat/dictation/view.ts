// What the composer draws of a dictation. The composer itself loads this file; everything that changes it
// (control.ts) loads on the first press of the mic.
import type { DictationEngine } from "./engine";
import type { Hint } from "./rules";

/** `asking`: the browser's microphone question is open. `finishing`: the text is on its way. */
export type DictationPhase = "idle" | "asking" | "recording" | "finishing";
/** The setup panel's steps. */
export type SetupStep = "ask" | "permission" | "down" | "open" | "go" | "offline" | "failed" | "full";
export interface Problem {
  text: string;
  /** Nothing went wrong, there was just nothing to write. */
  plain: boolean;
}

export interface DictationView {
  phase: DictationPhase;
  /** The field's words are drawn by the layer over it. `inkHeight` is how tall they are there. */
  layered: boolean;
  inkHeight: number;
  /** The empty pill's own line, in the field's place. */
  slot: { kind: "hint"; hint: Hint; traced: boolean } | { kind: "problem"; problem: Problem } | null;
  /** Bottom left in the box. */
  foot: Hint | null;
  /** The row over the field. */
  row: { kind: "problem"; problem: Problem } | { kind: "setup"; step: SetupStep } | null;
  timer: string;
  /** The last 10 seconds: how much of them is left, 1 to 0. Null before. */
  lastTen: number | null;
  /** The model's download on the mic, for a composer whose panel is closed. */
  ring: { kind: "going" | "waiting" | "stopped"; share: number } | null;
  share: number;
  left: string;
  /** They pressed Download and start and haven't typed since. */
  waiting: boolean;
  /** Set up while they were doing something else: the mic is tinted until it's pressed. */
  armed: boolean;
  micLabel: string;
  /** For a screen reader. */
  said: string;
}

export const IDLE_VIEW: DictationView = {
  phase: "idle",
  layered: false,
  inkHeight: 0,
  slot: null,
  foot: null,
  row: null,
  timer: "0:00",
  lastTen: null,
  ring: null,
  share: 0,
  left: "",
  waiting: false,
  armed: false,
  micLabel: "Dictate",
  said: "",
};

/** Whether dictation needs the box: something stands above or below the field, or words stand beside the trace. */
export const needsBox = (view: DictationView, value: string): boolean =>
  view.row !== null || view.foot !== null || (view.layered && view.phase !== "idle" && value !== "");

/** The composer, as a dictation sees it. */
export interface DictationHost {
  /** The pill or the box, and the field in it. */
  box: () => HTMLElement | null;
  field: () => HTMLTextAreaElement | null;
  /** Whether the field ever had focus, so its caret is where the person left it. */
  touched: () => boolean;
  /** Whether it's the box now. */
  boxed: () => boolean;
  value: () => string;
  set: (value: string) => void;
  /** The most characters a question may have. */
  limit: number;
  /** The titles near misses are put right with. None while they aren't here. */
  titles: () => readonly string[];
  /** Says something when no composer that asked is on the page. */
  notify: (text: string) => void;
  engine: () => Promise<DictationEngine>;
}
