// How the composer moves for a dictation. Two movements: the pill growing into the box (and back), and the mic's trip
// between the bar and the setup panel, one object the whole way, so the eye knows where to press next.
const MS = 420;
const MORPH = "cubic-bezier(.2, .8, .2, 1)";
const RISE = "cubic-bezier(.4, 0, .2, 1)";
const DISC = 56;

export const calm = (): boolean => window.matchMedia("(prefers-reduced-motion: reduce)").matches;

const running = new WeakMap<HTMLElement, Animation[]>();

/**
 * Makes `change` (it changes the composer's layout before it returns) and moves the box there from where it was. Each
 * part marked `data-dictation-moves` goes from its old place under the box's top edge to its new one, on the box's own
 * curve: so Send and the mic never leave the bottom right corner, and the text never jumps. `settled` runs once the new
 * layout is there and before anything moves, to measure it.
 */
export function morph(box: HTMLElement | null, change: () => void, settled?: () => void): void {
  if (!box || calm()) {
    change();
    settled?.();
    return;
  }
  const places = () => {
    const { top } = box.getBoundingClientRect();
    return new Map(
      [...box.querySelectorAll<HTMLElement>("[data-dictation-moves]")].map((el) => [
        el,
        el.getBoundingClientRect().top - top,
      ]),
    );
  };
  // Where things are drawn right now, in the middle of the last move too.
  const from = box.getBoundingClientRect().height;
  const were = places();
  for (const move of running.get(box) ?? []) move.cancel();
  delete box.dataset.morphing;
  change();
  settled?.();
  const to = box.getBoundingClientRect().height;
  const now = places();
  if (Math.abs(from - to) < 0.5) return;
  const timing = { duration: MS, easing: MORPH };
  const moves = [box.animate([{ height: `${from}px` }, { height: `${to}px` }], timing)];
  for (const [el, top] of now) {
    const was = were.get(el);
    if (was !== undefined && Math.abs(was - top) > 0.5) {
      moves.push(el.animate([{ transform: `translateY(${was - top}px)` }, { transform: "none" }], timing));
    }
  }
  running.set(box, moves);
  box.dataset.morphing = "";
  moves[0].onfinish = () => delete box.dataset.morphing;
}

/** Where something is, from the box's bottom right corner: the one point that stays put while the box grows. */
export interface Place {
  right: number;
  bottom: number;
}
export function placeOf(box: HTMLElement, el: Element | null): Place | null {
  if (!el) return null;
  const edge = box.getBoundingClientRect();
  const at = el.getBoundingClientRect();
  return { right: edge.right - at.right + at.width / 2, bottom: edge.bottom - at.bottom + at.height / 2 };
}

/** The panel is gone by the time the mic flies back, so its last look is kept. */
const lastDisc = new WeakMap<HTMLElement, HTMLElement>();
export function keepDisc(box: HTMLElement): void {
  const disc = box.querySelector<HTMLElement>("[data-mic-disc]");
  if (disc) lastDisc.set(box, disc.cloneNode(true) as HTMLElement);
}

/** Flies the mic between the bar and `panel`, the disc's place. `intoCheck`: it's coming back as Finish. */
export function flyMic(box: HTMLElement, panel: Place | null, o: { up: boolean; intoCheck: boolean }): void {
  box.querySelector("[data-mic-flight]")?.remove();
  delete box.dataset.micFlying;
  const mic = box.querySelector<HTMLElement>("[data-composer-mic]");
  const bar = placeOf(box, mic);
  const disc = box.querySelector<HTMLElement>("[data-mic-disc]") ?? lastDisc.get(box);
  if (calm() || !disc || !panel || !mic || !bar) return;
  const flight = document.createElement("div");
  flight.className = "dictation-flight";
  flight.dataset.micFlight = "";
  flight.setAttribute("aria-hidden", "true");
  flight.style.right = `${panel.right - DISC / 2}px`;
  flight.style.bottom = `${panel.bottom - DISC / 2}px`;
  const rider = document.createElement("div");
  const drawn = disc.cloneNode(true) as HTMLElement;
  for (const name of ["role", "aria-label", "aria-valuenow", "data-mic-disc"]) drawn.removeAttribute(name);
  rider.append(drawn);
  flight.append(rider);
  box.append(flight);
  box.dataset.micFlying = "";
  const go = (el: HTMLElement, away: string, easing: string) => {
    const frames = [{ transform: away }, { transform: "none" }];
    return el.animate(o.up ? frames : frames.reverse(), { duration: MS, easing, fill: "both" });
  };
  // Sideways and up on different curves, so the path bends.
  go(flight, `translateX(${panel.right - bar.right}px)`, MORPH);
  const trip = go(rider, `translateY(${panel.bottom - bar.bottom}px) scale(${mic.offsetWidth / DISC})`, RISE);
  if (!o.up) {
    if (o.intoCheck) drawn.dataset.becoming = "check";
    else {
      drawn.animate([{ backgroundColor: "var(--fill)" }, { backgroundColor: "transparent" }], {
        duration: MS,
        easing: "ease",
        fill: "both",
      });
    }
  }
  trip.onfinish = () => {
    flight.remove();
    delete box.dataset.micFlying;
  };
}

/** The row over the field is going: its picture fades where it stood, while the box closes over it. */
export function fadeRow(box: HTMLElement): void {
  const row = box.querySelector<HTMLElement>("[data-dictation-row]");
  if (!row || calm()) return;
  const edge = box.getBoundingClientRect();
  const at = row.getBoundingClientRect();
  const picture = row.cloneNode(true) as HTMLElement;
  picture.classList.add("dictation-leaving");
  picture.inert = true;
  picture.setAttribute("aria-hidden", "true");
  for (const el of [picture, ...picture.querySelectorAll<HTMLElement>("*")]) {
    for (const name of ["role", "id", "data-align", "data-dictation-row", "data-dictation-first", "data-mic-disc"])
      el.removeAttribute(name);
  }
  picture.style.left = `${at.left - edge.left}px`;
  picture.style.bottom = `${edge.bottom - at.bottom}px`;
  picture.style.width = `${at.width}px`;
  picture.style.height = `${at.height}px`;
  box.append(picture);
  picture.animate([{ opacity: 1 }, { opacity: 0 }], { duration: 250, easing: "ease", fill: "forwards" }).onfinish =
    () => picture.remove();
}
