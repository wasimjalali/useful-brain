# Restore runbook

Getting lost or damaged data back on a company's own install. For a bad release, go back a version instead ([updating.md](../updating.md#go-back-to-the-version-before)). For documents that turned out wrong, roll back in Sources ([rollback.md](rollback.md#corpus)). Neither loses anything.

**No step here has ever been run, on staging or anywhere else** (31 December 2026). They're checked against the code, Wrangler 4.171.0 and Cloudflare's docs. The [drill](#the-drill) at the end records what has.

## What can come back

| What | Where it is | Can it come back? |
|---|---|---|
| Documents' text, who may read them, versions, connectors | D1 `useful-brain-corpus-production` | To any minute of the last 30 days on Workers Paid, 7 on Free ([Time Travel](https://developers.cloudflare.com/d1/reference/time-travel/)). Always on, no extra cost |
| People, chats, tickets, settings, the log of changes | D1 `useful-brain-operations-production` | The same |
| The search index | Vectorize `useful-brain-production-bge-m3` | It has no backup and needs none: it's rebuilt from the documents in D1 |
| The original files | R2 `useful-brain-sources-production` | **No.** R2 [keeps no older versions](https://developers.cloudflare.com/r2/api/s3/api/). Without them, search and answers still work, and only **Download original** stops. Keep your own copies |
| The speech model for dictation | the same bucket | Yes, the next deploy copies it again |
| Claude's and ChatGPT's sign-ins | KV | No. People connect again |
| Secrets | GitHub and the Workers | Neither shows them again. Take them from your password manager, or make new ones |

Time Travel works on a database that still exists. Cloudflare's docs promise nothing for one that was deleted, so treat a deleted database as gone.

**A restore takes the whole database back, for everyone.** Everything written since that minute is lost: chats, invites, documents. It can't bring back one person's chat.

## Restore the databases

You need your copy of the repo and Wrangler signed in to the install's account ([install.md, step 3](../install.md#3-create-the-empty-resources)). Times are in UTC.

1. **Decide which one.** Lost documents or readers: corpus. Lost people, chats or settings: operations. Not sure, or both: restore both to the same minute.
2. **Quiet things down.** Ask people to stop. In **Sources**, promote or discard the open draft. In **Settings**, **Connectors**, pause the Google Drive folders. If people can't be asked to stop, take the app offline: in the Cloudflare dashboard, Worker `useful-brain-production`, **Settings**, **Domains & Routes**, remove the domain. Step 6 puts it back.
3. **Write down where you are now**, so you can undo this. Keep both bookmarks it prints:

   ```bash
   npx wrangler d1 time-travel info useful-brain-corpus-production
   npx wrangler d1 time-travel info useful-brain-operations-production
   ```

   **Before you restore operations, also write down who was removed or erased, and the rule for keeping chats.** The restore brings those people back, and the list with it is gone:

   ```bash
   npx wrangler d1 execute useful-brain-operations-production --remote --command "SELECT id, datetime(disabled_at / 1000, 'unixepoch') AS removed, datetime(erased_at / 1000, 'unixepoch') AS erased FROM auth_users WHERE disabled_at IS NOT NULL"
   npx wrangler d1 execute useful-brain-operations-production --remote --command "SELECT months, datetime(updated_at / 1000, 'unixepoch') AS changed FROM chat_retention"
   ```

   Mark the people whose date is after the minute you'll restore to. They have only an id here, since an erased person has no name any more. No row in the second answer means chats are kept until deleted.

   If the database is too broken to answer, you need your own list. So each time you erase someone, note the date and their id outside the app.

4. **Restore**, to a minute before the damage. It asks before it starts. Leave out the database you don't need:

   ```bash
   npx wrangler d1 time-travel restore useful-brain-corpus-production --timestamp=2026-12-31T09:00:00Z
   npx wrangler d1 time-travel restore useful-brain-operations-production --timestamp=2026-12-31T09:00:00Z
   ```

5. **Look before you go on.** These only read:

   ```bash
   npx wrangler d1 execute useful-brain-corpus-production --remote --command "SELECT COUNT(*) AS live_documents, (SELECT active_generation_id FROM corpus_state) AS live_version FROM document_catalog WHERE generation_id = (SELECT active_generation_id FROM corpus_state)"
   npx wrangler d1 execute useful-brain-operations-production --remote --command "SELECT (SELECT COUNT(*) FROM auth_users) AS people, (SELECT COUNT(*) FROM conversations) AS chats, (SELECT datetime(MAX(created_at) / 1000, 'unixepoch') FROM messages) AS newest_message"
   ```

   The numbers should fit that day, and `newest_message` should be just before the minute you chose. Wrong minute? Restore again to another one, earlier or later: that's allowed, up to 10 times in 10 minutes.
6. **Deploy the version you run now**, as in [install.md, step 8](../install.md#8-the-first-deploy). It adds the tables that came after that minute, and puts the domain back.
7. **After restoring operations, undo what came back. Do it at once, in this order:**
   - **End every session**, since ones that were closed are open again. Everyone signs in again:

     ```bash
     npx wrangler d1 execute useful-brain-operations-production --remote --command "DELETE FROM auth_sessions"
     ```

   - **Remove and erase people again.** Whoever was erased since that minute is back, with their name, chats and password, and can sign in. Find who the ids from step 3 are:

     ```bash
     npx wrangler d1 execute useful-brain-operations-production --remote --command "SELECT id, name, email FROM auth_users WHERE id IN ('<id>', '<id>')"
     ```

     Then **People**, **More**, **Remove** for each one marked, and **Erase data** for those who were erased.
   - **Set Keep chats for again** if step 3 shows another rule than **Settings**, **Workspace**. The chats it had deleted are back, and go again by themselves: up to 500 every 5 minutes.
   - **Tell people that chats they deleted themselves since then are back.** Nothing lists those, so each person deletes their own again.
   - **Passwords** changed since are the old ones again. Where one was changed because someone else knew it, make a reset link (**People**, **More**, **Make reset link**).
   - **Claude and ChatGPT:** if access is on, turn it off and on again in **Settings**, **Workspace**. Otherwise apps that were disconnected could work again.
   - **Admins:** check in **People** that the list is right. Roles changed since are back too.
8. **After restoring corpus:** in **Sources**, discard a draft that was being built at that minute. Its work stopped. A sync that was running then ends by itself within about 2 hours. Repeat reader changes and deletions made since. Then resume the Drive folders.
9. **Check it:** run the **Health** workflow, open a document in **Library**, and ask a question that finds it.

**To undo it,** restore to the bookmark from step 3 with `--bookmark=<it>` in place of `--timestamp`, then deploy again.

## The search index

Usually there's nothing to do after a restore: the versions that were live before keep their entries in the index.

Rebuild it when the index was deleted or damaged, or when a draft after a restore fails because "the search index hadn't caught up" and running its checks again doesn't help. That second case only happens with `VECTORIZE_API_TOKEN` set: the index then holds more than 2,000 entries the restored database doesn't know.

Until the rebuild is promoted, answers search by words alone and find less.

1. In **Sources**, discard the open draft.
2. Delete the index, if it still exists: `npx wrangler vectorize delete useful-brain-production-bge-m3`. It asks first.
3. Create it again with the last two commands of [install.md, step 3](../install.md#3-create-the-empty-resources): the index, then its `acl_group` metadata index, before any document goes in.
4. Deploy the version you run now, so the Workers are bound to the new index.
5. **Sources**, **Re-index**, wait for the checks, then **Promote draft**. It reads every document's text from D1, so no file is needed. For 1,000 pieces of text the model costs well under a cent.

Past generations can't be rolled back to after this, since their entries are gone. The app says so.

## The files

A lost bucket: create it again with the `r2 bucket create` command of [install.md, step 3](../install.md#3-create-the-empty-resources), then deploy. That brings back the speech model and uploads. The old originals stay gone. To have a document's original again, upload the file again.

## Everything at once

Order matters: the databases, a deploy, the search index, the files' bucket if it's gone, then the check in step 9. If the bucket or the index is missing, create it before the deploy, which refuses to start without it.

## Longer than 30 days

Nothing is kept for longer by itself.

- **Operations** can be exported: `npx wrangler d1 export useful-brain-operations-production --remote --output=<file>`. The file holds every chat and account, so keep it encrypted, and delete it in time. The app can't reach the database while it runs.
- **Corpus can't be exported.** Cloudflare [refuses a database with full-text search tables](https://developers.cloudflare.com/d1/best-practices/import-export-data/), and this one has two. Keep your own copies of the files.

## The drill

Run it on an install with made-up data. Before you start, write down the number of people, chats and documents, then add one chat, one person and one document, note the time between, and restore to it.

| Step | Last run | Took | What happened |
|---|---|---|---|
| Restore corpus (steps 1 to 6, 8, 9) | never | | |
| Restore operations (steps 1 to 7, 9) | never | | |
| Undo a restore | never | | |
| Rebuild the search index | never | | |
| Recreate the bucket | never | | |
