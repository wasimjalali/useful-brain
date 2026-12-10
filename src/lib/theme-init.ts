import { LIGHT_ONLY_PATHS, THEME_STORAGE_KEY } from "./theme-key";

/**
 * Inline script for <head>: runs before first paint. Must match readTheme/applyTheme in theme.ts: the root gets
 * `.dark` for a stored dark choice, or for system (no or unknown stored value) when the OS prefers dark, except on a
 * light-only page. Blocked storage reads as system.
 */
export const THEME_INIT_SCRIPT = `(function(){var t;try{t=localStorage.getItem(${JSON.stringify(
  THEME_STORAGE_KEY,
)})}catch(e){}var p=location.pathname;var light=${JSON.stringify(
  LIGHT_ONLY_PATHS,
)}.some(function(x){return p===x||p.indexOf(x+"/")===0});if(!light&&(t==="dark"||(t!=="light"&&matchMedia("(prefers-color-scheme: dark)").matches)))document.documentElement.classList.add("dark")})()`;
