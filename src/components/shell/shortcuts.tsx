"use client";

import { useEffect, useRef } from "react";

import { detectMac } from "./platform";

function isEditable(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) {
    return false;
  }
  // The composer is the one text field that still lets ⌘N through.
  if (target.dataset.composer === "true") {
    return false;
  }
  return (
    target.isContentEditable ||
    target.tagName === "INPUT" ||
    target.tagName === "TEXTAREA" ||
    target.tagName === "SELECT"
  );
}

/**
 * True while a Radix layer that owns the keyboard is open: a dialog, sheet, alert dialog or popover. Radix marks its
 * open content with data-state="open" (it sets no aria-modal), and it handles Escape on that layer first.
 */
export function modalLayerOpen(): boolean {
  return (
    document.querySelector('[role="dialog"][data-state="open"], [role="alertdialog"][data-state="open"]') !== null
  );
}

/** Whether the event is this letter: by the key, else by its place on the keyboard when the key isn't a Latin letter (a non-Latin layout). */
function isLetter(event: KeyboardEvent, letter: string): boolean {
  const key = event.key.toLowerCase();
  return key === letter || (!/^[a-z]$/.test(key) && event.code === `Key${letter.toUpperCase()}`);
}

/** ⌘ + letter on a Mac, Ctrl + letter elsewhere, with no other modifier. */
export function isShortcut(event: KeyboardEvent, letter: "k" | "n"): boolean {
  const modifier = detectMac() ? event.metaKey && !event.ctrlKey : event.ctrlKey && !event.metaKey;
  return modifier && !event.altKey && !event.shiftKey && isLetter(event, letter);
}

/**
 * ⌘K opens search from anywhere, a text field included (it means nothing in one); the open search closes itself on
 * ⌘K. ⌘N starts a new chat, from the composer but not from other text fields. Ctrl replaces ⌘ off the Mac. A held key
 * acts once.
 */
export function GlobalShortcuts({
  onNewChat,
  onSearch,
}: {
  onNewChat: () => void;
  onSearch: () => void;
}) {
  const handlers = useRef({ onNewChat, onSearch });
  useEffect(() => {
    handlers.current = { onNewChat, onSearch };
  });

  useEffect(() => {
    function onKey(event: KeyboardEvent) {
      if (event.defaultPrevented) {
        return;
      }
      const search = isShortcut(event, "k");
      if (!search && !isShortcut(event, "n")) {
        return;
      }
      if (!search && isEditable(event.target)) {
        return;
      }
      // An open dialog or sheet owns the keyboard.
      if (modalLayerOpen()) {
        return;
      }
      event.preventDefault();
      if (event.repeat) {
        return;
      }
      if (search) {
        handlers.current.onSearch();
      } else {
        handlers.current.onNewChat();
      }
    }
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  return null;
}
