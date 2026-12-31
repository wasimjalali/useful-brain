# What happens to a company's data

For a company's own install. Checked against the code of version 1.0.0 and the linked docs on 31 December 2026. It says what the software does. It isn't legal advice, and it promises nothing on behalf of Cloudflare or anyone else.

Everything lives in **your** Cloudflare account. The app sends nothing to us: no usage data, no error reports.

## Where it is

| What | Where | Kept in the EU? |
|---|---|---|
| The original files you upload or sync | R2 bucket `useful-brain-sources-production` | Yes, always |
| The documents' text, who may read them, the live version and the 10 before it, and who changed what in Sources | D1 `useful-brain-corpus-production` | If you made it with `--jurisdiction eu` |
| Names, emails, passwords (hashed), sessions (hashed), chats with the passages each answer used, tickets, settings, the log of admin changes | D1 `useful-brain-operations-production` | If you made it with `--jurisdiction eu` |
| The search index: each passage as a list of numbers, with who may read it. No text | Vectorize | No region is set |
| A running answer's live steps, with document titles and checked paragraphs, for about 20 minutes | Durable Objects | No region is set |
| Job ids | Queues | No region is set |
| **What a background job is working on, some of it word for word:** the sentences the check for documents that disagree compares, the words of a ticket someone approved, and the file names of a sync | Workflows | **No region is set.** The check's sentences and the ticket's words go 1 day after the job ends, the rest [after 7 days](https://developers.cloudflare.com/workflows/reference/limits/) |
| Connected apps' sign-ins, encrypted or hashed, only if you turn them on | KV | No region is set |

Queries, answers and AI calls are processed wherever Cloudflare runs them. "Kept in the EU" is about [storage](https://developers.cloudflare.com/d1/configuration/data-location/) only.

GitHub holds the code, your settings and your encrypted secrets. No document, question or name goes there.

## What goes to the AI models

All of them run on Cloudflare Workers AI, in your account. The app calls Cloudflare, never the companies that made the models.

| For | Model | What it gets |
|---|---|---|
| Answers, drafts in To fix, tickets, checking documents that disagree | DeepSeek V4.1 Flash | the question, the chat so far, and passages the person asking may read. For the check: passages of the documents compared |
| Search | BGE-M3 and the BGE reranker | every document's text when it's indexed, and each question with the passages found for it |
| Scans and pictures | Mistral Small 3.1 | the picture |
| A file someone adds to a chat | DeepSeek, and Mistral for a picture or scan | the file's text or picture |

Cloudflare's docs for Workers AI ([Data usage](https://developers.cloudflare.com/workers-ai/platform/data-usage/), dated 16 October 2026, read 31 December 2026) say:

- it doesn't keep inputs or outputs once a request is done, except where the law or its agreements require it
- it doesn't use them to train AI models
- it may keep figures about a call, such as the time, the model, sizes and token counts, but not its content

**Dictation** uses no server. The speech model runs in the person's browser, and the recording never leaves their computer.

## Who else gets text

Nobody, until an admin turns on one of the first two. Turnstile is always on:

- **Claude and ChatGPT.** Off by default. When someone connects one, the search results and documents it opens go to Anthropic or OpenAI, under that person's own account there. The app can't take them back. What those companies say (read 31 December 2026):
  - **Claude** for Work and the API: [not used for training by default](https://privacy.claude.com/en/articles/7996868-is-my-data-used-for-model-training). Free, Pro and Max: chats are used if the person allows it, [without the raw content from connectors](https://privacy.claude.com/en/articles/10023580-is-my-data-used-for-model-training). Kept in the chat until deleted, then [gone within 30 days](https://privacy.claude.com/en/articles/10023548-how-long-do-you-store-my-data), with exceptions.
  - **ChatGPT** Business, Enterprise and Edu: [not used for training by default](https://openai.com/enterprise-privacy/). Free, Plus, Go and Pro: [may be used](https://help.openai.com/en/articles/11487775-connected-apps-in-chatgpt) while "Improve the model for everyone" is on.
  - So if you turn it on, tell people to use company accounts only. The app can't check which plan someone has.
- **GitHub and Google Drive sync** bring documents in. The app sends nothing back but its sign-in and which files it wants.
- **Cloudflare Turnstile** gets the IP address and browser signals of whoever signs in.

## Who can read what

| Who | What they can read |
|---|---|
| A member | Documents shared with everyone, their department or their role. Their own chats |
| An admin, in the app | Everyone's questions, votes and requests, and which documents an answer used, without the passages. Documents only like any member |
| An admin who wants more | Can give themselves a department or role, use **View as** to get answers as someone else, or make a reset link and sign in as that person. Each is recorded, and so is every use of a reset link, though not who used it. So choose admins as if they could read everything |
| Whoever manages the Cloudflare account | **Everything**: all documents, all chats, the files. The app keeps no record of what they read |
| Whoever can change the GitHub repo's workflows or holds the Cloudflare token | The same, in effect: they can deploy code that reads anything |

Passwords can't be read by anyone. Cloudflare as a company has the access its agreement with you gives it.

## Logs

- **Activity**, in the app, keeps admin changes and each question with its steps. There's no time limit on admin changes, but the address of someone who never joined goes from them. A question's steps go with its chat.
- **Cloudflare's Workers Logs** get our own lines from about 1 in 10 requests to the two back-end Workers, [for 7 days](https://developers.cloudflare.com/workers/observability/logs/workers-logs/). They hold codes, times and ids, never questions, passages or names. The web Worker keeps no logs there.
- **What people type into Search stays out of them.** It's part of a request's address, so two settings are on in every Worker: Cloudflare writes no line of its own for a request (`invocation_logs`), and cuts the search words from any address it does log (`redact_query_string`). By its docs, read 31 December 2026. We haven't looked at a log since turning them on.

## Deleting

| What | What really happens |
|---|---|
| Someone deletes a chat | Its questions, answers and passages are deleted at once. A document request made in it stays, with the question's words and who asked |
| **Keep chats for** 12, 6 or 3 months | The same, for every chat with no message for that long. Document requests go too, that long after they were asked or answered. Without it, chats stay until deleted, and requests until the person's data is erased |
| A person is removed | They can't sign in from then on. Their chats and name stay |
| **Erase data**, on a removed person | Their chats, requests, name, email and sign-in are deleted. Tickets and the log of changes stay, without their name. A private document of theirs stays stored, closed to everyone. What documents or other people's chats say about them stays too |
| An invite nobody used | It works for 7 days. 30 days after it expired or was revoked, the address is deleted, also from the log of changes, which then says "someone" |
| **A document is deleted in Sources** | Once that draft is promoted, nobody finds, opens or gets answers from it. **But its text and its original file stay with the versions that were live before, so an admin can roll back.** Only the last 10 of those are kept: after 10 more publishes both are deleted by themselves, usually within the hour. Its file name stays in the history, and its title in Activity's **Admin changes**. Old answers keep the passages they used, hidden from people who may not read them. Sentences from a check for documents that disagree go within a day of that check |
| **An old version**, once 10 newer ones were live | Its text, its search entries and the files only it used are deleted. When it was live, how many documents it had and who promoted it stay, and so do the title, headings and readers of documents that chats quote from it. The same goes for a draft that failed, half an hour after it closed |
| A file added to a chat | Its text goes after 24 hours at most. The file itself is never stored. The words an answer quoted go with it |
| A connector is disconnected | Its documents stay until you delete them. GitHub's stored token is cleared, but works until you delete it on GitHub |

**Not possible in the app today: wiping every copy of one document at once.** If you must, for example because it should never have been uploaded, delete the file in the R2 bucket by hand. Its text in the 10 older versions goes only as new ones are published. Any change counts, such as a **Re-index** you promote. We have no tested steps to remove it sooner. So check what you upload. The open issue: [#650](https://github.com/wasimjalali/useful-brain/issues/650).

**The last 30 days.** [Time Travel](https://developers.cloudflare.com/d1/reference/time-travel/) can bring both databases back to any minute of the last 30 days, and it can't be switched off. So whatever was deleted can still be brought back for 30 days, by whoever manages the Cloudflare account. A restore brings it back, erased people included, so [delete it again right after](runbooks/restore.md#restore-the-databases). For that, note the date and id of everyone you erase, outside the app.

**Stopping for good:** delete the three Workers, both databases, the bucket, the queues, the index and the KV store in your Cloudflare account, then the GitHub repo.
