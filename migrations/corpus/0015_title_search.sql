-- What the search probe of a draft found (decision 0029). Additive: two nullable columns.
-- titles_searched: documents searched for by their own title, as someone who may read them.
-- titles_missed: how many of those didn't come up. A warning, never a failure.
-- Both NULL when no title was searched for: the row predates this migration, or the
-- draft was checked with the Brightwell questions instead.
ALTER TABLE draft_checks ADD COLUMN titles_searched INTEGER;
ALTER TABLE draft_checks ADD COLUMN titles_missed INTEGER;
