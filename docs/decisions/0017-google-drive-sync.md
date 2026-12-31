# 0017: Google Drive folders sync through a service account, and may publish by themselves

Date: 2026-12-23. Status: accepted (Wasim's OK on the "Always current" fleet, 2026-12-23, tracking issue #353).

## Context

People keep documents in Google Drive. An admin uploaded every file by hand, so answers went stale as soon as someone edited the original. The GitHub connector (decision 0006) already turns a changed repository into a draft with every check. Drive differs in four ways that decide the design: it has no commit to pin, its change feed misses files inside a moved folder, a listing can be incomplete and still answer 200, and Google Docs have no bytes of their own.

## Decision

**Access**

- One Google service account per environment, with the `drive.readonly` scope. It has no role in the Google Cloud project and no domain-wide delegation, so it sees only the folders someone shares with its address. Settings shows that address.
- Its key is the Worker secret `GOOGLE_DRIVE_SERVICE_ACCOUNT_KEY`, on Ingestion only. It's never in D1, a log or the repo. Brain asks Ingestion two questions over a private Service Binding (`DriveAccess`): the address, and whether one folder can be opened. No public route reaches that entrypoint.
- An admin picks the readers in Useful Brain. Drive's own sharing is never read or copied, and Settings says so.
- An admin can connect up to 20 folders, each with its own readers. A folder connected inside another one belongs to its own connection only, also after it's disconnected: the outer folder's readers could be wider. Connecting one has the outer folder checked next, and its copies leave with that draft.

**One version of a folder, or none**

- Every sync lists the whole tree and compares it with the folder's live documents. The change feed isn't used.
- A listing counts only when it's complete. A page marked `incompleteSearch`, an entry that can't be read, a failed page or a subfolder the account can't open (Drive lists that one as empty; only `canListChildren` tells) fails the sync. A failed sync removes nothing.
- Drive has no snapshot, so the sync makes one: list, copy the changed files to R2, list again. The draft opens only when both listings match and the live documents are still the ones it compared with. It tries three times, then says the folder keeps changing.
- A file's version is its checksum, or a Google file's last edit, plus its type and path. An unchanged file is skipped.
- Shortcuts are never followed: they can point outside the folder.
- Docs come in as Word files and Sheets as Excel files, through Google's own export, so they read like an upload. Google stops an export at 10 MB; that file fails with that reason and the rest go on.
- A file that can't come in keeps its last version that worked, unless its readers changed or it was emptied. Settings lists it with the reason. It isn't fetched again until it changes or an admin syncs by hand.
- A file Drive doesn't deliver after four tries is left out the same way, and every check tries it again. When Drive delivers none of several files, the sync fails and changes nothing. The same goes for one Drive lists but never delivers as listed, and one whose indexing fails for a passing reason (changed 2026-12-31, #622; it used to end the sync). An unavailable search index or a closed draft still ends the sync, and so does a sync where every file read fails and more than one wasn't already left out that way; it records those files, so the next check goes on without them.

**When**

- Each folder is checked every hour, by Brain's existing five-minute maintenance cron. Sync now runs it at once.
- A sync never adds to a draft it didn't open. While one is open it waits, says so, and starts when that draft closes.
- A Drive sync's draft that nobody added to is discarded after a day without a click, when its checks failed or when it's ready and another folder waits (added 2026-12-31, #630). Its folder syncs again an hour later, so nothing is lost. The wait doubles each time (32 days at most) until something of that folder goes live, since each new draft embeds the same files again. An admin's draft, a GitHub sync's and one whose folder is paused or disconnected stay: nothing would make those again.
- The owner is told when what a Drive sync found isn't live 2 days after it was first found, 1 day when it removes documents or changes readers, and when a connection's syncs have failed for a day (`sync_failing_since`; added 2026-12-31, #630).

**Publishing by itself**

- "Publish when checks pass" is off by default and set per folder. A draft then goes live without a click only when all of this holds, checked in the same database batch as the promotion:
  - this folder's sync opened the draft and nothing else is in it;
  - every check passed, reconciliation included, with 0 leaks;
  - the folder is still connected with the option on, and its readers are the ones the draft carries;
  - the live documents are the ones the draft was built on;
  - the admin who turned it on is still an active admin (a flag on the folder: only Brain can see the roles, so it sets the flag when a role or an account changes and checks it again every five minutes);
  - the last promotion wasn't a rollback. Otherwise the next sync would undo it. An admin's next promotion ends the hold, and Settings says so.
- Anything else leaves the draft waiting for an admin. The change log records the publish as the sync's and names the admin who turned the option on.

**Pause and Disconnect**

- Both take one click and stop a running sync at its next step.
- Disconnect keeps the documents already synced, with their readers. They stop updating and an admin can change or delete them in Sources. Removing them at once would take answers away from people because of a settings click.

The public demo has no sync: its Brain has no binding and no Drive routes.

## Options considered

- **Per-user OAuth:** a person's token sees everything that person can, and dies when they leave. Rejected for least privilege.
- **The key in Brain:** one binding fewer, but Brain runs the model loop and handles user input. Rejected.
- **`changes.list` instead of a full listing:** fewer requests, but a moved folder's files don't appear in it, so documents would stay live after they left the folder. Rejected. A full listing of the largest folder allowed is a few hundred requests an hour, far under Drive's limits.
- **Copying Drive's sharing into readers:** Drive shares with people and links, Useful Brain with roles and departments. A wrong mapping leaks. Rejected.
- **Disconnect removes the documents:** see above. Rejected as a default.
- **A new hourly cron:** the existing maintenance run already republishes lost jobs. A due time per folder is enough.

## What follows

- Corpus migration `0010_drive_sync.sql` (additive). CI now deploys Ingestion before Brain, because Brain binds to it.
- The master plan asks for explicit promotion. For one folder, an admin's standing choice now counts as that; every draft check and decision 0010's guard still apply first.
- Key setup and rotation: `docs/runbooks/operations.md`, "Google Drive service account".
- Sources: [Drive exports](https://developers.google.com/workspace/drive/api/guides/ref-export-formats), [downloads](https://developers.google.com/workspace/drive/api/guides/manage-downloads), [limits](https://developers.google.com/workspace/drive/api/guides/limits), [service account sign-in](https://developers.google.com/identity/protocols/oauth2/service-account), [limited-access folders](https://developers.google.com/workspace/drive/api/guides/limited-expansive-access), all read 2026-12-23.
