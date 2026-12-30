# 0026: A table a PDF wrote as bare lines shows as those lines

Date: 2026-12-30. Status: accepted (Wasim approved it for loop 5, tracking issue #585, Lane 4). Changes what the grounding check accepts (#570).

## Context

A PDF's text layer has no columns. The travel policy's hotel caps are stored as "Location Nightly cap", "United States $260" and so on. The prompt tells the model to copy a table as a table, and it did so correctly, but the check looks for a source table with columns. So the whole table was dropped, and the asker got the deadline without a single limit.

The wider rule we tried first accepted a table when every row was a line somewhere below the header. It also accepted "United States, $70" under "Nightly cap": a meal rate shown as a hotel cap, from the next table in the same passage. A wrong limit that looks right is worse than no answer.

## Decision

- **We never draw a table the document didn't mark as one.** Such a draft table is turned into the document's own lines: the header line, then the copied rows. No column is claimed, so none can be wrong.
- **A row counts only in the header's own block.** Rows follow the header directly. The block ends at a blank line, a sentence, a line without a figure (a title or another header), a line that starts like the header or a line that ends in another kind of thing (an amount, a percentage, a number, a word).
- **When unsure, it's refused:**
  - the header stands twice in what's cited, and not every one has the rows;
  - a row is the passage's last line, or the last row has a short line right under it, which may be its condition ("Manager approval only");
  - the header opens the passage, or stands right under a short line with a figure, unless that's a numbered heading ("3.2 Hotels") after a blank line or a sentence;
  - the rows hold no figure, or a cell starts with a small letter;
  - Markdown would change how a line reads.
- **Rows may be left out, never reordered.** Signs count, so "€260" isn't "$260".
- **The reader and the source-changed line use the same rule.** Only the used rows are highlighted, and the answer is marked as changed when one of them no longer surely stands under that header. That can also be an edit to a row it didn't use, when that line stops looking like a row.
- **A lead-in or heading the model writes right above such a table is checked by itself,** so it can be dropped while the table stands. One that reads as a refusal keeps the whole paragraph refused.
- **Copied lines stay lines.** List items and short whole lines of a cited passage are no longer joined into one line. Wrapped sentences still are.

## What follows

- Word tables have one cell per line and are still refused here. They get real tables from the file itself, in their own PR.
- Tables without a figure ("Severity, Owner"), and rows that wrap over several lines, are still refused.
- Two gaps are left. In both, a line with a figure that ends like the rows is taken for a row:
  - a header or title between two tables with no blank line or sentence between them ("Meals under $100"), so the rows below it count too;
  - a condition that wraps under a row ("In July up to $300"), when the answer uses a row below it.
- In the corpus the rule accepts lines from six tables, all real, and a test keeps that list.
- Replayed over the 2,260 recorded drafts without a model, two paragraphs are newly accepted and none is lost. Both are the US hotel cap, and both are right.
- Reading a PDF's columns from where its words stand on the page would allow real tables. That's a later decision.
