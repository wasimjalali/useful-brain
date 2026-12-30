// What the composer talks to when someone dictates. The app's engine runs the speech model on this computer
// (device-engine.ts); the tests run a scripted one (scripted-engine.ts) behind the same interface.

/**
 * `none`: not set up here. `down`: downloading. `open`: everything is here and the model is loading. `offline`,
 * `failed`, `full`: a download that stopped, and why. `unable`: this browser can't start the model. `ready`: set up.
 */
export type ModelState = "none" | "down" | "open" | "offline" | "failed" | "full" | "unable" | "ready";

export interface ModelStatus {
  state: ModelState;
  /** How much of the download is here, 0 to 1. */
  share: number;
  /** "about 10 seconds left", while it downloads. */
  left: string;
}

/**
 * Why the engine couldn't do it. `unable`: this browser can't run the model. `memory`: the computer has none left for
 * it. `damaged`: a file on this computer can't be read (it's deleted, and dictation has to be set up again). `network`:
 * a part of it couldn't be fetched. `loading`: the model wasn't loaded in a fair time. `slow`: no text in a fair time.
 * `stopped`: the worker died, or anything else.
 */
export type EngineFault = "unable" | "memory" | "damaged" | "network" | "loading" | "slow" | "stopped";

export class DictationFailed extends Error {
  constructor(
    readonly fault: EngineFault,
    message: string,
  ) {
    super(message);
    this.name = "DictationFailed";
  }
}

/** Someone talking. */
export interface Listening {
  /** How loud it is now, 0 to 1. */
  level(): number;
  /** Turns the microphone off and answers everything that was said, "" for nothing. Rejects with a DictationFailed. */
  finish(): Promise<string>;
  /** Turns the microphone off and drops the sound. */
  cancel(): void;
}

export interface ListeningEvents {
  /** The microphone went away by itself (unplugged, or taken by the system). */
  onEnd(): void;
  /** The model can't load, heard while the person still talks. */
  onFail(error: unknown): void;
}

export interface DictationEngine {
  /** Asks this computer whether the model is here. Settles before the first press is answered. */
  ready(): Promise<void>;
  /** Loads the model ahead of a press, if it's on this computer. */
  warm(): void;
  status(): ModelStatus;
  subscribe(changed: () => void): () => void;
  /** Starts the download, or carries on with one that stopped. */
  download(): void;
  /** Stops the download and deletes what arrived. */
  cancelDownload(): void;
  /** Opens the microphone. Rejects with the browser's own error. */
  listen(events: ListeningEvents): Promise<Listening>;
}
