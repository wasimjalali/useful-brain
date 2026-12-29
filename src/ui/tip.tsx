"use client";

import {
  cloneElement,
  createContext,
  useContext,
  useState,
  type PointerEvent,
  type ReactElement,
  type ReactNode,
} from "react";

import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from "@/components/ui/tooltip";

import { keyboardFocus } from "./keyboard-focus";

// One Radix provider for a whole table (or any tree) instead of one per hint. A Tip outside one still works: it brings
// its own, so a test render of a single part needs no setup.
const SharedProvider = createContext(false);

/**
 * One tooltip provider for every Tip and TextTip inside it. Each hint keeps its own delay: Radix's skip delay would
 * open every hint at once as the pointer sweeps down a column after the first.
 */
export function TipProvider({ children }: { children: ReactNode }) {
  return (
    <SharedProvider.Provider value>
      <TooltipProvider skipDelayDuration={0}>{children}</TooltipProvider>
    </SharedProvider.Provider>
  );
}

function Hint({ children, text }: { children: ReactElement; text: string }) {
  const shared = useContext(SharedProvider);
  const hint = (
    <Tooltip>
      <TooltipTrigger
        asChild
        // Radix opens on any focus. A click, or a menu handing focus back after a mouse pick, isn't a request for the
        // hint, and an open one takes the next Escape. A prevented focus event is one Radix leaves alone.
        onFocus={(event) => {
          if (!keyboardFocus(event.currentTarget)) event.preventDefault();
        }}
      >
        {children}
      </TooltipTrigger>
      <TooltipContent className="max-w-sm wrap-anywhere">{text}</TooltipContent>
    </Tooltip>
  );
  return shared ? hint : <TooltipProvider>{hint}</TooltipProvider>;
}

/**
 * A hover hint for one element on the base's Radix tooltip, in place of the native `title` attribute: it opens on
 * hover or keyboard focus and the text is announced as the element's description while it shows. With no text it renders the
 * child alone. Use it on controls (an icon button says what it does); for text that may be cut off, use TextTip.
 */
export function Tip({ children, text }: { children: ReactElement; text: string | null | undefined }) {
  if (!text) return children;
  return <Hint text={text}>{children}</Hint>;
}

type HoverProps = { onPointerEnter?: (event: PointerEvent<Element>) => void };

/**
 * The full text of a line that may be cut off, as a hover hint. A long table has one on most cells, so the Radix
 * tooltip mounts only when the pointer first enters, and opens as it moves on, after the usual delay: until then the
 * child renders alone, with no tooltip state per cell. For text that takes no focus (a cell, a line in one): mounting
 * the tooltip remounts the child, which would drop focus from a control. Keyboard users read the text itself.
 */
export function TextTip({ children, text }: { children: ReactElement<HoverProps>; text: string | null | undefined }) {
  const [armed, setArmed] = useState(false);
  if (!text) return children;
  if (armed) return <Hint text={text}>{children}</Hint>;
  const own = children.props;
  return cloneElement(children, {
    onPointerEnter: (event: PointerEvent<Element>) => {
      own.onPointerEnter?.(event);
      setArmed(true);
    },
  });
}
