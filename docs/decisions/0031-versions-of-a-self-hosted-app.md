# 0031: 1.0.0 is self-hosted, one install for each company

Date: 2026-12-31. Status: accepted with build loop 6 (tracking issue #630, Lane 4).

## Context

`package.json` said 0.1.0 since the start, and nobody could tell what a new number would mean. Companies now install the app themselves ([0030](0030-install-without-editing-files.md)), and Settings shows the version. Someone who runs it needs to know from the number alone whether an update is just a deploy.

## Decision

**What 1.0.0 is.** A company downloads the repo and runs it in its own Cloudflare account, under its own address. One install serves one company. We host nothing for them and see nothing of theirs. There's no billing, signup or tenants. It's ready to install, which isn't the same as proven with real company data: that's still Phase 7B (#86).

**What the number means,** for whoever runs an install:

| Part | Goes up when | What a company does |
|---|---|---|
| First (**2**.0.0) | Something must be done by hand: a new resource, value or token permission, or documents that must be indexed again. Or there's no way back to the version before | Reads the notes first |
| Second (1.**1**.0) | Something new, migrations included. A deploy is enough | Deploys |
| Third (1.0.**1**) | Fixes only | Deploys |

It says nothing about the code's internals: there's no public API to keep stable.

**Who raises it.** The last PR of a release changes the number in `package.json` and the lockfile and adds the notes to [releases.md](../releases.md). Whoever builds it proposes the number, and Wasim decides with his pick of that PR. A PR in between never touches it.

**What makes it a release.** After that PR is merged and live QA on staging passed, its merge commit gets the tag `v<number>` and a GitHub release with the same notes. Wasim says yes to each tag. A tag is never moved or used again: a mistake gets a new number.

**Companies deploy tags, not `main`.** Between releases `main` still shows the last number, while staging and the demo already run what comes next.

## Rejected

- **Staying at 0.x until a company runs on real data.** The number would say "don't install this", while the guide says how.
- **A number raised by CI on every merge.** It would count our merges, not tell a company what to do.
- **A CHANGELOG at the top of the repo.** The notes belong with the other pages a company reads, and there are no new root guides.

## What follows

- A PR that needs something by hand on an install says so in its description, so the release's last PR can collect it.
- The notes name anything that stops a rollback. The technical detail stays in [rollback.md](../runbooks/rollback.md).
- We support the newest version only. A fix for an older one is the next number.
