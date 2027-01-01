# Public demo and landing

Part of the [feature map](../../FEATURE_MAP.md): read it for the entry format and the open gaps.

Demo: visit the public demo
  Path:     the demo host (`--env demo`, runbook `docs/runbooks/demo.md`)
  Expected: a page visit signs the visitor in as their own demo admin; six starter questions answer with verbatim cited sentences (they show in a new chat, never under answers), others get the not-enough-evidence answer; every shared write returns 403 (renaming the workspace in Settings included, which shows the read-only message); no model or vector index is bound. The workspace names read like anywhere else; `/open` doesn't read them.
  Covered:  src/lib/demo/demo.test.ts, workers/brain/test/demo-mode.test.ts, workers/brain/test/workspace.test.ts,
            src/lib/cf/wrangler-config.test.ts, e2e/admin.spec.ts

Demo: landing page
  Path:     /open
  Selector: role "banner", role "main", links "Try the demo", "Book a free audit" and "View the source", heading "<passed> of <questions> test questions right", link "Read the full result"
  Expected: what Useful Brain does in one sentence, then Try the demo first, beside the booking and source links. Try the demo is a full page visit to /chat, which signs the visitor in on the demo host. Under it, real screens of the app with made-up companies, people and documents (the footer says so): a cited answer with its passages open, a refusal whose missing document was requested, the To fix list, two documents that disagree and the connectors list with a Google Drive draft waiting. They leave out how long an answer took, because the demo runs no model.
            The Brightwell score comes from one place, `src/components/open/brightwell-score.ts`, with its date, that the answer key was corrected so scores from before 29 December don't compare, and the eval write-up it links to. One line says what its misses were: a question it had to refuse and answered with a related fact, questions it refused though the documents had the answer and part of a job title left out. It ends by saying nobody was shown a document they may not read. The Evals page shows the same full check, from `src/lib/eval/full-check.ts`.
            Only the demo has this page: everywhere else it's a 404, and nothing links to it.
            The page follows the theme choice, light, dark or system, and its screens with it. On a phone each screen is a narrower capture, so its text is drawn larger (the main one below 768px, the rest below 640px); at 320px their smallest text is still very small, and each picture's alt says what it shows. Below 640px the maker link leaves the header (the footer has it). Nothing shifts as images load, and nothing scrolls sideways from 320px up.
            The screens' text is drawn in Inter, a free font close to the system font the app uses on a Mac, only while CI takes them (`e2e/zz-open-pictures.spec.ts`, which says how to retake them); the app ships no font for it.
            A shared link shows the title, the description and a picture of the hero (`public/open/share.png`). The picture's address is on the host the visitor asked for, as in the demo's robots.txt.
  Covered:  src/components/open/open-landing.test.tsx, src/app/open/page.test.ts, src/lib/theme.test.ts, e2e/visual.spec.ts, e2e/zz-open-pictures.spec.ts

Demo: search engines
  Path:     the demo host's /robots.txt and /sitemap.xml
  Expected: crawlers may fetch every demo page but the API; the sitemap lists only `/open`, and every other demo response carries `X-Robots-Tag: noindex`, so only the landing page shows in search. Crawlers never get a demo session. Every other app's robots.txt blocks every crawler. The Worker answers it on every host: a file in `public/` would answer first.
  Covered:  src/lib/demo/demo-crawl.test.ts, src/proxy.test.ts, e2e/crawlers.spec.ts
