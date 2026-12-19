# Design overhaul: reader, citations and the app pass (approved 2026-12-19)

Wasim approved the direction in the Claude Design canvas "Prototype v2" (artifact `17f092a1-71d0-44a6-a640-eaf2d070eede`, `project/Prototype.dc.html`; notes n4 and n5 list what to try and the decisions). The prototype is a spec, not code: each screen is rebuilt on the app's own parts, `ui-base` and tokens, and wired to the real contracts. Where the prototype shows data the backend doesn't have, the current behaviour stays and the gap goes to `docs/backlog.md`.

## Decisions

1. **Reader.** Clean extracted text only. More holds Copy link (and Download original where one exists). No format badges, only document names. Beside the chat it stays minimal: title, the citation stepper pill, no metadata block. The split resizes with a pointer grip or the arrow keys. Expand fills everything up to the rail, hiding the chat or Library column, and collapses back with an animation. Details (readers, owner, version, effective) show only expanded, as a hairline key-value list. Only stored evidence spans are highlighted.
2. **Contents.** Collapsed by default to a left-edge strip of short bars (current, cited, others). It opens a floating list on hover (short delay), on click or from the header's list icon, and follows the scroll.
3. **Citations in answers.** Inline numbers stay, drawn as small quiet outlined superscripts (dark when active). Hover or focus opens a quote card placed from the number's rect; a click opens the reader at the passage. The sources row is one compact pill per document with its citation numbers, plus an "Evidence N" button.
4. **Evidence.** Cited passages, then "Also read, not cited" collapsed. Admins only: "Retrieval details", collapsed by default, with a summary line and a table (rank, passage, used, copy chunk ID). No relevance scores for members. In the expanded reader, admins get a collapsed "Index" disclosure (retrieval mode, generation, document ID with copy).
5. **No Aa menu** (no backend for it).
6. **Search.** Every behaviour in `docs/features/search.md` stays. Rows group by kind with icons, and a preview pane shows a document's section and snippet with "Open at this section" (the reader opens at that section) and "Ask about this".
7. **Library.** One line per document: title, who can read and the effective date right-aligned, under a header row. Version moves to the reader's Details. A row opens the side reader.
8. **New chat.** Starter questions stay. A scope chip shows in the composer when asking about one document.
9. **Admin.** Overview with a 7 or 30 day control, a facts strip and four honest tiles. Sources rows open the same reader. People shows the role as text, with View as and a menu revealed on hover or focus (role change moves into the menu). Evals keeps its run history and category bars. Activity folds rare outcomes into "More outcomes". The rail's admin section is for admins only.

## PRs (each from `main`, merged per `REVIEW.md`)

1. Reader and citations: the shell's resizable and expandable panel, the reader, the contents strip, the stepper, quiet citations with the quote card and the sources row. Lane 2.
2. Evidence and admin disclosures. Lane 2.
3. Search: grouped rows, the preview pane and opening at a section. Lane 2.
4. Library and the new chat scope chip: the Library list gains the effective date from the catalog (`src/lib/store/`), so Lane 3.
5. Admin screens: Overview, Sources, People, Evals and Activity. Lane 2, or Lane 3 if a store change is needed.

6. Spec update (the prototype's later revision, which overrides decisions 1 and 2 where they differ): Contents opens only from the header's list icon as a popover at the top right, with no edge strip; the stepper is a full-width footer bar; the expanded details show the whole file name; Segmented never wraps; the side panel leaves the page at least 400px; one-line chips end in an ellipsis. Search, Library and People take their share of it in their own PRs. Lane 3 (the document response gains the file name).

Each PR updates its `docs/features/` files and covering tests and refreshes the visual baselines through CI. Live QA runs on staging once the PRs have deployed.

## Status

- Planned 2026-12-19.
- **Shipped 2026-12-19:** the reader (#221), the evidence pane (#226), Activity outcomes (#227), People rows (#228), the Overview range (#232), Search (#237), the Sources reader (#235), the spec update (#236) and Library rows with the chat scope chip (#238). The collapsed-rail item didn't apply: there is no collapsed rail.
- **Live QA on staging (2026-12-20, `4a9ecf4`):** every listed check that runs under 1200px passed. It found three bugs (Search's active row after a new query, a citation on an answer table opening without its highlight, the Evidence sheet opening by itself after a scoped question) and a hydration error, fixed or recorded in the follow-up PR `fix/design-qa`. The docked reader at 1200px and up was checked by the e2e visual suite, not live.
- **Not done, in `docs/backlog.md`:** Download original, the admin Index's chunk count, a copied passage link naming its turn, Overview's own sources summary route, and People's server-side search for the "Showing N of M" footer.
