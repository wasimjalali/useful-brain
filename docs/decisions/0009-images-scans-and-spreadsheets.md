# 0009: Uploads take images, scanned PDFs and spreadsheets; Mistral Small 3.1 on Workers AI reads images and scans

Date: 2026-12-12. Status: built (#171, fleet `fleet/corpus-v2`). Lane 4: it changes a parser budget and adds a Workers AI call per image or scanned page. Under Wasim's standing OK of 2026-12-12 (#173), with his yes recorded on the PR.

## Context

Uploads took PDF (text layer only), DOCX, Markdown and text (D8). Real company knowledge also lives in spreadsheets, scans, photos of whiteboards and org-chart images, and the Brightwell corpus puts facts only there on purpose. Workers AI offers `env.AI.toMarkdown()` (free except for images) and vision models. Every candidate was measured on the Brightwell images and scans against their ground truth (`content/brightwell-source/rendered-text/`), through a local probe Worker on the real binding, on 2026-12-12. The whole probe cost under $0.05.

| Reader | Closure table (150 cells) | Org chart (24 names, 23 reporting lines) | Whiteboard (9 lines) | Scanned PDFs (14 facts each) |
|---|---|---|---|---|
| Mistral Small 3.1 24B | 150/150 | 24/24 names, 21/23 lines, 2 wrong | 9/9 | 12/14 and 13/14 |
| Llama 4 Scout 17B | 150/150 | 24/24 names, 22/23 lines, 5 wrong | not run | not run |
| Moondream 3.1 (OCR model) | 144/150 | 20/24 names, 0/23 lines | 9/9 | 11/14 and 11/14 |
| `toMarkdown` | a summary, no cells | 22/23 lines | 9/9 | no text (no OCR for PDFs) |

Every scan miss was a ground-truth phrasing artifact (a page number, a title the page doesn't carry), not a misread value. Mistral spends about 80-130 neurons an image (about $0.001) and takes 2-15 s. It accepted every size up to an 8000x6000, 36 MB JPEG: the model scales images down itself (2,390 prompt tokens whatever the size), so uploads need no resizing.

## Decision

- **Images** (PNG, JPEG, WebP): the bytes must match one of the three signatures, or the file fails as damaged before any model call. Mistral Small 3.1 (`@cf/mistralai/mistral-small-3.1-24b-instruct`) transcribes the image with a prompt that asks for text exactly as written, tables as Markdown tables and, for a diagram or org chart, one "X reports to Y" or "A -> B" line per connection.
- **Scanned PDFs**: unpdf reads each page's text layer as before. A page with under 20 visible characters is read from its largest embedded image (at least 200x200 px). unpdf's `extractImages` decodes it inside the Worker, and a small PNG encoder (`CompressionStream`) scales it to a 2,048 px long side for the same model. Browser Rendering, a Container and Gemini through AI Gateway (decision 0008) aren't needed: the page image is already in the PDF. At most 20 scanned pages per file, so the indexing step (10 minutes) always has room; more fails with the new `TOO_MANY_PAGES` code. Without an AI binding a scan fails `NO_TEXT` as before.
- **Spreadsheets** (XLSX, CSV) are parsed in the Worker, not by `toMarkdown`. `toMarkdown` reads them well and for free, but it returns Markdown tables, and 300-token chunks cut a long table away from its header row. Each row becomes one self-describing line instead ("SKU: RLY-PRM; Product: Relay Premium; ... CAD: 3264"), one `## Sheet` section per visible sheet. Dates, times and percentages follow the cell's number format (both date systems), and hidden sheets are left out. CSV follows RFC 4180 and picks a comma, semicolon or tab delimiter from the first line.
- **Zip budget**: the DOCX reader's 10x compression-ratio cap was measured over the whole archive, so a python-docx file (style parts that compress 29-32x and are never read) failed as a zip bomb: every DOCX in the Brightwell corpus did. The ratio is now checked on each entry actually read, at 100x. The 64 MB uncompressed cap, the 2,000-entry cap, the abort when inflating passes an entry's declared size and the time budget are unchanged. A real bomb entry (30 MB of zeros) is still refused before inflating.
- A model reply that uses all 4,096 output tokens fails the file as `TEXT_TOO_LARGE` instead of indexing a cut-off transcription. A malformed reply throws plainly, so the workflow step retries it.

## What follows

Each image or scanned page costs one vision call when it's uploaded and nothing after (re-indexing copies chunks). At the measured rate, 1,000 scanned pages cost about $1. The Brightwell eval (deferred until Wasim's yes) measures retrieval over these formats end to end. A PDF whose scanned pages are tiled into many small images, or that draws text as vector paths, still has no text for those pages.
