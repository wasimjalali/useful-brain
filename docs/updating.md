# Update to a new version

For a company that installed Useful Brain with [install.md](install.md). What changed in each version: [releases.md](releases.md). What the version number tells you: [decision 0031](decisions/0031-versions-of-a-self-hosted-app.md).

**Not run yet** on a company's install. Our staging takes every change through the same deploy workflow. Going back has never been run anywhere: its commands are checked against the workflow only.

To hear about new versions, open [our repo](https://github.com/wasimjalali/useful-brain) on GitHub and choose **Watch**, **Custom**, **Releases**.

## Update

Pick a quiet moment. Nothing updates by itself.

1. Read the notes of **every** version between yours and the new one. Yours is at the bottom of the Settings window. If the first number went up, there's something to do by hand, and the notes say what.
2. Write down the time, in UTC. If the update damages data, that's the moment to go [back to](runbooks/restore.md).
3. In your copy, take the new version and deploy it (here `v1.1.0`):

   ```bash
   git switch main
   git fetch https://github.com/wasimjalali/useful-brain.git tag v1.1.0
   git merge --ff-only v1.1.0
   npm ci
   git push origin main v1.1.0
   gh workflow run deploy.yml --ref v1.1.0 -f target=production
   ```

**It worked when** the **Deploy** run is green and Settings shows the new version. Ask one question to be sure.

**If not**

- *The run fails:* use the table in [install.md, step 8](install.md#8-the-first-deploy). Until the databases are changed, people keep using the old version. After that, running the deploy again picks up where it stopped.
- *`--ff-only` refuses:* your `main` has changes of its own. Run `git merge v1.1.0`, solve what conflicts, push, and deploy with `--ref main`. You then run something we haven't tested.
- *You use pull requests in your copy:* the check named `pr-gates` fails on our commits, because it's a rule for our own work. Push updates straight to `main` as above.

## What an update does to your data

Each version can bring **migrations**: small scripts that add a table or a column. The deploy runs the ones your databases don't have yet, before the new version goes live. You never run them by hand.

They only go forward. No version removes one, and the deploy refuses a version that lacks a migration your databases already have. Your documents, chats, people and settings stay. When a version needs your documents indexed again, its notes say so.

## Go back to the version before

You go back with the **Ops** workflow, not by deploying an old version. It switches the three Workers back, one at a time, in this order:

```bash
gh workflow run ops.yml --ref main -f job=rollback -f target=production -f worker=web -f reason='why'
gh workflow run ops.yml --ref main -f job=rollback -f target=production -f worker=brain -f reason='why'
gh workflow run ops.yml --ref main -f job=rollback -f target=production -f worker=ingestion -f reason='why'
```

They wait for each other. **It worked when** all three runs are green and Settings shows the old version. It stays that way until you deploy again.

Going back changes the code, not the data. The old version runs on the newer tables, which only have more in them. How far back you can go: [runbooks/rollback.md](runbooks/rollback.md#application), and "Going back" in the version's notes.

## What can't be undone

- **A migration.** The way back from damaged data is [the restore runbook](runbooks/restore.md), which also loses what people did since.
- **Deletes.** A chat that was deleted, by its owner or by **Keep chats for**, and a person whose data was erased. Going back to an older version doesn't bring them back.
- **An older version than your databases.** Rolling back works, deploying one doesn't.
