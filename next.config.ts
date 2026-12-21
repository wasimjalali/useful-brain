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
    // Two libraries Streamdown imports and our renderer never calls: streamdown-unused.ts says why.
    resolveAlias: {
      "rehype-raw": "./src/components/markdown/streamdown-unused.ts",
      marked: "./src/components/markdown/streamdown-unused.ts",
    },
  },
};

export default nextConfig;

if (!process.env.VITEST && process.env.NODE_ENV !== "production") {
  void initOpenNextCloudflareForDev();
}
