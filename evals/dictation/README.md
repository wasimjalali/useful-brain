# Dictation accuracy

50 questions a colleague might ask Brightwell's knowledge base (error codes, section numbers, ticket numbers, money, document titles and plain questions), and how to score what dictation writes for them: exact match on each code, number and name, and word error rate.

- `dataset.ts`: the phrases, what a voice reads for each, and what the composer should end up holding.
- `score.ts`: the scoring. `score.test.ts` runs with `npm test`, and also checks that a word-for-word transcript of all 50 comes out right after the clean-up and title correction (`src/lib/dictation/clean.ts`, `titles.ts`).

**Not run yet.** The speech model runs in the browser, so its eval does too: read each phrase with a voice, give the clip to the app's own engine (`src/components/chat/dictation/`) in Chrome, and score the text. Score the model's own text too, and count the words our corrections got wrong (`spoiled`): the aim is none. Run it before changing the model files, the runtime, the clean-up or the title rules, and keep every run's results. What's known about the model so far comes from another app's phrases ([decision 0025](../../docs/decisions/0025-dictation-on-the-persons-computer.md)).
