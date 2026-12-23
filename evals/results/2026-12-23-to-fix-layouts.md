# To fix: which layout (2026-12-23)

**Question:** how should the admin's "To fix" screen (#342) show 5 to 40 problems of different kinds, with one next step each?

**What ran:** three static mockups with the app's colours and synthetic Brightwell problems, at 1440 by 900 (`2026-12-23-to-fix-layouts/`): one ranked list, a list beside a detail panel, and four groups by kind. One judge, Claude Opus 5.6 at high effort, saw only the screenshots, numbered in another order, and the job the screen has to do (`prompt.txt`), with no user rules or skills loaded. It ran on a subscription seat, so it cost no extra money.

**Verdict:** the ranked list, about 85% sure (`verdict.md`). It's the only one that shows both the right order and the next step on every row. Groups put a problem of one person above one of four. The detail panel adds a click before every fix. The order of the other two is less certain (65%).

**What changed in the design because of it**
- Every row says how many people it affects, documents too, so the order explains itself.
- The second line leads with what's wrong, then two or three facts.
- Documents that disagree are named by what differs, with the documents under it.
- Kept as it was: "Still correct" (the judge would have said "Review"). The brief names it, and the row's title opens the document to read first.
- Left out: the filter the ranked mockup had. With one next step per row and at most 100 rows, nobody has to narrow the list first.

**Limits:** one model judge on static screens with nine rows. Wasim hasn't given his own verdict yet.
