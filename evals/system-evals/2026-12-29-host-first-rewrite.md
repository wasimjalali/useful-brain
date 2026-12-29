# Host-first search with a rewrite when the first search is thin

**Status: built, not measured.** `FIRST_SEARCH` stays `model` everywhere. The paired runs below wait to be run (#448).

## Why host mode lost answers in December

From the frozen results of [2026-12-19](2026-12-19-host-first-search.md), three questions failed in both host runs and
passed in both model runs:

- **bw076 and bw083:** the question as asked returned no passage at all. The model's first call then read an empty
  result and refused instead of searching again. With its own query it finds the right document every time.
- **bw063:** a different cause. Host mode retrieved both documents (4 in all) and the answer cited only one. The model's
  own queries had brought 9 documents. Nothing here was thin, so this change doesn't target it.

bw087 failed in one host run of two: it retrieved one document, the wrong one. A one-fact question with one document
isn't thin either.

## The change

When the host's search is thin, the model's first call reads the question alone, exactly as in `model` mode, so it
writes its own query. Its later calls read the host's hits too. The host's search no longer spends any of the model's
turn, tool-call or search budget.

**Thin:** fewer documents scoring at least 0.05 on the reranker than the question needs, which is one, or two when it
asks for several facts (`isMultiPartQuestion`, already used by the coverage pass). A failed search is not thin: the turn
is handled as before.

## Free check

`thin-rule.ts` runs the shipped function over the 100 tuning questions, each searched as asked (recorded for #431).
14 of those searches miss a document the answer needs.

| Minimum score | Thin | Of the 14 caught | No answer exists | Complete, only slower |
| --- | --- | --- | --- | --- |
| 0.03 | 13 | 8 | 2 | 3 |
| **0.05** | **13** | **8** | **2** | **3** |
| 0.07 | 15 | 8 | 2 | 5 |
| 0.10 | 23 | 9 | 4 | 10 |

The six not caught returned enough documents, one of them wrong: nothing in the count or the scores shows it. The model
may still search again. The rule was picked on these questions, so the rate is a best case.

The minimum score is its own constant. At a relevance floor of 0.005, 0.01, 0.02 or 0.05 the same 13 questions are thin.
A floor above 0.05 would make more of them thin.

## The runs

`results/2026-12-29-host-first-rewrite/run.sh`: the 50 tuning and 50 two-document questions, model and host, pairs 1 to
3, one run at a time on one local Brain, order balanced inside each pair and flipped between pairs. Early paragraphs are
on in both modes, to time the first word; they are off in every deployed Brain.

Unsaved turns ignore `FIRST_SEARCH`, so the eval asks for host mode with a request field, `evalFirstSearch`. Brain
refuses it (403) outside loopback identity, staging refuses to start with loopback, and `wrangler-config.test.ts` fails
if a deployed environment uses it. Each host turn says so in its configuration version, and the harness stops when it
doesn't match.

**Gate, fixed before any run:** right answers not lower in any pair, p50 to the full answer at least 0.8 s faster, 0
leaks. A pair that misses stops the runs. Cap: $3. The tuning sets name no forbidden documents, so `score.ts` counts any
retrieved document the asker may not read as a leak.
