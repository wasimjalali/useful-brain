// What dictation draws in the composer: the layer over the field, the line in the pill, the words below the field, the
// timer, the mic's face and the row over the field. It loads on the first press of the mic, with everything behind it.
import "./dictation.css";

import { useEffect, useLayoutEffect, useRef, useState, type ReactNode, type UIEvent } from "react";

import { CheckIcon, CircleAlertIcon, MicIcon, XIcon } from "@/components/icons";
import { DICTATION_MODEL_SIZE } from "@/lib/dictation/model";
import { DICTATION_LICENSE_PATH } from "@/lib/dictation/papers";
import { Button, IconButton } from "@/ui/button";

import type { DictationControl } from "./control";
import { calm } from "./motion";
import { waterLine, type Hint } from "./rules";
import type { DictationView, SetupStep } from "./view";

export { DictationControl } from "./control";

const FULL_MS = 180;
const LOADING_MS = 260;
const SWELL_MS = 300;
/** The download is most of the way. The rest is the model loading. */
const DOWNLOADED = 0.94;
/** A little over the top, so the swell never shows at the end. */
const FULL = 1.06;

/** The field's words with the voice trace in them, exactly over the field. */
export function Layer({ control }: { control: DictationControl }) {
  const ink = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    control.setInk(ink.current);
    return () => control.setInk(null);
  }, [control]);
  const onScroll = (e: UIEvent<HTMLDivElement>) => {
    e.currentTarget.toggleAttribute("data-scrolled", e.currentTarget.scrollTop > 2);
  };
  return (
    <div aria-hidden="true" className="dictation-view" data-dictation-view="" onScroll={onScroll}>
      <div className="dictation-ink" ref={ink} />
    </div>
  );
}

/** What was last here, so it can fade out with its words. */
function useLast<T>(now: T | null): T | null {
  const [last, setLast] = useState(now);
  if (now !== null && now !== last) setLast(now);
  return now ?? last;
}

/** The two keys go first when the composer is narrow (dictation.css). */
function HintWords({ hint }: { hint: Hint }) {
  return (
    <span className="dictation-words" key={`${hint.lead}|${hint.keys}`}>
      {hint.lead}
      {hint.keys ? <span className="dictation-keys">{hint.lead ? ` ${hint.keys}` : hint.keys}</span> : null}
    </span>
  );
}

/** The empty pill's own line. */
export function Slot({ view, onDismiss }: { view: DictationView; onDismiss: () => void }) {
  const on = view.slot !== null;
  const slot = useLast(view.slot);
  if (!slot) return null;
  const problem = slot.kind === "problem" ? slot.problem : null;
  return (
    <div
      className="dictation-slot"
      data-kind={problem === null ? "hint" : problem.plain ? "plain" : "error"}
      data-on={on || undefined}
      data-traced={(slot.kind === "hint" && slot.traced) || undefined}
    >
      {problem && !problem.plain ? <CircleAlertIcon className="dictation-error" /> : null}
      <span role={on && problem && !problem.plain ? "alert" : undefined}>
        {slot.kind === "hint" ? (
          <HintWords hint={slot.hint} />
        ) : (
          <span className="dictation-words">{slot.problem.text}</span>
        )}
      </span>
      {problem ? (
        <IconButton aria-label="Dismiss" onClick={onDismiss}>
          <XIcon className="size-3.5" />
        </IconButton>
      ) : null}
    </div>
  );
}

/** Bottom left in the box. */
export function Foot({ hint }: { hint: Hint | null }) {
  const words = useLast(hint);
  return (
    <div className="dictation-foot" data-on={hint !== null || undefined}>
      {words ? <HintWords hint={words} /> : null}
    </div>
  );
}

/** Left of the mic while someone talks: Cancel, then the time. */
export function Running({ control, view }: { control: DictationControl; view: DictationView }) {
  return (
    <div className="dictation-running">
      <IconButton aria-label="Cancel dictation" onClick={() => control.cancel()}>
        <XIcon className="dictation-cross size-4" />
      </IconButton>
      <div
        aria-label="Recording time"
        className="dictation-timer"
        data-last={view.lastTen !== null || undefined}
        role="timer"
      >
        {view.timer}
      </div>
    </div>
  );
}

/** The mic, the check it turns into, and the ring round them: the download, or the last 10 seconds. */
export function MicFace({ view }: { view: DictationView }) {
  const ring =
    view.lastTen !== null ? { kind: "last", share: view.lastTen } : view.phase === "recording" ? null : view.ring;
  return (
    <>
      <svg aria-hidden="true" className="dictation-ring" data-kind={ring?.kind} viewBox="0 0 36 36">
        <circle cx="18" cy="18" r="16.5" />
        <circle
          cx="18"
          cy="18"
          pathLength={100}
          r="16.5"
          strokeDasharray={`${((ring?.share ?? 0) * 100).toFixed(2)} 100`}
        />
      </svg>
      <span className="dictation-face">
        <MicIcon className="size-4.5" />
        <CheckIcon className="size-4.5" strokeWidth={2} />
      </span>
    </>
  );
}

/** Over the field: what went wrong, or setting dictation up. */
export function Row({ control, view }: { control: DictationControl; view: DictationView }) {
  const { row } = view;
  if (row === null) return null;
  if (row.kind === "setup") return <Setup control={control} step={row.step} view={view} />;
  return (
    <div className="dictation-row order-first" data-dictation-row="">
      {row.problem.plain ? null : <CircleAlertIcon className="dictation-error" />}
      <span role={row.problem.plain ? undefined : "alert"}>{row.problem.text}</span>
      <IconButton aria-label="Dismiss" onClick={() => control.dismiss()}>
        <XIcon className="size-4" />
      </IconButton>
    </div>
  );
}

function stoppedText(percent: number): [title: string, text: string] {
  if (percent >= 100) return ["Couldn't start dictation", "It's downloaded. Close some tabs, then try again."];
  return [
    "The download stopped",
    percent === 0 ? "Check your connection, then try again" : `${percent}% is saved, so it won't start over`,
  ];
}

/** One panel from the question to "Ready": the words and buttons change in place, and the mic fills as the model arrives. */
function Setup({ control, view, step }: { control: DictationControl; view: DictationView; step: SetupStep }) {
  const percent = Math.floor(view.share * 100);
  const then = view.waiting ? "Then just start talking" : "Keep typing";
  const words: Record<SetupStep, [title: string, text: string]> = {
    ask: ["Set up dictation", `${DICTATION_MODEL_SIZE}, one time. Your voice never leaves this computer.`],
    permission: ["Allow the microphone", "Your browser is asking. The mic is only on while you dictate."],
    down: ["Downloading dictation", `${percent}%, ${view.left}. ${then}`],
    open: ["Almost ready", view.waiting ? then : "Loading it for the first time"],
    go: ["Ready", "Just start talking"],
    offline: ["Paused, you're offline", "It carries on by itself once you're back"],
    failed: stoppedText(percent),
    full: [
      "Not enough space on this computer",
      `Dictation needs ${DICTATION_MODEL_SIZE}. Free some up, then try again.`,
    ],
  };
  const [title, text] = words[step];
  const stopped = step === "failed" || step === "full";
  const act = (label: string, run: () => void, look: "primary" | "secondary" | "ghost", first = false): ReactNode => (
    <Button data-dictation-first={first || undefined} key={label} onClick={run} variant={look}>
      {label}
    </Button>
  );
  const cancel = () => control.cancelSetUp();
  const get = () => void control.getModel();
  return (
    <div
      aria-label="Set up dictation"
      className="dictation-row dictation-setup order-first"
      data-dictation-row=""
      data-step={step}
      role="group"
    >
      <Disc control={control} percent={percent} step={step} />
      <div className="dictation-about">
        {/* Not the line below it, which changes with every percent. */}
        <div role="status">
          <b key={title}>
            {stopped ? <CircleAlertIcon className="dictation-error" /> : null}
            {title}
          </b>
        </div>
        <p key={step}>
          {text}
          {step === "ask" ? (
            <>
              {" "}
              <a className="dictation-licence ub-ring" href={DICTATION_LICENSE_PATH} rel="noreferrer" target="_blank">
                Licence
              </a>
            </>
          ) : null}
        </p>
      </div>
      <div className="dictation-actions">
        {step === "ask"
          ? [act("Not now", () => control.notNow(), "ghost"), act("Download and start", get, "primary", true)]
          : null}
        {stopped ? [act("Cancel", cancel, "ghost"), act("Try again", get, "primary", true)] : null}
        {step === "permission" || step === "down" || step === "open" || step === "offline"
          ? act("Cancel", cancel, "secondary", true)
          : null}
      </div>
    </div>
  );
}

function Disc({ control, step, percent }: { control: DictationControl; step: SetupStep; percent: number }) {
  const disc = useRef<HTMLDivElement>(null);
  const now = useRef(step);
  useLayoutEffect(() => {
    now.current = step;
  });
  // The level follows the bytes, a little behind, with a slow swell only while they arrive. Drawn outside React, frame by frame.
  useEffect(() => {
    let level = control.view().share * DOWNLOADED;
    let swell = 0;
    let last = performance.now();
    let frame = 0;
    const draw = (at: number) => {
      const ms = Math.min(120, Math.max(0, at - last));
      last = at;
      const loading = now.current === "open";
      const goal = loading || now.current === "go" ? FULL : control.view().share * DOWNLOADED;
      // No room for it: nothing is kept, so the mic is empty.
      if (now.current === "full") level = 0;
      else level += (goal - level) * (1 - Math.exp(-ms / (loading ? LOADING_MS : FULL_MS)));
      swell += ((now.current === "down" ? 1 : loading ? 0.6 : 0) - swell) * (1 - Math.exp(-ms / SWELL_MS));
      const line = waterLine(level, calm() ? 0 : swell, at / 1000);
      // The one in the air (motion.ts) is a copy: it fills at the same time.
      const box = disc.current?.closest("form");
      for (const water of box?.querySelectorAll<HTMLElement>(".dictation-water") ?? []) water.style.clipPath = line;
      frame = requestAnimationFrame(draw);
    };
    frame = requestAnimationFrame(draw);
    return () => cancelAnimationFrame(frame);
  }, [control]);
  const measured = step !== "ask" && step !== "permission" && step !== "full";
  return (
    <div
      className="dictation-disc"
      data-full={step === "go" || undefined}
      data-mic-disc=""
      data-still={step === "offline" || step === "failed" || undefined}
      ref={disc}
      {...(measured
        ? { role: "progressbar", "aria-label": "Downloading dictation", "aria-valuenow": percent }
        : { "aria-hidden": true })}
    >
      <span>
        <MicIcon className="size-7" />
      </span>
      <div className="dictation-water">
        <span>
          <MicIcon className="size-7" />
        </span>
      </div>
      <span className="dictation-check">
        <CheckIcon className="size-7.5" />
      </span>
    </div>
  );
}
