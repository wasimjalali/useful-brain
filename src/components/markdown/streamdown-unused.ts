// Stands in for `rehype-raw` and `marked` in the app's build (next.config.ts, turbopack.resolveAlias). Streamdown
// imports both at the top, but markdown.tsx uses neither: it drops the `raw` plugin (raw HTML shows as text) and
// brings its own block splitter, the one thing `marked` is for. Together they were about 45% of the renderer's code
// (parse5 above all). If a Streamdown release starts calling one, these throw, and the e2e answers catch it.

function unused(name: string): never {
  throw new Error(`Streamdown called ${name}, which the build leaves out: see components/markdown/streamdown-unused.ts.`);
}

export default function rehypeRaw(): never {
  return unused("rehype-raw");
}

export class Lexer {
  constructor() {
    unused("marked");
  }
}
