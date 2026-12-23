# Questions that need two documents

**TL;DR.** `bw060` misses one of its two documents in about 4 of 10 answers (#333). 50 new tuning questions on other
document pairs don't show that failure: 144 of 150 answers passed, and neither the draft nor the coverage pass skipped a
retrieved part. One question did lose found facts another way: it cited two of its three, then refused the whole answer
at the search cap (#359). With nothing to prove a `bw060` fix against, the answer path is unchanged. The question set
and the measurement ship.

## What ran

The fleet base's answer path (`78919be`, prompt v17), DeepSeek V4.1 Flash on Workers AI, local D1, the Brightwell seed.
A temporary trace (`trace.patch`) logged each draft, search and coverage reply, so the harness reports a dirty tree. The
trace only logs, and it isn't in this change.

Each question needs two documents and lists one expected fact per asked part. The scorer already fails an answer that
misses a gold document or a fact, so scoring didn't change. No document pair or evidence quote is shared with the
locked set.

## Results

| Questions | Runs | Passed |
| --- | --- | --- |
| First 20: two separate facts | 3 | 20, 19, 19 of 20 |
| First 40: plus 20 where both documents touch one situation | 3 | 40, 39, 40 of 40 |
| 10 with three asked facts | 6 | 9, 8, 9, 8, 9, 8 of 10 |
| **Final set, all 50, labels corrected** | 3 | **48, 48, 48 of 50** |

The set grew because the first 20 were too easy. Every batch was run on the unchanged build, and all are kept.

## Where the parts went

The six misses in the final runs are two questions, three times each:

| Where the part was lost | Misses |
| --- | --- |
| Not retrieved, then the whole answer was refused at the search cap (`b2047`) | 3 |
| Not lost: the fact was given from another document that also states it (`b2037`) | 3 |
| Retrieved, but the draft skipped it | 0 |
| Coverage pass didn't run on a multi-part question | 0 |
| Coverage pass ran and missed a retrieved part | 0 |
| Quote rejected, or dropped by grounding | 0 |

`b2047` asks for three facts. The model finds and cites two, searches for the third until the cap, then ends with the
not-enough-evidence sentence. After a cap the host keeps a draft only if it's fully valid, so the two good facts go too.

The coverage pass did its job once in the final runs: on `b2032` it added a salary band the draft had left out.

## Why nothing was changed

The passage behind `b2047`'s third fact never reached the model, so a prompt or coverage change can't recover it, and
retrieval settings only change through their own measured work. A fix aimed at the pattern in #333 would have had
nothing here to prove it. The locked gate wasn't run, because the answer path is the same code.

Two smaller findings are filed: found facts thrown away at the cap (#359), and the coverage pass adding a cited sentence
about a different process (#360).

## Limits

- This doesn't explain `bw060`. It's a locked question, so it wasn't asked or traced here. The failure may be narrow.
- I wrote the questions, and three labels were wrong at first. `b2016` rejected "three-year" for "3 years", which
  caused both misses in the first 20. `b2008` and `b2042` asked about a dismissal but expected the notice period for a
  resignation, so 3 of the 9 misses in the three-part runs were the model rightly holding back. The scores above are as
  recorded.
- `b2037`'s label is still strict: the payday is also in the onboarding guide, which the answers cite.
- The trace files for the first nine runs weren't kept. Their misses were read from the trace at the time.
- Three runs of 50 can miss a rare failure.

## Cost

At most $1.00: 90,772 neurons at $0.011 per 1,000, from Cloudflare's analytics. The figure covers the whole account, so
it includes any other work in that window.

## Reproduce

```bash
git apply evals/results/2026-12-23-two-documents/trace.patch
QUESTIONS=content/brightwell/tuning-two-document-questions.json evals/results/2026-12-23-two-documents/run-battery.sh <state dir> <out dir> final-1 final-2 final-3
python3 evals/results/2026-12-23-two-documents/analyze.py <out dir> final-1,final-2,final-3
```

`analyze.py` reads the runs that have a `trace.txt`. Earlier batches used the question file at `9cd6bf7` (20),
`a4dac4a` (40) and `50112ce` (the last 10 of its 50).
