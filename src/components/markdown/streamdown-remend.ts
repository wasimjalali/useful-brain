// Stands in for `remend` in the app's build (next.config.ts, turbopack.resolveAlias). Streamdown imports it at the
// top but calls it only to finish the Markdown of an answer still revealing, so a saved chat's first load doesn't
// need it. warmLateParts brings it; until then the text is returned as is, and an unclosed `**` shows for a moment.
// The path, not the package name: the alias would hand `import("remend")` this file again.

import type RealRemend from "../../../node_modules/remend/dist/index.js";

let real: typeof RealRemend | null = null;

export async function fetchRemend(): Promise<void> {
  real = (await import("../../../node_modules/remend/dist/index.js")).default;
}

export default function remend(...args: Parameters<typeof RealRemend>): string {
  return real ? real(...args) : args[0];
}

export const INCOMPLETE_IMAGE_PLACEHOLDER = "streamdown:incomplete-image";
