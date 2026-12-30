import { initOpenNextCloudflareForDev } from "@opennextjs/cloudflare";
import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  allowedDevOrigins: ["127.0.0.1"],
  // Do not let `next dev`/`next build` append its agent-rules block to the
  // project-owned AGENTS.md, which otherwise dirties the working tree.
  agentRules: false,
  experimental: {
    // Seconds the browser keeps a visited page, so going back to it asks the server nothing. A change made in this tab
    // drops every kept page (router.refresh()), and src/components/shell/page-freshness.ts covers the rest. The route's
    // shape is kept under `static`: it must outlive the longest page (a chat, chat/[id]/page.tsx) or a revisit goes
    // back to the server only to learn the shape again.
    staleTimes: { dynamic: 60, static: 1800 },
  },
  turbopack: {
    resolveAlias: {
      // The build that loads its WebAssembly from /dictation/<version>/ (dictation.worker.ts). The package's default
      // one makes the bundler ship a second copy of that 15 MB file.
      "onnxruntime-web/wasm": "./node_modules/onnxruntime-web/dist/ort.wasm.min.mjs",
      // Two libraries Streamdown imports and our renderer never calls: streamdown-unused.ts says why.
      "rehype-raw": "./src/components/markdown/streamdown-unused.ts",
      marked: "./src/components/markdown/streamdown-unused.ts",
      // Loaded late, for a saved chat's first load: streamdown-remend.ts says how.
      remend: "./src/components/markdown/streamdown-remend.ts",
    },
  },
};

export default nextConfig;

if (!process.env.VITEST && process.env.NODE_ENV !== "production") {
  void initOpenNextCloudflareForDev();
}
