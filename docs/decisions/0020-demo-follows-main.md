# 0020: The public demo follows main

Date: 2026-12-24. Status: built. Asked for by Wasim. Lane 4: changes decision 0005's demo rule.

## Context

Decision 0005 made the demo a manual job that waited for Wasim's approval. Nobody ran it: staging moved on with every merge while `brain.usefulbuild.com` still served a hand deploy from before CI deploys existed. The one CI run that was started (2026-12-14) sat waiting for approval, and the demo's data job never ran.

## Decision

- **A merge to `main` deploys staging, then the demo.** A failed staging deploy stops the demo's, so the public site keeps its last good version.
- **No reviewer on the `demo` Environment.** It still deploys only from `main`, with admin bypass off. `main` needs a pull request with green `ci` and `pr-gates`, the same wall staging has.
- **The data moves with the code.** The deploy builds the Brightwell corpus from the commit and replaces the demo's when the two differ. It skips an identical one, because a rebuild gives every passage a new id and would break citations open in visitors' chats.

## What it doesn't change

The demo stays model-free, read-only for visitors and synthetic only. Rollback and a forced data rebuild stay manual jobs in `ops.yml`. A rollback holds until the next merge.
