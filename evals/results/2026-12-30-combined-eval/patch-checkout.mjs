// Turns a fresh throwaway checkout into one arm of the eval: node patch-checkout.mjs <checkout> main|a6|old
// Every replacement must hit exactly once, so a changed app stops the run instead of measuring the wrong thing.
import { execFileSync } from "node:child_process";
import { copyFileSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const [checkout, arm] = process.argv.slice(2);
if (!checkout || !["main", "a6", "old"].includes(arm)) throw new Error("usage: patch-checkout.mjs <checkout> main|a6|old");
const file = path.join(checkout, "src/lib/brain/execute-turn.ts");
let source = readFileSync(file, "utf8");
const call = "await executeTurnFull(input)";
if (source.split(call).length !== 2) throw new Error(`${file}: expected one "${call}"`);
source = source.replace(call, "await traced(input, executeTurnFull)");
writeFileSync(file, `import { traced } from "./eval-trace";\n${source}`);
copyFileSync(path.join(here, "eval-trace.ts"), path.join(checkout, "src/lib/brain/eval-trace.ts"));
if (arm === "a6") execFileSync("git", ["-C", checkout, "apply", path.join(here, "a6.patch")], { stdio: "inherit" });
