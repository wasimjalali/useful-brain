/**
 * Where the lazy overlays' windows sit. Shared by each overlay and by the loading window the shell shows while that
 * overlay's code arrives, so the two open in the same place. Kept apart from the overlays so the shell can read it
 * without loading their code.
 */
export type OverlayWindow = { top: number; width: number; height?: number };

/** Search grows with its results, so it has no fixed height. Wide enough for the list and its preview side by side. */
export const SEARCH_WINDOW: OverlayWindow = { top: 96, width: 900 };

/** The settings window's one size for every section: the nav and header stay put and only the body scrolls. */
export const SETTINGS_WINDOW = { top: 96, width: 760, height: 600 } as const satisfies OverlayWindow;
