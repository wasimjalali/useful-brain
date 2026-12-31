# 0033: Erase a removed person's data, and choose how long chats are kept

Date: 2026-12-31. Status: accepted with build loop 6 (tracking issue #630, Lane 4). Changes one line of the master plan: chats were planned to be kept 90 days, and are kept until deleted unless an admin picks a shorter time.

## Context

Removing someone only closes their account. A company has to be able to delete what it holds about a person who asks, or who left, and to stop keeping old chats. At the same time it has to keep a record of what its admins did and where its documents came from.

## Decision

**Erasing a person**

- Only someone who was removed can be erased, by an admin, after one confirm. It can't be undone.
- **Their rows in `principals` and `auth_users` stay, with nothing in them.** The name becomes "Removed person", the email a made-up one, the password goes and `erased_at` is set. More than ten tables point at those rows, so every record that stays leads to "Removed person" by itself, and every check that refuses a removed account goes on refusing this one.
- **What's theirs is deleted**: chats and all that hangs on them, files in chats, votes, requests, sessions, sign-in attempts, reset links, connected apps, roles, departments and question counts. A request goes whole: without the person, their words and the chat, nothing useful is left of it.
- **What the company needs stays, without the name**: the audit trail, view-as audits, documents' history, eval runs and tickets. Invite rows in the audit trail lose the email. A ticket was already sent to the desk, so it keeps its words, except the person's full name and email.
- **Their question's words in To fix's own tables go too.** A fix that waits in a draft, or a dismissal, stays when someone else's same question needs it. Only their chats and requests lead to those words, so an erase misses the ones of a question they sent no request for and whose chat they had deleted themselves. Without a rule for chats, those stay, with no name.
- **Private documents they own stay in the corpus, closed to everyone.** Nobody else may read them, so nobody could check what a delete would take. Uploads, GitHub and Drive can't make a private document, so a company's own install has none.
- **The list of tables is a test.** `workers/brain/test/person-data.ts` names every table of both databases and what an erase does to it. A new table, or any new column, fails the test until someone decides.

**Keeping chats**

- One rule for the whole workspace: until deleted (the default), or 12, 6 or 3 calendar months after a chat's last message.
- The scheduled job deletes, with the same statements as a person's own Delete.
- **Document requests go by the same rule**, open ones too, counted from when they were last asked, answered or declined. They hold the question's words and who asked. A request counts for itself: a person's own Delete of a chat keeps it, and a chat that goes on doesn't. An open one stays while a fix for it waits in a draft, so its asker still hears about it.
- **So do the words in To fix's own tables:** fixes and marks once they're settled, and dismissed questions. An erase finds those words only through the person's chats and requests, so once the rule has deleted these, the words go by the rule too, up to one more of its periods later. To fix itself doesn't use them by then.

**People who never joined**

- They have no account, so nobody can erase them. The scheduled job forgets them: an invite's row 30 days after it expired, and the address in its audit rows 30 days after the last invite to it ended. A revoke ends an invite at once. One closed with the admin who sent it counts from its expiry.
- The audit rows stay and read "someone". An address with an account, or with an invite that's open or was accepted, stays.

**Using a reset link is in the audit trail**, about the person and with the name of whoever made the link. Nobody is signed in on that page, so who used it isn't known, and it can be the admin who made it. No token and no IP is kept.

**All of it works in bounded steps.** One transaction deletes 25 chats and one run at most 20 of those, 500 requests and 500 rows from each of To fix's tables, 100 invites and 100 addresses. An erase does the first run with the click, and Brain's 5-minute job goes on until nothing is left. Every step can stop anywhere and be repeated. The job repeats an erase's deletes for an hour, which catches an answer that was still running.

## What follows

- **An erase in the middle of something.** A running answer finds its chat gone and stores nothing. An open or approved ticket goes with its chat, and none is created. A Drive or GitHub sync goes on: it holds only an id. A folder that published on that admin's word already stopped when they were removed.
- **Numbers change.** After an erase, Overview, Activity and To fix count less for the days that person asked. After a shorter time, none of them changes: they look back at most 60 days. Only To fix loses the open requests that go. People's "Last active" can: it falls back to the last sign-in, or "Never".
- **Sign-in attempts go by themselves.** The scheduled job deletes everyone's once they no longer count toward the 15-minute limit.
- **Copies we don't hold in a table.** A ticket's approval runs in a Cloudflare Workflow whose input has the ticket's words. A finished one, approved, turned down, expired or failed, is kept for 1 day and then deleted by Cloudflare. Nothing reads it back: the decision is in D1. One that finished before this change keeps the account's default time. A turn's live steps go within 20 minutes. An app's encrypted token records in KV expire by themselves, name no person and stopped working when the person was removed. Files in chats never reach R2. D1's Time Travel can restore the database to any minute of the last 30 days, so an erased person is in that history until then: after a restore, erase them again. Old requests go again once the rule is set again, and people who never joined by themselves.
- **Not covered:** what documents or other people's chats say about the person, exports, legal holds, rules per person, and how long documents are kept.
