# Restore runbook

Getting lost or damaged data back on a company's own install. For a bad release, go back a version instead ([updating.md](../updating.md#go-back-to-the-version-before)). For documents that turned out wrong, roll back in Sources ([rollback.md](rollback.md#corpus)). Neither loses anything.

**No restore has ever been run, on staging or anywhere else** (31 December 2026). The steps are checked against the code, Wrangler 4.171.0 and Cloudflare's docs. The SQL has tests on a local database, and the commands that save the lists have read our staging. The [drill](#the-drill) at the end records what has been run.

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

You need your copy of the repo and Wrangler signed in to the install's account ([install.md, step 3](../install.md#3-create-the-empty-resources)). Run everything in the repo's folder and **in one terminal window**, since later commands use what step 1 sets.

A restore brings back more than what you lost: people you removed, their sessions, documents you closed or deleted since. So the order is fixed: offline, save today's lists, restore, close what came back, and only then online again.

### 1. Decide

Lost documents or readers: **corpus**. Lost people, chats or settings: **operations**. Not sure, or both: both, to the same minute. Where a step has a part for each, do only yours.

```bash
MINUTE='2026-12-31T09:00:00Z'       # a minute before the damage, in UTC
VERSION='v1.0.0'                    # what the bottom of Settings shows (or main, if you deploy from main)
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
curl -sS --max-time 10 "$APP/api/health"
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
  npx wrangler d1 execute useful-brain-corpus-production --remote --json --command="SELECT datetime(created_at / 1000, 'unixepoch') AS at, action, target_id, before_json, after_json FROM admin_audit WHERE created_at > unixepoch('$MINUTE') * 1000 ORDER BY created_at" > ~/useful-brain-restore/changes.json
  ```

  **You should see** a number at least one higher than the number of live documents.
- **Operations:** who is removed or erased, and everyone's role and departments. The second command shows the rule for keeping chats. Write it down:

  ```bash
  save operations people
  npx wrangler d1 execute useful-brain-operations-production --remote --command="SELECT months, datetime(updated_at / 1000, 'unixepoch') AS changed FROM chat_retention"
  ```

  **You should see** a number higher than the number of people. No row for the rule means chats are kept until deleted.

**If a file has 0 lines,** the database didn't answer, and the error is above it. **Don't go on without the lists.** Restore to the last minute it still worked (step 4, with that minute), save there, and then restore to the minute you want.

### 4. Restore

It asks before it starts:

```bash
npx wrangler d1 time-travel restore useful-brain-corpus-production --timestamp="$MINUTE"
npx wrangler d1 time-travel restore useful-brain-operations-production --timestamp="$MINUTE"
```

**You should see** `restored back to bookmark` for each. Go straight on to step 5.

### 5. Close what came back

**Operations.** The first command ends every session, reset link, open invite and connected app. The second removes again who was removed, and gives everyone the role and departments they had just before the restore:

```bash
npx wrangler d1 execute useful-brain-operations-production --remote --command="$(cat scripts/restore/people-close.sql)"
echo "-- $(date)" >> ~/useful-brain-restore/people.sql
npx wrangler d1 execute useful-brain-operations-production --remote --file="$HOME/useful-brain-restore/people.sql"
npx wrangler d1 execute useful-brain-operations-production --remote --command="SELECT (SELECT COUNT(*) FROM auth_sessions) AS sessions, (SELECT COUNT(*) FROM password_resets) AS reset_links, (SELECT COUNT(*) FROM invites WHERE accepted_at IS NULL) AS open_invites, (SELECT COUNT(*) FROM auth_users WHERE disabled_at IS NOT NULL) AS removed"
```

**You should see** 0 sessions, 0 reset links, 0 open invites, and as many removed people as before the restore. (The `echo` makes the file new, so Cloudflare runs it again if you repeat this.)

**Corpus.** The first commands load the list and pause every Drive folder. The last one shows what's live again and wasn't, or had other readers:

```bash
echo "-- $(date)" >> ~/useful-brain-restore/documents.sql
npx wrangler d1 execute useful-brain-corpus-production --remote --file="$HOME/useful-brain-restore/documents.sql"
npx wrangler d1 execute useful-brain-corpus-production --remote --command="$(cat scripts/restore/documents-compare.sql)"
```

Read that list. **Everything on it gets closed again**: a document deleted since is closed to everyone, and one with other readers gets the readers it had just before the restore. If you restored to get some of them back as they were, name them first. Leave this out otherwise:

```bash
npx wrangler d1 execute useful-brain-corpus-production --remote --command="INSERT OR REPLACE INTO restore_readers SELECT k.document_id, k.access_scope, k.allowed_roles, k.allowed_departments, (SELECT c.acl_group FROM chunks c WHERE c.generation_id = k.generation_id AND c.document_id = k.document_id LIMIT 1) FROM document_catalog k WHERE k.generation_id = (SELECT active_generation_id FROM corpus_state) AND k.document_id IN ('<document_id>', '<document_id>')"
```

Then close the rest:

```bash
npx wrangler d1 execute useful-brain-corpus-production --remote --command="$(cat scripts/restore/documents-close.sql)"
```

**You should see** no error. Run a second time, it says `no such table: restore_readers`: that's the proof that it's done.

### 6. Look before you go online

These only read:

```bash
npx wrangler d1 execute useful-brain-corpus-production --remote --command="SELECT COUNT(*) AS live_documents, (SELECT active_generation_id FROM corpus_state) AS live_version FROM document_catalog WHERE generation_id = (SELECT active_generation_id FROM corpus_state)"
npx wrangler d1 execute useful-brain-operations-production --remote --command="SELECT (SELECT COUNT(*) FROM auth_users) AS people, (SELECT COUNT(*) FROM conversations) AS chats, (SELECT datetime(MAX(created_at) / 1000, 'unixepoch') FROM messages) AS newest_message"
```

The numbers should fit that day, and `newest_message` should be just before the minute you chose. Wrong minute? Go back to step 4 with another one, earlier or later, and do step 5 again. That's allowed up to 10 times in 10 minutes. Keep the files from step 3: don't save again.

### 7. Back online

Only when step 5 is done. The deploy adds the tables that came after that minute, and puts the domain back:

```bash
gh variable set DEPLOY_ENABLED --body true
gh workflow run deploy.yml --ref "$VERSION" -f target=production
```

**It worked when** the run is green, and `curl -sS "$APP/api/health"` shows the same commit twice. If it stops at the health check, the address may need a few minutes: once it answers, run the deploy again.

### 8. Finish in the app

**After operations.** Everyone signs in again.

- **Erase people again.** This names whoever was erased and is back, with their chats. They can't sign in, but their data is there:

  ```bash
  npx wrangler d1 execute useful-brain-operations-production --remote --command="$(sed -n 's/^-- \(SELECT.*\)/\1/p' ~/useful-brain-restore/people.sql)"
  ```

  For each: **People**, **More**, **Erase data**. Run it again: it should find nobody.
- **Set Keep chats for again** if step 3 showed another rule than **Settings**, **Workspace**. The chats it had deleted are back, and go again by themselves: up to 500 every 5 minutes.
- **Chats people deleted themselves since then are back.** Nothing lists those, so tell people to delete theirs again.
- **Passwords** changed since are the old ones again. Where one was changed because someone else knew it, make a reset link: **People**, **More**, **Make reset link**.
- **Invites and reset links** that were open are gone: make new ones. People who joined since need a new invite too. Claude and ChatGPT have to be connected again.

**After corpus.**

1. In **Sources**, discard a draft that was being built at that minute. Its work stopped.
2. Delete the documents that step 5 closed. They're in the list with nobody under who can read them. One that came from GitHub or Drive has no **Delete**: the next sync takes it out (part 3). Then **Promote draft**. If there's nothing to delete but some readers changed, use **Re-index** and promote that: until then, search finds those documents by their words only.
3. In **Settings**, **Connectors**, look at each Drive folder's readers, then **Resume**. The next sync takes out what was deleted in Drive since. A sync that was running at that minute ends by itself within about 2 hours.
4. `~/useful-brain-restore/changes.json` lists what admins changed since that minute. Changes they still want, uploads included, have to be done again.
5. Don't roll back in Sources to a version from before the restore: those have the old readers and the deleted documents.

### 9. Check it

Run the **Health** workflow, open a document in **Library**, and ask a question that finds it. Then delete `~/useful-brain-restore`: it holds document ids and people's ids.

### To undo it

Do step 2, then restore to the bookmark from step 3 with `--bookmark=<it>` in place of `--timestamp`, then step 7. Everything is as it was before the restore, so there's nothing to close. What people did in between is lost.

## The search index

Usually there's nothing to do after a restore: the versions that were live before keep their entries in the index.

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

Run it on an install with made-up data. Before you start, write down the number of people, chats and documents, then note the time. After it: add a chat, remove one person and erase another, delete one document and give another fewer readers. Restore to the noted time. The chat should be gone, both people still shut out, and both documents still closed.

| Step | Last run | Took | What happened |
|---|---|---|---|
| Restore corpus | never | | |
| Restore operations | never | | |
| Undo a restore | never | | |
| Rebuild the search index | never | | |
| Recreate the bucket | never | | |
