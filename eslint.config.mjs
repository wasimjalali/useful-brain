import { defineConfig, globalIgnores } from "eslint/config";
import nextVitals from "eslint-config-next/core-web-vitals";
import nextTs from "eslint-config-next/typescript";

const eslintConfig = defineConfig([
  ...nextVitals,
  ...nextTs,
  // Override default ignores of eslint-config-next.
  globalIgnores([
    // Default ignores of eslint-config-next:
    ".next/**",
    "out/**",
    "build/**",
    "next-env.d.ts",
    ".remember/**",
    "workers/**",
    ".open-next/**",
    // ONNX Runtime's own minified loader, copied in by the build.
    "public/dictation/**",
    // Design handoff bundles are reference HTML and a vendored prototype runtime.
    "docs/history/design/handoff-*/**",
    ".wrangler/**",
  ]),
]);

export default eslintConfig;
