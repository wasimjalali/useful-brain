import { act, fireEvent } from "@testing-library/react";

/**
 * Focuses an element and says which kind of focus it got. jsdom's `:focus-visible` doesn't follow the browser's rule,
 * so the answer is set on the element: the real rule is checked in e2e/.
 */
export function focusAs(input: "keyboard" | "mouse", element: HTMLElement) {
  const matches = element.matches.bind(element);
  element.matches = ((selector: string) =>
    selector === ":focus-visible" ? input === "keyboard" : matches(selector)) as typeof element.matches;
  if (input === "keyboard") fireEvent.keyDown(document.body, { key: "Tab" });
  act(() => element.focus());
}
