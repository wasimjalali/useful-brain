# Restore runbook

Getting lost or damaged data back on a company's own install. For a bad release, go back a version instead ([updating.md](../updating.md#go-back-to-the-version-before)): that loses nothing.

**No restore has ever been run, on staging or anywhere else** (31 December 2026). The steps are checked against the code, Wrangler 4.171.0 and Cloudflare's docs. The SQL has tests on a local database, and the commands that save the lists have read our staging. The [drill](#the-drill) at the end records what has been run.

## What can come back

| What | Where it is | Can it come back? |
|---|---|---|
| Documents' text, who may read them, versions, connectors | D1 `useful-brain-corpus-production` | To any minute of the last 30 days on Workers Paid, 7 on Free ([Time Travel](https://developers.cloudflare.com/d1/reference/time-travel/)). Always on, no extra cost |
| People, chats, tickets, settings, the log of changes | D1 `useful-brain-operations-production` | The same |
| The search index | Vectorize `useful-brain-production-bge-m3` | It has no backup and needs none: it's rebuilt from the documents in D1 |
| The original files | R2 `useful-brain-sources-production` | **No.** R2 [keeps no older versions](https://developers.cloudflare.com/r2/api/s3/api/), and the app deletes a file once none of the last 10 versions uses it. Without them, search and answers still work, and only **Download original** stops. Keep your own copies |
| The speech model for dictation | the same bucket | Yes, the next deploy copies it again |
| Claude's and ChatGPT's sign-ins | KV | No. People connect again |
| Secrets | GitHub and the Workers | Neither shows them again. Take them from your password manager, or make new ones |

Time Travel works on a database that still exists. Cloudflare's docs promise nothing for one that was deleted, so treat a deleted database as gone.

**A restore takes the whole database back, for everyone.** Everything written since that minute is lost: chats, invites, documents. It can't bring back one person's chat.

## Restore the databases

You need your copy of the repo and Wrangler signed in to the install's account ([install.md, step 3](../install.md#3-create-the-empty-resources)). Run everything in the repo's folder and **in one terminal window**, since later commands use what step 1 sets.

A restore brings back more than what you lost: people you removed, their sessions, documents you closed or deleted since. So the order is fixed: offline, save today's lists, restore, close what came back, and only then online again.

### 1. Decide

Find what went wrong. The first three don't need a restore:

| What went wrong | What to do |
|---|---|
| A draft went live that shouldn't have, with wrong readers or documents deleted | **Sources**, **Past generations**, **Roll back** to the one before. The last 10 are kept. Readers that came from a Drive folder or GitHub: correct them in **Settings**, **Connectors** first |
| Someone was removed, or has the wrong role or departments | **People:** **Re-enable**, **Make admin** or **Edit access** |
| Someone was erased by mistake | Invite them again. Only to get their chats back: **operations**, and in step 8 **Re-enable** them instead of erasing them again, and make them a reset link |
| A wrong **Keep chats for** deleted chats or document requests | **operations**, to a minute before the rule changed, and set the right one in step 8 |
| Roles or departments of many people are lost or wrong | **operations**, and answer **yes** in step 5 |
| People, chats or settings are lost | **operations**, and answer **no** in step 5 |
| Documents or their readers are lost or wrong, and rolling back doesn't help | **corpus**, and name those documents in step 5 |
| Several of these, or you aren't sure | Both, to the same minute |

Where a step has a part for each database, do only yours. `MINUTE` is a minute before the damage, in UTC. `VERSION` is what the bottom of Settings shows, or `main` if you deploy from `main`.

```bash
MINUTE='2026-12-31T09:00:00Z'
VERSION='v1.0.0'
APP='https://brain.example.com'
```

### 2. Take the app offline

First make sure no deploy can put it back:

```bash
gh variable set DEPLOY_ENABLED --body false
gh run list --workflow deploy.yml --limit 3
```

If the list shows a run that isn't `completed`, wait for it. Then, in the Cloudflare dashboard: **Workers & Pages**, `useful-brain-production`, **Settings**, **Domains & Routes**, and remove the app's domain.

```bash
curl -sS --max-time 10 "${APP:?}/api/health"
```

**You should see** an error, such as `Could not resolve host`. While it still answers with `{"version":...}`, wait a minute and ask again. Claude and ChatGPT are cut off with it. If alerts are on, an email that the app is down is right.

### 3. Save where you are now

The bookmarks are your way to undo this. Keep both:

```bash
npx wrangler d1 time-travel info useful-brain-corpus-production
npx wrangler d1 time-travel info useful-brain-operations-production
```

Then today's lists. They're in the databases you're about to put back, so after the restore they're gone:

```bash
mkdir -p ~/useful-brain-restore
save() {
  npx wrangler d1 execute "useful-brain-$1-production" --remote --json --command="$(cat "scripts/restore/$2-save.sql")" |
    node -e 'const rows = JSON.parse(require("fs").readFileSync(0)).flatMap((r) => r.results); console.log(rows.map((r) => r.sql).join("\n"))' > ~/useful-brain-restore/$2.sql
  wc -l ~/useful-brain-restore/$2.sql
}
```

- **Corpus:** every live document with who may read it, and the GitHub and Drive connections. The second command keeps the log of what admins changed since that minute, to read later:

  ```bash
  save corpus documents
  npx wrangler d1 execute useful-brain-corpus-production --remote --json --command="SELECT datetime(created_at / 1000, 'unixepoch') AS at, action, target_id, before_json, after_json FROM admin_audit WHERE created_at > unixepoch('${MINUTE:?}') * 1000 ORDER BY created_at" > ~/useful-brain-restore/changes.json
  ```

  **You should see** a number at least one higher than the number of live documents.
- **Operations:** whose account changed, who is removed or erased and how long chats are kept, then everyone's role and departments. The last command keeps the log of what admins changed since that minute:

  ```bash
  save operations people
  save operations roles
  npx wrangler d1 execute useful-brain-operations-production --remote --json --command="SELECT datetime(a.created_at / 1000, 'unixepoch') AS at, a.action, COALESCE(u.email, a.target_id) AS about, a.before_json, a.after_json FROM admin_audit a LEFT JOIN auth_users u ON u.id = a.target_id WHERE a.created_at > unixepoch('${MINUTE:?}') * 1000 ORDER BY a.created_at" > ~/useful-brain-restore/people-changes.json
  ```

  **You should see** more than the number of people for `people.sql`. For `roles.sql`, the number of people who weren't erased.

**If a file has 0 lines,** the database didn't answer, and the error is above it. **Don't go on without the lists.** Restore to the last minute it still worked (step 4, with that minute), save there, and then restore to the minute you want.

### 4. Restore

It asks before it starts:

```bash
npx wrangler d1 time-travel restore useful-brain-corpus-production --timestamp="${MINUTE:?}"
```

The second one goes straight on: it ends every session, reset link, open invite and connected app, and clears **Keep chats for**. Brain's 5-minute job also runs while the app is offline, and the old rule could make it delete chats and document requests.

```bash
npx wrangler d1 time-travel restore useful-brain-operations-production --timestamp="${MINUTE:?}" &&
  npx wrangler d1 execute useful-brain-operations-production --remote --command="$(cat scripts/restore/people-close.sql)"
```

**You should see** `restored back to bookmark` for each. `MINUTE: parameter not set` or `parameter null or not set` means this is a new terminal window: paste the three lines of step 1 and the `save` part of step 3 again.

### 5. Close what came back

**Operations.** This removes again who was removed, and switches off the password of every account that changed since: the old one is back, and someone else may know it. The second command names who can't sign in until they get a reset link:

```bash
echo "-- $(date)" >> ~/useful-brain-restore/people.sql
npx wrangler d1 execute useful-brain-operations-production --remote --file="$HOME/useful-brain-restore/people.sql"
npx wrangler d1 execute useful-brain-operations-production --remote --command="$(cat scripts/restore/people-links.sql)"
```

(The `echo` makes the file new, so Cloudflare runs it again if you repeat this.)

Then one question: **are roles or departments themselves what went wrong?**

- **No, or you aren't sure:** run this. Everyone gets the role and departments they had just before the restore, so nobody gets back what was taken from them since:

  ```bash
  echo "-- $(date)" >> ~/useful-brain-restore/roles.sql
  npx wrangler d1 execute useful-brain-operations-production --remote --file="$HOME/useful-brain-restore/roles.sql"
  ```
- **Yes:** leave it out, or it brings the damage back. Everyone keeps what they had at that minute, also those who were given less since: step 8 corrects them.

Then check:

```bash
npx wrangler d1 execute useful-brain-operations-production --remote --command="$(cat scripts/restore/people-check.sql)"
grep -c 'SET disabled_at' ~/useful-brain-restore/people.sql
```

**You should see** `sessions`, `reset_links`, `open_invites` and `chat_rules` at 0, `removed` at least the number under it, and `admins`, those who can sign in, at 1 or more.

**If `admins` is 0:**

- *`admins_need_link` is 1 or more:* fine. Go on, and make one of them a link in step 8.
- *Both are 0 and you answered no:* roles were the damage after all. Do step 4 again for operations, then this step with a **yes**.
- *Both are 0 and you answered yes:* there was no admin at that minute either. Take an earlier one, or go on and make a new admin in step 8.

**Corpus.** This loads the list, pauses every Drive folder and shows which documents weren't live just before the restore, or had other readers:

```bash
(cat scripts/restore/documents-narrow.sql; echo "-- $(date)") >> ~/useful-brain-restore/documents.sql
npx wrangler d1 execute useful-brain-corpus-production --remote --file="$HOME/useful-brain-restore/documents.sql"
npx wrangler d1 execute useful-brain-corpus-production --remote --command="$(cat scripts/restore/documents-compare.sql)"
```

Keep that list for step 8. Closing gives nobody more than they had then or just before the restore, since the text is the old one:

| `what` | Who can read it after closing |
|---|---|
| `deleted since` | Nobody |
| `fewer readers since` | The fewer |
| `more readers since` | Those of then, until you decide in step 8 |
| `other readers since` | Nobody, until you decide in step 8 |

If you restored to get some of them back as they were, name those first, each time you load the list. Leave this out otherwise:

```bash
npx wrangler d1 execute useful-brain-corpus-production --remote --command="UPDATE restore_readers SET what = 'kept' WHERE document_id IN ('<document_id>', '<document_id>')"
```

Too many to name? End it with `WHERE what = 'deleted since'` for every document that was gone, or `WHERE what LIKE '%readers since'` for every one with other readers.

Then close the rest. This also discards the draft that was open at that minute, ready or not, and ends every sync: they hold the old readers.

```bash
npx wrangler d1 execute useful-brain-corpus-production --remote --command="$(cat scripts/restore/documents-close.sql)"
```

### 6. Look before you go online

These only read. Do them after every restore, also a repeated one:

```bash
npx wrangler d1 execute useful-brain-corpus-production --remote --command="$(cat scripts/restore/documents-check.sql)"
npx wrangler d1 execute useful-brain-operations-production --remote --command="$(cat scripts/restore/people-check.sql)"
```

**Go on only when**

- `still_open` is 0. Any other number means something isn't closed. An error such as `no such table` means the list was never loaded. In both cases, do the corpus part of step 5 again.
- `sessions`, `reset_links`, `open_invites` and `chat_rules` are 0. If not, run the last command of step 4 again, without the restore: `npx wrangler d1 execute useful-brain-operations-production --remote --command="$(cat scripts/restore/people-close.sql)"`.
- `live_documents`, `people` and `chats` fit that day, and `newest_message` is just before the minute you chose.

Wrong minute? Go back to step 4 with another one, earlier or later, and do step 5 again. That's allowed up to 10 times in 10 minutes. Keep the files from step 3: don't save again. For corpus, do it within 30 minutes of step 5, or **Re-index** at the end ([why](#to-undo-it)).

### 7. Back online

Only when step 6 is right. The deploy adds the tables that came after that minute, and puts the domain back:

```bash
gh variable set DEPLOY_ENABLED --body true
gh workflow run deploy.yml --ref "${VERSION:?}" -f target=production
```

**It worked when** the run is green, and `curl -sS "${APP:?}/api/health"` shows the same commit twice.

**If not**

- *It stops at the health check:* the address may need a few minutes. Once it answers, run the deploy again.
- *"Migrations are forward-only":* you went back a version before this, and your databases or your last deploy are ahead of it. Nothing was changed, and the Workers still run your version. Put the domain back by hand, where you removed it in step 2: **Add**, **Custom domain**. Then check the address as above.

### 8. Finish in the app

**After operations.** Everyone signs in again.

- **An admin first**, if `admins` was 0. For one who needs a link: `npm run admin:link -- reset <their email> --url "${APP:?}"`. If there's no admin at all, for a new one with an email that has no account: `npm run admin:link -- first <email> --url "${APP:?}"`. The link works for 24 hours.
- **Reset links.** Everyone the second command of step 5 named needs one: **People**, **More**, **Make reset link**. Run that command again to see who hasn't used theirs. Everyone else signs in with their own password. An account that was gone just before the restore couldn't be compared: if someone else may know its password, make a link for it too.
- **Erase people again.** This names whoever was erased and is back, with their chats. They can't sign in, but their data is there:

  ```bash
  npx wrangler d1 execute useful-brain-operations-production --remote --command="$(sed -n 's/^-- \(SELECT.*\)/\1/p' ~/useful-brain-restore/people.sql)"
  ```

  For each: **People**, **More**, **Erase data**. Run it again: it should find nobody.
- **`~/useful-brain-restore/people-changes.json`** lists what admins changed since that minute. Do again what should still hold. **If you answered yes in step 5, do this before anything else**, starting with everyone who was given less.
- **Set Keep chats for again.** Until you do, no chat or document request is deleted. `grep 'Keep chats for' ~/useful-brain-restore/people.sql` shows what it was. Then the chats and requests it had deleted go again by themselves, up to 500 of each every 5 minutes.
- **Chats people deleted themselves since then are back.** Nothing lists those, so tell people to delete theirs again.
- **Invites and reset links** that were open are gone: make new ones. People who joined since need a new invite too. The addresses of people who never joined that are back go again by themselves, 30 days after their last invite ended. Claude and ChatGPT have to be connected again.

**After corpus.**

1. Go through the list of step 5. Delete each `deleted since`. For `more readers since` and `other readers since`, read the old text and then set the readers. One that came from GitHub or Drive has no buttons: the next sync puts it right (part 2). The first change opens a fresh draft, copied from what's live now. When it's ready, **Promote draft**. If the list only has `fewer readers since`, use **Re-index** and promote that: until then, search finds those documents by their words only.

   **More than 10 versions went live since `MINUTE`?** Count the promotions in `~/useful-brain-restore/changes.json`. Then the one that's live again lost its search entries, and search finds less. The draft you promote here makes them again. With nothing to change, use **Re-index** and promote that. **Download original** can fail for documents that were replaced or deleted since: upload the file again.
2. In **Settings**, **Connectors**, look at each Drive folder's readers, then **Resume**. The next sync takes out what was deleted in Drive since.
3. `~/useful-brain-restore/changes.json` lists what admins changed since that minute. Changes they still want have to be done again, and so do uploads, also those in the discarded draft.
4. Don't roll back in Sources to a version from before the restore: those have the old readers and the deleted documents.

### 9. Check it

Run the **Health** workflow, open a document in **Library**, and ask a question that finds it. Then delete `~/useful-brain-restore`, which holds document ids and people's ids, and after a corpus restore its two tables:

```bash
npx wrangler d1 execute useful-brain-corpus-production --remote --command="DROP TABLE IF EXISTS restore_readers; DROP TABLE IF EXISTS restore_today"
```

### To undo it

**Before step 7:** restore to the bookmark from step 3, with `--bookmark=<it>` in place of `--timestamp` and without the second half of the operations command. Then step 7. Everything is as it was, so there's nothing to close. If you closed the corpus (step 5) more than 30 minutes ago, the discarded draft is gone from the search index, and so are its original files. Had it gone live, search now finds less: **Re-index** in Sources and promote that, and upload those files again if you need their originals.

**After step 7,** people have used the app again, so it's a new restore: every step, with the time you did step 3 as `MINUTE`.

## The search index

Usually there's nothing to do after a restore: the live version and the 10 before it keep their entries in the index. Older ones lose them ([decision 0034](../decisions/0034-old-versions-are-deleted.md)), so after going back more than 10 publishes, **Re-index** and promote that. It reads the text from D1 and makes every entry again. Until then, answers search by words alone. **Roll back** checks this and refuses a version whose entries are gone.

Rebuild it when the index was deleted or damaged, or when a draft after a restore fails because "the search index hadn't caught up" and running its checks again doesn't help. That second case only happens with `VECTORIZE_API_TOKEN` set: the index then holds more than 2,000 entries the restored database doesn't know.

Until the rebuild is promoted, answers search by words alone and find less.

1. In **Sources**, discard the open draft.
2. Delete the index, if it still exists: `npx wrangler vectorize delete useful-brain-production-bge-m3`. It asks first.
3. Create it again with the last two commands of [install.md, step 3](../install.md#3-create-the-empty-resources): the index, then its `acl_group` metadata index, before any document goes in.
4. [Deploy again](../install.md#deploy-again), so the Workers are bound to the new index.
5. **Sources**, **Re-index**, wait for the checks, then **Promote draft**. It reads every document's text from D1, so no file is needed. For 1,000 pieces of text the model costs well under a cent.

Past generations can't be rolled back to after this, since their entries are gone. The app says so.

## The files

A lost bucket: create it again with the `r2 bucket create` command of [install.md, step 3](../install.md#3-create-the-empty-resources), then [deploy again](../install.md#deploy-again). That brings back the speech model and uploads. The old originals stay gone. To have a document's original again, upload the file again.

## Everything at once

Order matters: the databases (steps 1 to 6), a missing bucket or index created again, the deploy (step 7, which refuses to start without them), the rest of the steps, then the rebuild of the search index.

## Longer than 30 days

Nothing is kept for longer by itself.

- **Operations** can be exported: `npx wrangler d1 export useful-brain-operations-production --remote --output=<file>`. The file holds every chat and account, so keep it encrypted, and delete it in time. The app can't reach the database while it runs.
- **Corpus can't be exported.** Cloudflare [refuses a database with full-text search tables](https://developers.cloudflare.com/d1/best-practices/import-export-data/), and this one has two. Keep your own copies of the files.

## The drill

Run it on an install with made-up data. Before you start, write down the number of people, chats and documents, and leave a draft that's ready to promote. Then note the time. After it: promote the draft, add a chat, remove one person, erase another, take admin from a third and change the password of a fourth. Delete one document, give another fewer readers and a third more. Restore both to the noted time and answer **no** in step 5. The chat should be gone, the first two people shut out, the third no admin, and the fourth in need of a reset link, with neither password working. The first two documents should be closed, the third as it was at that time, and no draft open. Then do step 4 and 5 again for operations and answer **yes**: the third is an admin again.

| Step | Last run | Took | What happened |
|---|---|---|---|
| Restore corpus | never | | |
| Restore operations | never | | |
| Undo a restore | never | | |
| Rebuild the search index | never | | |
| Recreate the bucket | never | | |
