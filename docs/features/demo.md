# Public demo and landing

Part of the [feature map](../../FEATURE_MAP.md): read it for the entry format and the open gaps.

Demo: visit the public demo
  Path:     the demo host (`--env demo`, runbook `docs/runbooks/demo.md`)
  Expected: a page visit signs the visitor in as their own demo admin; six starter questions answer with verbatim cited sentences (they show in a new chat, never under answers), others get the not-enough-evidence answer; every shared write returns 403 (renaming the workspace in Settings included, which shows the read-only message); no model or vector index is bound. The workspace names read like anywhere else; `/open` stays static and doesn't read them.
  Covered:  src/lib/demo/demo.test.ts, workers/brain/test/demo-mode.test.ts, workers/brain/test/workspace.test.ts,
            src/lib/cf/wrangler-config.test.ts, e2e/admin.spec.ts

Demo: landing page
  Path:     /open
  Selector: role "banner", headings "Chat", "Sources" and "Evals"
  Expected: the product story with the latest eval score and a link to the code. The header's maker link is named by its visible words, "by Useful Build".
  Covered:  src/components/open/open-landing.test.tsx, e2e/visual.spec.ts

Demo: search engines
  Path:     the demo host's /robots.txt and /sitemap.xml
  Expected: crawlers may fetch every demo page but the API; the sitemap lists only `/open`, and every other demo response carries `X-Robots-Tag: noindex`, so only the landing page shows in search. Crawlers never get a demo session. The private app's robots.txt blocks every crawler. The Worker serves robots.txt on every host; there's no static `public/robots.txt`, because static assets answer before the Worker.
  Covered:  src/lib/demo/demo-crawl.test.ts
