# 0022: A turn that runs out of searches keeps what it found

Date: 2026-12-28. Status: proposed, accepted with Wasim's yes on its PR (#359, Lane 4). Changes the answer contract: an answer can now say that a part of the question is missing.

## Context

A turn may search four times. When it wanted more, its draft counted only if every paragraph was grounded, and anything else became a refusal. A question with three asked facts often ended with two found and cited, then the not-enough-evidence sentence, and the asker got nothing.

## Decision

- **A capped draft may keep its own checked paragraphs.** The question must ask for at least three facts, the draft must end with exactly the not-enough-evidence sentence, and at least two different paragraphs must quote a passage they cite. Anything else is refused as before, and no host pass runs after the cap.
- **Brain adds one fixed last paragraph, `kind: "missing_part"`.** Like the ticket note it states no company fact and cites nothing, and only the host can add it. The model can't.
- **It's an answered turn.** The answer type stays `grounded`, so a reload, Copy, Search, follow-ups and View as treat it like any answer, and Activity counts it as Answered. The eval scorers never pass one.
- **When unsure, it refuses.** Words can't tell "two found, one missing" from a refusal that quotes two related sentences.

## What follows

- After the search cap, a question for one or two facts still gets the whole refusal when a part is missing.
- The check compares words, not meaning. One fact can still count as two: two documents saying it in different words, a bold heading and its sentence, a table header and one row, two pieces of one sentence, or the same words in another order.
- A partial answer offers no document request and doesn't put the question in To fix. #407 keeps a question that was refused earlier listed after a partial answer, so it merges first or together with this.
- The gate missed one line (unanswerable 10/11 in one of two runs), and Wasim's yes covers that.
- What was measured, and what couldn't be, is in the [write-up](../../evals/system-evals/2026-12-28-partial-answers.md).

## Amended 2026-12-29 (#463, #475)

The rules above for three asked facts and two found paragraphs now hold only after the search cap. The same last paragraph also ends these answers:

- **A turn with searches left (#475):** its draft ends by saying there isn't enough evidence, and at least one cited paragraph passes the checks, whatever the number of asked facts. The line goes when the coverage pass adds a checked passage, leaves nothing unanswered and had no quote dropped. A draft that leaves a part out without saying so gets no line (changed for #442, below).
- **A turn with a failed search (#463):** one cited fact is enough. With no cited fact, or with a ticket proposed, the turn is unavailable. The turn's diagnostics say `searchFailed`, and the eval harness stops on it instead of scoring the answer.

## Amended 2026-12-30 (#551)

After the search cap, one found paragraph was always refused, also when it answered its part in full. A person who couldn't read the NDA Policy lost the answer about press releases too.

A found paragraph now counts alone, and for a question with two asked facts, when all of these hold:

- The part it answers asks how long (also "how many days") or how much, and the paragraph holds such a figure.
- It asks for the rule, not for what happened. "How quickly did it" and "last month" are refused, since no document says.
- That part points back at nothing: "how long does it run" is about another part.
- The asker's situation names what it's about ("A company wants to announce a joint press release with us").
- All the part's words stand in the quoted sentence or the one right before it. There are at least three, not counting common words and verbs like "answer" or "take".

Anything else is refused as before. Played without a model, each of 7,401 corpus sentences as the one found paragraph, no must-refuse question kept one: the 18 of the tuning sets, 15 of them again with a situation added to make it harder, and 8 new ones about past events and counts. The price: a part that asks who, which, where or for any other count still gets the whole refusal, and so does a question that describes no situation. A model that refuses by itself, before or after the cap, is unchanged.

## Amended 2026-12-30 (#442)

A draft that left a part out without saying so got no line, even when the coverage pass listed that part as open. Now that list brings the line too, on a turn with searches left.

- **Only the pass's own `unanswered` list brings the line.** Empty entries, "none", "n/a" and "nothing" don't count. A dropped quote or a reply that can't be read never brings it. They only keep one the draft asked for.
- **A late sum takes one fact off the list.** The pass writes the list with its own quotes in mind, but it can't know that those quotes let the host work out a sum. So one listed fact counts as answered then, also when the draft itself said a part is missing.
- **Beside a proposed action the list never brings the line**, since the pass can't see the action and may call it open. When the draft itself says a part is missing, any entry still keeps the line, so an entry about the action alone can leave it under a complete answer.
- **It never hints at a hidden document.** The pass reads only passages the asker may read, the line is the same fixed sentence, and the listed words are counted, never shown or stored.

Replayed without a model over 2,259 recorded turns: of 500 replies with a list, 49 weren't empty, and 46 of those already showed the line. The other 3 (`bs011`, `bt039` and `bw117`) gain it, and each part was really open. None of the 451 with an empty list gains it, and no answer's text changes.

The price: the scorers never pass an answer with the line, so a wrong entry in the list costs a right answer its point. The replies come from prompts v17 and v18, so the combined eval (#571) has to show that no right answer carries the line. When the pass lists nothing, as it did for most missing sums, the asker still isn't told.

What it still gets wrong, since the host counts the entries and can't tell them apart:

- The pass lists a part the answer or its own quote states: the line shows under a complete answer.
- A late sum, and the pass left the total off its list but named one other open part: the line stays away.
- A question that also asks for a ticket, and none is proposed: the pass may list the ticket, and the line shows.

## Amended 2026-12-31 (#621, #623)

Ways an answer still lost a part it had found, or hid that one was missing. Read from 1,885 stored tuning turns, 260 of them on questions that must be refused.

- **One found part after the cap.** "What's the nightly hotel cap in Dublin, who signs our NDA and how soon does Legal return redlines?" was refused in every run, though the answer had the cap: the word rules of #551 only know "how long" and "how much". When they can't tell, the coverage pass now gets the found paragraphs, with only the passages they cite, and lists which asked facts they leave open. Fewer than were asked, and they show with the line. Only for a conversation's first question with three asked facts or more, since that's what was measured, and only when no paragraph beside them fails the check. A failed search, a proposed action or an unreadable reply keeps the refusal. **The pass only judges:** nothing it quotes is shown after the cap.
- **An added passage no longer takes the line away.** The model had read the same passages when it said a part is missing. In the stored turns where the pass added something and listed nothing as open, it was wrong each time: a discount limit for a commission. A total worked out from the added passage still takes the line away, but only when the pass ran and that total is the one fact it called open.
- **A piece that stands in two lists of a passage isn't added,** since nothing says which one it's from.
- **An empty lead-in goes, and what's under it stays** (#623), also after the cap. Empty is a short fixed list, `EMPTY_LEAD_IN`: "Here's what I found:", "Based on the documents:", "Here is the answer:" and the like, in English and German.
- **Under any other line of the model's own, nothing is shown.** "Superseded caps:" or "If you're a contractor:" changes what follows, so the citation passes and the repair stay off, and the answer is a refusal. A document's own heading isn't such a line: it's cited and stays above its text.

The citation check itself is unchanged: each paragraph shown still has to pass it.

**The price:** one more short model call on a capped turn that would have been refused, and a line under a complete answer when the pass did find the part the draft called missing. And a right answer is refused under a harmless line that isn't on the list: a heading the model made up ("## NDA", "**NDA signing**") or a remark ("The documents don't say anything about contractors."). With searches left, those were dropped before and the cited sentence shown. In 2,777 stored turns no draft with a citation has one, but another model may write them more often. What was measured is in the [write-up](../../evals/system-evals/2026-12-31-whole-multi-part.md).
