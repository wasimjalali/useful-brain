// Which the person used last. `:focus-visible` alone isn't enough: a menu button cancels the mouse's own focus, so
// after a mouse pick Chrome can still report the focus handed back to it as visible.
let pointerUsedLast = false;
if (typeof document !== "undefined") {
  document.addEventListener("pointerdown", () => (pointerUsedLast = true), true);
  document.addEventListener("keydown", () => (pointerUsedLast = false), true);
}

/** Whether the focus an element just got is the keyboard's, not one a click or a closing menu gave. */
export function keyboardFocus(element: Element): boolean {
  if (pointerUsedLast) return false;
  try {
    return element.matches(":focus-visible");
  } catch {
    // An engine without :focus-visible: the last input alone decides.
    return true;
  }
}
