// Puts ONNX Runtime Web's CPU WebAssembly pair where the build serves it from our own site:
// /dictation/<version>/ort-wasm-simd-threaded.{mjs,wasm}. Runs before `next build` and `next dev` (package.json). The
// files are the installed package's own, never committed. The version in the path is the package's, so a browser never
// pairs one version's loader with another's binary, and public/_headers can let it keep them for good.
// The WebGPU builds aren't copied: over the 25 MiB a static asset may be, and no faster for this model (decision 0025).
import { copyFileSync, mkdirSync, readFileSync } from "node:fs";
import { join } from "node:path";

const from = "node_modules/onnxruntime-web";
const { version } = JSON.parse(readFileSync(join(from, "package.json"), "utf8"));
const to = join("public/dictation", version);
mkdirSync(to, { recursive: true });
for (const file of ["ort-wasm-simd-threaded.mjs", "ort-wasm-simd-threaded.wasm"]) copyFileSync(join(from, "dist", file), join(to, file));
console.log(`Dictation runtime ${version} is in ${to}`);
