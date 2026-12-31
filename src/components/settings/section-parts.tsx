import type { ReactNode } from "react";

import { ChevronRightIcon } from "@/components/icons";
import { UsefulBrainMark } from "@/components/useful-brain-logo";
import type { StatusTone } from "@/ui/status";

/**
 * A section's picture, over its controls. Leave `decorative` out where it holds something the controls don't say, so a
 * screen reader reads it.
 */
export function Picture({ decorative = false, children }: { decorative?: boolean; children: ReactNode }) {
  return (
    <div aria-hidden={decorative || undefined} className="ub-set-pic">
      {children}
    </div>
  );
}

/** The frame while what it would show is read, or couldn't be: the controls keep their place under it. */
export function PendingPicture() {
  return (
    <Picture decorative>
      <UsefulBrainMark className="h-10 w-auto opacity-15" />
    </Picture>
  );
}

export function Lockup({ name }: { name: string }) {
  return (
    <span className="ub-set-lockup">
      <UsefulBrainMark />
      <span>{name}</span>
    </span>
  );
}

export function Controls({ children }: { children: ReactNode }) {
  return <div className="ub-set-controls">{children}</div>;
}

export function Rows({ children }: { children: ReactNode }) {
  return (
    <ul className="ub-set-rows" role="list">
      {children}
    </ul>
  );
}

/** One row. With `onOpen` the whole row is the button; otherwise its control, if any, sits at its end. */
export function Row({
  tile,
  title,
  note,
  noteId,
  tone,
  onOpen,
  focusKey,
  children,
}: {
  tile: ReactNode;
  title: ReactNode;
  note: ReactNode;
  /** For a control that the note describes. */
  noteId?: string;
  tone?: StatusTone;
  onOpen?: () => void;
  /** Names the button for whoever gives it focus back. */
  focusKey?: string;
  children?: ReactNode;
}) {
  const text = (
    <>
      {tile}
      <div>
        <b>{title}</b>
        <small data-tone={tone} id={noteId}>{note}</small>
      </div>
    </>
  );
  return (
    <li>
      {onOpen ? (
        <button className="ub-set-row ub-ring" data-focus-key={focusKey} onClick={onOpen} type="button">
          {text}
          <ChevronRightIcon />
        </button>
      ) : (
        <div className="ub-set-row">
          {text}
          {children}
        </div>
      )}
    </li>
  );
}

/** Still rows in the place of the real ones. */
export function RowsPending({ rows }: { rows: number }) {
  return (
    <div role="status">
      <span className="sr-only">Loading settings</span>
      <div aria-hidden="true" className="ub-set-rows">
        {Array.from({ length: rows }, (_, index) => (
          <div className="ub-set-row" key={index}>
            <span className="size-9 shrink-0 rounded-lg bg-fill" />
            <div className="flex h-9 flex-col justify-center gap-2">
              <span className="ub-set-bar w-32" />
              <span className="ub-set-bar w-48" />
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}
