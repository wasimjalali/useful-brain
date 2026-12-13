# 0011: Streamdown draws every Markdown text: answers, evidence passages and the document reader

Date: 2026-12-13. Status: built (fleet `fleet/corpus-v2`, #173). Lane 4 (two new packages), asked for by Wasim on 2026-12-13: "bring the Streamdown Markdown renderer ... the same way that we have in the in-house agent ... Keep our layout or our interface, but the behavior, the engine should be the Streamdown renderer."

## Context

Answers were drawn by a hand-built renderer: each paragraph was one `<p>` of plain text with citation chips. Evidence passages and the document reader did the same, with highlights cut into the text. None of them read Markdown, so a table showed as rows of pipes, a list as dashes and bold as asterisks. The Brightwell corpus has 58 Markdown tables in 42 documents, and the vision reader writes tables for images and scans (decision 0009). Decision 0004 left Streamdown out when AI Elements was copied in. ui-base doesn't ship it; the in-house agent does (`inhouse/app/src/screens/chat/markdown/`, streamdown 2.8.1).

## Decision

- **One renderer**, `src/components/markdown/markdown.tsx`, on `streamdown@2.8.2` with `remark-breaks@4.0.0`, set up like the in-house agent: Streamdown's own GFM and sanitizer, raw HTML shown as text (`remarkHtmlAsText`), a single newline as a line break, a row wider than its header kept (`remarkTableWidth`), always `streaming` mode with half-written Markdown closed only while text is still revealing, one block per text. Every element is one of our components on our tokens (the table on the table look, code on ui-base's `CodeBlock` with Copy), so none of Streamdown's own classes reach the page. Three looks: `answer` (15px), `passage` and `reader` (13px).
- **Links and pictures:** an answer links nowhere (its words are the model's). A passage or the reader opens only https links, in a new tab with `noreferrer`; Streamdown's `harden` step and our `a` component both check. A picture never loads: its words show.
- **Chips and highlights inside Markdown** (`marks.ts`): their places are offsets into the raw text, so they go into the text as private-use characters before parsing and become elements after the sanitizer. A highlight that crosses bold text, table cells or lines marks every piece of text inside it. A mark is moved off syntax it would break: a line's opening (`- `, `## `, `> `, `| `), a table's delimiter row, fence or rule, a cell's pipes and padding, a `**` run, an escape, a link address or entity. A chip follows the words before it. A property test renders random Markdown with random marks and checks the structure and text match the same Markdown without them (3,000 seeds locally, 150 in CI); turning off either the cell or the delimiter rule fails it.
- **The reader's view model** keeps each section's text whole with its spans as offsets (`ReaderSectionView.text` and `marks`), instead of paragraphs cut at blank lines, which split code blocks and lists.
- **A copied table row** (the agent's prompt asks it to copy the "Markdown table row" that states a fact) has no header, which no engine can draw as a table. For display only, the cited passage's header and delimiter rows go above it when that passage holds the row in a table. Copy keeps the answer's own words.

## What follows

Streamdown and its parsers add about 170 KB gzip to the chat screen's JavaScript, loaded with it; the in-house agent loads it as its own chunk because it has a first-load budget, and this app has none. Search snippets stay one-line plain excerpts.
