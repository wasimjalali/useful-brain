export const THEME_STORAGE_KEY = "useful-brain.theme";

/**
 * Pages that always render light, whatever the theme choice: the public landing, and the design check, which shows
 * both themes side by side itself. The base's dark tokens hang off the root's `.dark` class, and a light subtree
 * can't sit inside a dark root, so these pages keep the root light.
 */
export const LIGHT_ONLY_PATHS = ["/open", "/design-check"] as const;

export function isLightOnlyPath(pathname: string): boolean {
  return LIGHT_ONLY_PATHS.some((path) => pathname === path || pathname.startsWith(`${path}/`));
}
