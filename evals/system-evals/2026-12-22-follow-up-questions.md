# Follow-up questions: they already work

**TL;DR.** People ask "And for Dublin?" and "No, I meant P2", and until now nothing measured that. On 8 locked
conversations asked twice, Useful Brain got 20/20 turns right both times. The 4 tuning conversations got 9/9. No fix is
needed, so none was made. The conversations stay as a guard for later prompt and retrieval changes (#317).

## What ran

- **Conversations:** 12 synthetic Brightwell conversations of 2 or 3 turns. They cover pronouns, another place, topic
  switches and going back, corrections and a follow-up no document answers.
- **How:** saved conversations of the loopback user, so each turn gets the earlier ones from D1 as in the app. Before
  each follow-up the harness checks that Brain holds the earlier answers.
- **Scoring:** a turn passes when it cites an expected document and states every expected fact. Unanswerable turns pass
  by refusing.
- **Build:** `519ba9c`, `harnessDirty: false`. Prompt `grounded-answer.v15`, DeepSeek V4.1 Flash on Workers AI, 91 seed
  documents, a fresh local D1.
- **When:** 2026-12-22, 15:27 to 15:31 UTC, on a Mac with other work running.

## Numbers

| | Locked 1 | Locked 2 | Tuning |
| --- | --- | --- | --- |
| Turns passed | 20/20 | 20/20 | 9/9 |
| Unavailable | 0 | 0 | 0 |
| Answer p50 | 2.6 s | 2.9 s | 3.0 s |
| Answer p95 | 4.9 s | 6.3 s | 3.6 s |

## Read by eye

The answers were also read, because a fact match can pass an untidy answer. Two passed but could be cleaner:

- "And in Dublin?" after a question about the meal allowance (`ft01-t2`) gives €320, then €80, with no label on either.
  €80 is the meal allowance.
- "What about Toronto?" (`fu01-t3`) states the 20 days more than once, from two documents.

## Limits

- 29 turns is a small set. It shows the common cases work, not that every follow-up does.
- The loopback user holds every role, so permission follow-ups are a workerd test instead
  (`workers/brain/test/follow-up.test.ts`).
- Neurons weren't read for this run. At the 2026-12-21 rate, 49 turns cost about $0.08.
- The speeds are indicative.

## Reproduce

```bash
npx wrangler dev --config workers/brain/wrangler.jsonc --port 8789 --persist-to <fresh dir>
npx jiti src/lib/eval/live-follow-up-eval.ts --live http://127.0.0.1:8789
npx jiti src/lib/eval/live-follow-up-eval.ts --live http://127.0.0.1:8789 --questions content/brightwell/tuning-follow-up-questions.json
```

Apply the D1 migrations to the fresh folder first. Results: `evals/results/2026-12-22-follow-up-baseline/`.
