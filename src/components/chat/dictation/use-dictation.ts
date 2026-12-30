// The composer's side of dictation. Everything that does the work (ui.tsx and what it imports) loads on the first press
// of the mic, or when the field gets focus on a computer that's set up, so the page's first load carries only this.
import { useCallback, useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore } from "react";

import type { DictationControl } from "./control";
import type { DictationEngine } from "./engine";
import { canDictate, modelKept, roomToWarm } from "./on-this-computer";
import { IDLE_VIEW, type DictationHost } from "./view";

type Parts = typeof import("./ui");

// `typeof window` is a constant in each build, so the server's bundle leaves out the imports behind it (late-parts.tsx).
function browserOnly(): never {
  throw new Error("Dictation was loaded on the server.");
}

let parts: Parts | null = null;
let loading: Promise<Parts> | null = null;
/** A failed load is asked for again by the next press. */
function loadParts(): Promise<Parts> {
  loading ??= (typeof window === "undefined" ? browserOnly() : import("./ui")).then(
    (mod) => (parts = mod),
    (error: unknown) => {
      loading = null;
      throw error;
    },
  );
  return loading;
}

/** The speech model on this computer. One function for the page, so it's one engine for the page. */
const onDevice = (): Promise<DictationEngine> => (typeof window === "undefined" ? browserOnly() : import("./device-engine")).then((mod) => mod.makeDeviceEngine());

const nothing = () => () => {};
const idle = () => IDLE_VIEW;
const yes = () => true;

/** What a page says about dictation. Without it the composer has no mic. */
export interface DictationOption {
  /** Tells the person something while no composer that asked is on the page. */
  notify: (text: string) => void;
  /** Fetches the titles, if they aren't here yet. */
  prepare?: () => void;
  /** The document titles near misses are put right with. */
  titles?: DictationHost["titles"];
  /** The tests' engine. The app's is the speech model on this computer. */
  engine?: () => Promise<DictationEngine>;
}

/** `ui` holds the parts to draw once they're here. `composer` may read anything of the latest render. */
export function useDictation(
  option: DictationOption | undefined,
  composer: Pick<DictationHost, "box" | "field" | "touched" | "boxed" | "set" | "limit"> & { value: string },
) {
  const latest = useRef({ option, composer });
  useLayoutEffect(() => {
    latest.current = { option, composer };
  });
  // The server and the first render show the mic, so it doesn't pop in. A browser that can't dictate takes it away.
  const able = useSyncExternalStore(nothing, canDictate, yes);
  const offered = option !== undefined && able;

  const [control, setControl] = useState<DictationControl | null>(null);
  const made = useRef<DictationControl | null>(null);
  const here = useRef(false);
  const pressing = useRef(false);

  const make = useCallback(() => {
    if (!parts || !here.current || made.current || !latest.current.option) return;
    const now = () => latest.current;
    made.current = new parts.DictationControl({
      box: () => now().composer.box(),
      field: () => now().composer.field(),
      touched: () => now().composer.touched(),
      boxed: () => now().composer.boxed(),
      value: () => now().composer.field()?.value ?? now().composer.value,
      set: (value) => now().composer.set(value),
      limit: now().composer.limit,
      titles: () => now().option?.titles?.() ?? [],
      notify: (text) => now().option?.notify(text),
      engine: now().option?.engine ?? onDevice,
    });
    setControl(made.current);
  }, []);

  useEffect(() => {
    here.current = true;
    // Loaded by another composer already: this one shows a running download on its mic from the start.
    if (offered) make();
    return () => {
      here.current = false;
      made.current?.dispose();
      made.current = null;
      setControl(null);
    };
  }, [make, offered]);

  const press = async () => {
    if (pressing.current) return;
    option?.prepare?.();
    if (!made.current) {
      pressing.current = true;
      try {
        await loadParts();
      } catch (error) {
        console.error(error);
        option?.notify("Couldn't start dictation. Check your connection and try again.");
        return;
      } finally {
        pressing.current = false;
      }
      make();
    }
    await made.current?.press();
  };

  /** The field has focus: on a computer that's set up, everything loads now, so the press answers at once. */
  const warm = async () => {
    if (!offered || option.engine || !(await modelKept())) return;
    latest.current.option?.prepare?.();
    try {
      await loadParts();
    } catch (error) {
      console.error(error); // Nobody pressed anything. The press asks again.
      return;
    }
    make();
    if (roomToWarm()) await made.current?.warm();
  };

  const { value } = composer;
  useEffect(() => made.current?.draftChanged(), [value]);

  const view = useSyncExternalStore(control?.subscribe ?? nothing, control?.view ?? idle, idle);
  return { offered, ui: control ? parts : null, control, view, press, warm, typed: () => made.current?.movedOn() };
}
