/** Whether the focus an element just got is the keyboard's (`:focus-visible`), not one a click or a closing menu gave. */
export function keyboardFocus(element: Element): boolean {
  try {
    return element.matches(":focus-visible");
  } catch {
    // An engine without :focus-visible: treat every focus as the keyboard's, so what it opens stays reachable.
    return true;
  }
}
