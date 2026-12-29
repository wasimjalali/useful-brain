# What the coverage pass adds, and which parts still go missing

**No app code changes.** Free replay of 1,953 recorded turns, no model call. No rule tested catches the wrong additions. One rule stops a repeat in 2
answers, but it can hide a second fact in a document without headings, so it isn't built. The published score stays 115 of 120.

After an answer passes its checks, the coverage pass asks the model for exact quotes on parts the draft missed.

## The questions

- **#360:** how often is an added paragraph wrong or a repeat, and does a fixed rule drop those without losing a right one?
- **#495:** should a short "Label: value" line need a section that matches the question, or one the draft already cites?
- **#448, first bullet:** should quote salvage accept words that only stand in a section's heading, as the other checks do?
- **For #442:** which tuning answers still lose an asked part, and where?

**The gate, from the task before the replay:** a rule can ship if it drops wrong or repeated additions and no right one, and no locked answer gets
worse. The salvage change ships if no answer gets worse and at least one gets better.

## What was labelled

`replay.ts` runs each recorded draft, with its recorded coverage and repair replies, through `main` at `9df83be0`. On the tuning sets the pass
returned 69 quotes in 599 replies, and `main` adds 47 of them. Each was read against its document (`labels.json`). The locked questions
weren't labelled.

| Label | Different | Times | |
| --- | --- | --- | --- |
| Right | 11 | 13 | a part the draft missed, such as who approves (b2041) or which policy applies (bh004) |
| Wrong process | 0 | 0 | the one recorded case, Legal's redlines on b2047, is already dropped since #404 |
| Wrong section | 2 | 2 | the notice period for resigning, on a question about a dismissal; and the row for a bigger purchase on bt037, which grounding refuses |
| Repeat | 18 | 32 | 21 of the 32 cite a document the answer didn't cite yet, which the pass's prompt asks for |

So one wrong addition is still shown, from a run on 2026-12-23. Repeats are the common case.

## The rules tried

The 159 evidence quotes are the tuning questions' own, each played as the one addition its draft misses. A drop there is a right answer
or a citation lost.

| Rule: drop an addition when | Wrong (2) | Repeats (32) | Right (13) | Evidence quotes (159) | Locked answers made worse |
| --- | --- | --- | --- | --- | --- |
| It's a "Label: value" line, and its section neither matches the question nor is cited (#495) | 0 | 2 | 0 | 1 | 9, all bw058 |
| The same, only for lines too short for the sentence check | 0 | 0 | 0 | 0 | 9, all bw058 |
| The same as the first, for every quote | 1 | 16 | 3 | 64 | 9, all bw058 |
| Its figures are all in the answer and it has no new word of the question (the 2026-12-28 rule) | 0 | 18 | 0 | 2 | 0 |
| Its words are anywhere in the answer | 0 | 4 | 0 | 0 | 0 |
| Its words are in a paragraph that cites the same section of the same document | 0 | 2 | 0 | 0 | 0 |

- **#495's rule fails.** It drops no wrong addition. On tuning it would drop "Denver and other US locations: $0.65 per mile" (b2033), a right
  answer. The locked check agrees: bw058 passes only through a line from a section called "Integration and Post-Deal". The recorded wrong
  section isn't a "Label: value" line either.
- **The figures rule stays out.** It drops the most repeats, but most of those bring a second document. It would drop the bt037 row whose loss
  removed this rule on 2026-12-28.
- **Words anywhere** drops two more repeats than the last rule, both on bh001. Each is the only citation of the section it's from, so they stay.

## The same-section rule: tried, not built

The last rule met the gate on the recorded turns. Chunks overlap, so one sentence can stand in two of them and come back under two labels. `main` compares
labels, so b2019 shows "Brightwell answers a request within 30 days." again right under a paragraph that starts with it. With the
rule (`same-section-rule.patch`), 2 of 1,953 answers change, both b2019 on 2026-12-23, and each loses only that repeat.

**Why it isn't built:** both reviews of #523 found a case the recorded turns don't have. Text under no heading is filed as one section, "Body", so
there "same section" means anywhere in the document. 12 corpus documents are like that, the travel policy and the employee handbook among them.
One reviewer's example is a file with two plain-text headings, "E1 Broker handshake error" and "E2 Queue storage error", each over the line
"Impact: Critical. Sync stops for every customer." Asked for both, the draft cites E1's line and the coverage pass returns E2's. `main` adds it. The rule drops it, and nothing says a
part is missing.

A stricter version, which drops a quote only when it lies in the text two chunks share, keeps E2 and gives the same 2 changes (run by a reviewer). It's more
code than 2 answers in 1,953 are worth.

**So #360 and #495 close without a rule.** On today's code no addition is from a wrong process and one wrong one is shown, and no rule
here catches it without losing right answers. #360 can be reopened if it's seen again. #495's fault has no recorded case, and the rule it proposes breaks right answers.

## Headings in quote salvage: no change

With headings accepted (`heading-salvage.patch`), 0 of 1,953 answers change. Salvage run on every draft, needed or not, gives the same text
too. Nothing gets better, so the code stays as it is. That answers the first bullet of #448. A heading alone states no fact, which is why salvage leaves it out.

## Which parts still go missing (for #442)

758 tuning turns had a draft and an answerable question. By the key, 18 miss a fact or a document; 6 of those show every asked fact and only lack
the second document. The first tuning set has no written facts, so its multi-part answers were read by hand, which adds bt039. That leaves 16 turns on 4 questions:

| Question | Turns | Lost where | The sentence | Does the asker know? |
| --- | --- | --- | --- | --- |
| b2047, how fast Legal answers on a press release | 10 | Search: the passage never came back (#431) | none in the draft | Yes: 9 show the missing-part line, 1 is refused |
| bt039, the month a commission is paid | 4 of 4 | Grounding | "... the customer pays in April 2027, and the commission is paid in **May 2027**." | No. The three rules show, the month doesn't |
| bt037, the normal approval for $20,000 | 1 of 4 | Grounding, then the coverage pass quoted the wrong row, which grounding refused | "\| Over $2,500, up to $25,000 \| Director \| F-110 \|" | No |
| bh002, which process compensation goes through | 1 of 3 | The draft, then the coverage pass returned nothing | none in the draft | No |

- **Silent losses are 6 turns on 3 questions**, under the 10 that #442's plan asks for, so it needs its new questions.
  In the v18 runs only bt039 shows it.
- **bt037 fits the planned fix**, telling the coverage pass which draft sentences were dropped. The document lists those cells one per line, so the
  model's table isn't an exact quote.
- **bt039 doesn't.** The month is worked out from three rules, so no document states it. In the one v18 run the coverage pass did list the
  month as unanswered, but that list alone never brings the missing-part line.
- **b2041 is no longer lost.** In 2 runs grounding dropped "The on-call engineering director approves the emergency and the CAB chair ratifies the
  change within **2 business days**.", and the coverage pass put the approver and the ratifier back. b2015 and bp003 recover the same way.

## What it doesn't show

- The replies were recorded under older code and prompts (v17 and v18). A new run words its drafts differently.
- A trace names a passage's document and section only, so every chunk of that section stands behind its label.
- One model, Claude Opus 5.6, set the labels. Two are debatable, b2047's note that a press release needs no NDA and
  bh005's callback step, and both count as right.
- 19 turns that failed when recorded have no draft and are left out of the last table.

## Reproduce

```bash
D=evals/results/2026-12-29-coverage-additions
git worktree add --detach verify/before 9df83be0
git worktree add --detach verify/heading 9df83be0 && git -C verify/heading apply "$PWD/$D/heading-salvage.patch"
git worktree add --detach verify/section 9df83be0 && git -C verify/section apply "$PWD/$D/same-section-rule.patch"
npx jiti $D/replay.ts verify/before verify/main.jsonl       # the same for verify/heading and verify/section
python3 $D/make-labels.py verify/main.jsonl                 # labels.json
npx jiti $D/check-rules.ts verify/main.jsonl                # rules.txt
npx jiti $D/lost-parts.ts verify/main.jsonl verify/heading  # lost-parts.txt
python3 $D/compare.py verify/main.jsonl verify/section.jsonl  # changes-same-section.txt, and verify/heading.jsonl for changes-heading-salvage.txt
```
