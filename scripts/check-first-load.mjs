// Fails when a chat page's first load grows past its budget: the scripts its HTML asks for (gzip) and the fonts it
// preloads. Runs after `next build` (package.json `build`) and reads what that build wrote to .next.
// Over budget? Find what joined the first load and load it when it's first needed (src/components/chat/late-parts.tsx
// does this for the answer view). Raise a budget only for something every visit needs at once, and say why in the PR.
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { runInNewContext } from "node:vm";
import { gzipSync } from "node:zlib";

const KB = 1000;

/** Set just above what the build measured on 2026-12-21, so ordinary edits fit and a new library doesn't. */
export const BUDGETS = [
  { name: "New chat", route: "(app)/chat", scripts: 250 * KB, fonts: 160 * KB },
  { name: "Saved chat", route: "(app)/chat/[id]", scripts: 360 * KB, fonts: 160 * KB },
];

function readJson(path) {
  return JSON.parse(readFileSync(path, "utf8"));
}

/** The script and font files the first HTML of an App Router page asks for, from Next's build manifests. */
export function firstLoadFiles(buildDir, route) {
  const page = join(buildDir, "server/app", route, "page");
  const context = {};
  // Next writes this manifest as a script that fills globalThis.__RSC_MANIFEST.
  runInNewContext(readFileSync(`${page}_client-reference-manifest.js`, "utf8"), context);
  const manifest = context.__RSC_MANIFEST?.[`/${route}/page`];
  const root = readJson(join(buildDir, "build-manifest.json")).rootMainFiles;
  const entries = Object.values(manifest?.entryJSFiles ?? {}).flat();
  if (!root?.length || !entries.length) {
    throw new Error(`No first-load scripts found for ${route}: Next's build manifests changed shape. Update this check.`);
  }
  const fonts = Object.values(readJson(join(page, "next-font-manifest.json")).app).flat();
  return { scripts: [...new Set([...root, ...entries])], fonts: [...new Set(fonts)] };
}

export function measure(buildDir, route) {
  const files = firstLoadFiles(buildDir, route);
  const read = (file) => readFileSync(join(buildDir, file));
  return {
    scripts: files.scripts.reduce((sum, file) => sum + gzipSync(read(file)).length, 0),
    // woff2 is already compressed.
    fonts: files.fonts.reduce((sum, file) => sum + read(file).length, 0),
  };
}

/** One line per measure, and whether any is over its budget. */
export function report(buildDir, budgets = BUDGETS) {
  const rows = budgets.flatMap((budget) => {
    const sizes = measure(buildDir, budget.route);
    return ["scripts", "fonts"].map((kind) => ({
      line: `${budget.name} ${kind}: ${(sizes[kind] / KB).toFixed(1)} KB of ${budget[kind] / KB} KB`,
      over: sizes[kind] > budget[kind],
    }));
  });
  return { over: rows.some((row) => row.over), lines: rows.map((row) => `${row.over ? "OVER " : "ok   "}${row.line}`) };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const buildDir = process.argv[2] ?? ".next";
  if (!existsSync(join(buildDir, "build-manifest.json"))) {
    console.error(`check-first-load: no build in ${buildDir}. Run next build first.`);
    process.exit(2);
  }
  const { over, lines } = report(buildDir);
  console.log(["First load (scripts gzipped):", ...lines].join("\n"));
  if (over) {
    console.error("check-first-load: over budget. The top of scripts/check-first-load.mjs says what to do.");
    process.exit(1);
  }
}
