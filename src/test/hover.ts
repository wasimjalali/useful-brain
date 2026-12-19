import { fireEvent } from "@testing-library/react";

/**
 * Points at an element the way a mouse does: in, then a move, which is what opens a Radix tooltip. A TextTip mounts its
 * tooltip as the pointer comes in, which replaces the element, so `find` runs again for the move.
 */
export function hover(find: () => HTMLElement) {
  fireEvent.pointerEnter(find());
  fireEvent.pointerMove(find());
}
