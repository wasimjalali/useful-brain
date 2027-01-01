# Install Useful Brain for your company

From nothing to a first answered question, in your own Cloudflare account. You run it yourself: there's no hosted version, and we have no access to yours. One install serves one company.

You need to be comfortable in a terminal. You never edit a file in the repo, so later versions come in cleanly.

**How far this is proven, 31 December 2026.** Nobody has followed this guide from start to finish yet. Our own staging deploys with the same workflow on every merge, with made-up data. Steps marked **not run yet** have only been checked against the code, its tests and the linked docs. Prices and limits were read on that same day.

- What happens to a company's data: [data-handling.md](data-handling.md). Read it before you load anything real.
- Taking a new version: [updating.md](updating.md). Getting lost data back: [runbooks/restore.md](runbooks/restore.md).

The examples use the address `https://brain.example.com`, the GitHub owner `acme` and the admin `ana@example.com`. Put your own in.

## What it costs

| What | Price | Notes |
|---|---|---|
| Cloudflare Workers Paid | [$5 a month](https://developers.cloudflare.com/workers/platform/pricing/) | Needed. A free database stops at 500 MB |
| Answers | about $0.0022 each | What the answer model cost in [our last test](../evals/system-evals/2026-12-31-whole-multi-part.md) of 120 questions, on made-up documents, at what the dearest of today's three providers asks. 100 questions a day is about $7 a month. The daily limit of 2,000 is about $4.40 a day. **Overview** shows what your answers really cost. Indexing, scans and checks are only on OpenRouter's own bill |
| OpenRouter, where the AI models run | [5.5% of each card payment, at least $0.80](https://openrouter.ai/docs/faq#pricing-and-fees) | You buy credits up front. It adds nothing to the models' own prices |
| Reading documents | cents | Indexing 91 documents costs well under a cent. Scans and pictures cost more, since a model reads each one |
| Storage | usually nothing extra | Workers Paid includes [5 GB of database](https://developers.cloudflare.com/d1/platform/pricing/), and the [first 10 GB of files](https://developers.cloudflare.com/r2/pricing/) are free. See how large a library can get, below |
| Turnstile, the check for bots at sign-in | [free](https://developers.cloudflare.com/turnstile/plans/) | |
| GitHub | $0, or [$4 a person a month](https://github.com/pricing) | A public copy is free. A private copy needs GitHub Pro or Team (step 2) |
| GitHub's build minutes | $0, or cents | Free for a public copy. In a private one a deploy uses about 25 minutes, about $0.15, out of the [$18 a month](https://docs.github.com/en/billing/reference/product-usage-included) that Pro and Team include. Alerts (step 12) use about $9 of it |

**How large a library can get:** a database holds [10 GB at most](https://developers.cloudflare.com/d1/platform/limits/), and about 12 copies of the library are in it: the live version, the 10 before it and a draft. 5,000 documents of three pages take about 1.8 GB. About 20,000 reach 8 GB, where the health check starts to warn.

Set a [budget alert](https://developers.cloudflare.com/billing/manage/budget-alerts/) in Cloudflare on the first day: **Manage Account**, **Billing**, **Billable Usage**, **Create budget alert**. It emails you and stops nothing. The AI models aren't on that bill: what stops them is the limit on your OpenRouter key (step 4).

## Before you start

- **A Cloudflare account** where you're a Super Administrator, with a payment method. An account used only for this is safest: whoever can manage the account can read everything in it.
- **A domain that's active in that same account.** The app gets an address on it, such as `brain.example.com`. Adding a domain you already use [moves its DNS to Cloudflare](https://developers.cloudflare.com/fundamentals/manage-domains/add-site/), email records included. If you don't want that, buy a second domain just for this.
- **An [OpenRouter](https://openrouter.ai) account** with a payment method. Every AI model the app uses runs through it.
- **A GitHub account**, in an organization if more than one person will look after this.
- **On your computer:** macOS or Linux (on Windows, use WSL), `git`, `openssl`, [Node.js 22](https://nodejs.org/) (22.19 or newer, with npm 10) and [GitHub's `gh`](https://cli.github.com/).

**Secrets.** Never type one into a file, a chat or a command. Every secret here is pasted into a hidden prompt, or goes straight from one command into the next. Keep copies in a password manager.

## 1. Prepare the Cloudflare account

**Not run yet** on a new account.

1. **Workers Paid:** in the dashboard open **Workers & Pages**, then its plans, and choose Workers Paid.
2. **Your `workers.dev` name:** opening **Workers & Pages** once gives a new account its `workers.dev` subdomain. The app is never served there, but without the name the first deploy stops partway, at "Deploy Ingestion".
3. **R2, for files:** open **R2 object storage** and [complete the checkout](https://developers.cloudflare.com/r2/get-started/). It's a subscription of its own, free up to 10 GB.
4. **The account ID:** on **Workers & Pages**, under **Account Details**, copy **Account ID**. You need it in step 7.

**It worked when** Workers & Pages shows your subdomain ending in `.workers.dev`, R2 opens on a list of buckets instead of a checkout, and your domain is **Active** under **Domains**.

**If not:** a domain that stays pending is still waiting for its nameservers to change, at the company you bought it from.

## 2. Make your own copy of the repo

**Private or public?** We recommend private.

| | Public copy | Private copy |
|---|---|---|
| GitHub plan | any | [Pro or Team](https://docs.github.com/en/actions/how-tos/deploy/configure-and-manage-deployments/manage-environments). On a free plan a private repo has no Environments, and the deploy needs one |
| Who can see your app's address, your deploy logs and the alert codes that say when the app is down | everyone | people with access to the repo |
| Someone has to approve each deploy ("required reviewers") | any plan | [Enterprise only](https://docs.github.com/en/actions/reference/workflows-and-actions/deployments-and-environments#required-reviewers) |
| Limiting deploys to `main` and version tags | any plan | Pro, Team and Enterprise |

**For a team of two or three, pick private.** Everyone who can write to the repo is likely someone you'd let deploy anyway, and your app's address and its outage alerts stay between you.

Neither holds your documents, and GitHub stores your secrets encrypted. In a private copy without reviewers, **anyone with write access can start a deploy**, so give write access only to people who may.

Don't use GitHub's **Fork** button. A fork of a public repo can't be private, and GitHub turns off its scheduled workflows, which the alerts need.

Sign in to GitHub first, and choose HTTPS when it asks:

```bash
gh auth login
```

Then:

```bash
git -c advice.detachedHead=false clone --branch v1.0.0 https://github.com/wasimjalali/useful-brain.git
cd useful-brain
git switch -c main
git remote remove origin
gh repo create acme/useful-brain --private --source . --remote origin
git push -u origin main
git push origin v1.0.0
npm ci
```

For a public copy, write `--public`. The copy has one remote, your own, so every `gh` command below works on your repo and never on ours. Run them all in this folder.

**It worked when** the repo is on GitHub, and its **Actions** tab shows a run named **Deploy**. That run only tests the code. It takes about 10 minutes and ends green, with a notice that deploys are off.

**If not**

- *The push is refused and mentions the `workflow` scope:* run `gh auth refresh -h github.com -s workflow`, then push again.
- *`npm ci` warns about `EBADENGINE`:* you have another npm version. It still works.
- *The run fails:* see `run-ci` in step 8's table.

## 3. Create the empty resources

**Not run yet** with these names. Our staging has the same set.

Sign in to Cloudflare. A browser window opens:

```bash
npx wrangler login
npx wrangler whoami
```

`whoami` must show the right account. If it shows more than one, put `CLOUDFLARE_ACCOUNT_ID=<your account ID>` in front of every `npx wrangler` command here, and in front of `npm run admin:link` in step 9.

**First decide where the data is stored. You can't change it later.** `--jurisdiction eu` [keeps the databases](https://developers.cloudflare.com/d1/configuration/data-location/) and the bucket in the European Union. If your people are far from Europe and no rule keeps your data there, take it off the two `d1` lines below: each database then lands near the computer you run this on. Leave it on the `r2` line: the bucket always needs it. What isn't kept in the EU either way: [data-handling.md](data-handling.md#where-it-is).

Now create two databases, a file bucket, four queues and a search index. Keep the names exactly: the app finds everything by name, so you copy no ids.

```bash
CI=true npx wrangler d1 create useful-brain-corpus-production --jurisdiction eu
CI=true npx wrangler d1 create useful-brain-operations-production --jurisdiction eu
CI=true npx wrangler r2 bucket create useful-brain-sources-production --jurisdiction eu
CI=true npx wrangler queues create useful-brain-ingest-production
CI=true npx wrangler queues create useful-brain-ingest-dlq-production
CI=true npx wrangler queues create useful-brain-approval-resume-production
CI=true npx wrangler queues create useful-brain-approval-resume-dlq-production
CI=true npx wrangler vectorize create useful-brain-production-bge-m3 --dimensions=1024 --metric=cosine
CI=true npx wrangler vectorize create-metadata-index useful-brain-production-bge-m3 --propertyName=acl_group --type=string
```

**It worked when** every command ends without an error. The deploy checks all of them again before it changes anything.

**If not**

- *It says the name already exists:* it's there. Go on with the next line.
- *R2 asks you to enable it:* step 1, part 3.
- *You made a typo in a name:* delete the empty thing in the dashboard and create it again.

## 4. Turnstile, and the key for the AI models

**Turnstile** is the check that keeps bots away from sign-in.

1. In the Cloudflare dashboard open **Turnstile**, then **Add widget**.
2. Name: `useful-brain`. Hostname: the app's address without `https://`, such as `brain.example.com`. Mode: **Managed**. If it asks for a region: **Rest of World**.
3. Choose **Create**, and leave the page with the site key and the secret key open for step 7.

**It worked when** you see a site key that starts with `0x`.

**OpenRouter** runs the AI models, at companies that promise to keep nothing ([data-handling.md](data-handling.md#what-goes-to-the-ai-models)).

1. Sign in at [openrouter.ai](https://openrouter.ai) and buy credits under [**Credits**](https://openrouter.ai/settings/credits). $20 is plenty to start with. When they run out the app stops answering, so turn on **Auto Top-Up** there.
2. Under [**API Keys**](https://openrouter.ai/settings/keys), make a key only for this app. **Give it a limit**, such as $20 that resets each month. Nothing can spend more than that, and the alert for low credits (step 12) goes by it. Choose **no end date**. With one, the app stops answering on that day, so put it in your calendar. The alerts warn you 14 days before.
3. **Save the key in your password manager now,** before you open another page. It's shown once, and you paste it in step 7.
4. Put a **guardrail** on the key. The app asks for companies that keep nothing in every request. The guardrail makes OpenRouter refuse anything else, whatever the app asks. It holds for this key alone, so what your company does elsewhere on OpenRouter stays as it is.
   - Open [**Guardrails**](https://openrouter.ai/settings/guardrails), **New guardrail**, and pick the type **Model & provider access**.
   - Set **Zero Data Retention** to **All models**.
   - Turn off all three **Safety Retention** exceptions: **All other models**, **Google** and **OpenAI**. With one on, a company may keep prompts to look for abuse.
   - **Continue**, then **Confirm & Save**.
   - On the tab **API keys** choose **Add**, tick your key, then **Add 1 API key**.
   - **Create guardrail**.
5. Leave these as they are on a new account:
   - In the workspace's [**Observability**](https://openrouter.ai/workspaces/default/observability): **Input & output logging** off, as it would store every question and answer at OpenRouter. Under **Traces**, add no destination, as it would send them on to another tool.
   - In the workspace's **Tools**, tab [**Plugins**](https://openrouter.ai/settings/plugins): **Response Healing** and **Pareto Router** off. **Web Search** and **PDF Inputs** have no switch there: don't change what's behind **Configure**, above all not **Prevent overrides**. The app turns plugins off in every request, and that setting would beat it.

**It worked when** the guardrail's page says **API keys 1**. At 0 it does nothing.

## 5. The Cloudflare token

GitHub deploys with this token. It can change everything the app is made of, so it lives only in GitHub and your password manager.

In the dashboard: **Manage account**, **Settings**, **Access management**, [**Account API tokens**](https://developers.cloudflare.com/fundamentals/api/get-started/account-owned-tokens/), **Create token**, **Start from scratch**. It belongs to the account, so it keeps working when the person who made it leaves.

| Policy | Permissions |
|---|---|
| Scope **Entire Account** | Workers Scripts **Edit**, D1 **Edit**, Workers R2 Storage **Edit**, Queues **Edit**, Vectorize **Edit**, Account Settings **Read** |
| **Add policy**, scope **Specified Domains**, your domain only | Workers Routes **Edit**, Zone **Read** |

For Claude and ChatGPT access (step 14) also add Workers KV Storage **Read** to the first policy.

Pick an expiry, such as a year, and put the date in your calendar: from that day you can't deploy, but the app keeps running.

**It worked when** you have a token that starts with `cfat_`. It's shown once.

## 6. The GitHub Environment

An Environment is where GitHub keeps this install's values. These commands make one named `production` that only `main` and version tags can use:

```bash
gh api -X PUT 'repos/{owner}/{repo}/environments/production' --input - <<'EOF'
{"deployment_branch_policy":{"protected_branches":false,"custom_branch_policies":true}}
EOF
gh api -X POST 'repos/{owner}/{repo}/environments/production/deployment-branch-policies' -f name=main -f type=branch
gh api -X POST 'repos/{owner}/{repo}/environments/production/deployment-branch-policies' -f name='v*' -f type=tag
```

Type `{owner}/{repo}` as it is: `gh` fills it in.

**It worked when** the repo's **Settings**, **Environments**, **production** shows both rules under deployment branches and tags. Where your plan has **Required reviewers**, add them there now and untick **Allow administrators to bypass configured protection rules**.

**If not:** a refusal on a private copy means the plan has no Environments. Go back to step 2.

## 7. Your values

**Not run yet** for `production`.

The secrets. Each command asks for one value and hides it. Paste, then Enter:

```bash
gh secret set CLOUDFLARE_API_TOKEN --env production
gh secret set CLOUDFLARE_ACCOUNT_ID --env production
gh secret set TURNSTILE_SECRET_KEY --env production
gh secret set OPENROUTER_API_KEY --env production
```

The two values that aren't secret:

```bash
gh variable set APP_URL --env production --body 'https://brain.example.com'
gh variable set TURNSTILE_SITE_KEY --env production --body '<the site key>'
```

A token for the alerts in step 12. Nobody needs to see it. It belongs to the repo, not the Environment, so there's no `--env`:

```bash
openssl rand -hex 32 | gh secret set HEALTH_CHECK_TOKEN
```

And the switch that lets the workflow deploy at all:

```bash
gh variable set DEPLOY_ENABLED --body true
```

**It worked when** `gh secret list --env production` shows four names, `gh variable list --env production` shows two, and `gh variable list` shows `DEPLOY_ENABLED`.

Everything the Environment can hold:

| Name | Kind | Needed | What it is |
|---|---|---|---|
| `CLOUDFLARE_API_TOKEN` | secret | yes | the token from step 5 |
| `CLOUDFLARE_ACCOUNT_ID` | secret | yes | the account's ID |
| `APP_URL` | variable | yes | the app's address: https, on a domain that's active in the account, with no path or port. The app's domain, Turnstile's host check and the address for connected apps come from it |
| `TURNSTILE_SITE_KEY` | variable | yes | the widget's site key. The deploy refuses Cloudflare's test keys |
| `TURNSTILE_SECRET_KEY` | secret | yes | the widget's secret key |
| `OPENROUTER_API_KEY` | secret | yes | the OpenRouter key from step 4. Without it the deploy stops before it changes anything |
| `CONNECTOR_TOKEN_PRIVATE_KEY` and `CONNECTOR_TOKEN_PUBLIC_KEY` | secret and variable | GitHub sync | two halves of one key pair, both or neither |
| `GOOGLE_DRIVE_SERVICE_ACCOUNT_KEY` | secret | Google Drive sync | a Google service account's key |
| `OAUTH_KV_ID` | variable | Claude and ChatGPT access | the id of the store for their sign-ins |
| `VECTORIZE_API_TOKEN` | secret | no | lets a draft's check list the whole search index ([operations.md](runbooks/operations.md#vectorize-inventory-secrets-ingestion-worker)) |

## 8. The first deploy

**Not run yet** for `production`. Staging runs the same steps.

```bash
gh workflow run deploy.yml --ref v1.0.0 -f target=production
```

Follow it in the **Actions** tab, or with `gh run watch`. It tests the code again, checks your values and resources, copies the 284 MB speech model for dictation into your bucket (first time only), sets up the databases, deploys the three Workers and waits until your address answers with this version. Staging takes about 12 minutes. The first one takes longer.

**It worked when** the run is green, its last step says `production is healthy at https://brain.example.com`, and that address shows **Sign in to Useful Brain**.

**If not,** open the failed step, fix the cause and run the same command again, with the same version. That's safe at any step. Up to "Worker secrets from the Environment", nothing in the app has changed yet.

| Where it stopped | What to do |
|---|---|
| `gate`: deploys are off | Set `DEPLOY_ENABLED` (step 7) |
| `run-ci`, at the dependency audit | A package in this version has a newly found security problem. Take a newer version ([updating.md](updating.md)). If there's none, [open an issue](https://github.com/wasimjalali/useful-brain/issues) |
| `run-ci`, at another test | Choose **Re-run failed jobs** once. If it fails again, open an issue |
| "The company's own values" | The message names every value that's missing or wrong (step 7) |
| Preflight | It names what's missing (step 3). If it names everything, the token or the account ID is wrong (steps 5 and 7) |
| "Dictation's speech model in R2" | A download failed: run it again. "R2 answered 403" means the token lacks Workers R2 Storage Edit |
| "Deploy Ingestion", and the log mentions `workers.dev` | Step 1, part 2 |
| "Deploy web", at the domain | The domain isn't active in this account, the token lacks the two domain permissions, or [a CNAME record already has the name](https://developers.cloudflare.com/workers/configuration/routing/custom-domains/). If nothing uses that record any more, delete it in **DNS**; otherwise pick another address |
| Health check | The address may need longer for its first certificate. Open `https://brain.example.com/api/health`. Once it answers, run the deploy again |

### Deploy again

For a new value (step 14), a changed token or key, or a restore. **Name the version you run**, the one at the bottom of Settings (click your name at the bottom of the sidebar). An older one would put the app back to it:

```bash
VERSION='<the version Settings shows, such as v1.2.0>'
gh workflow run deploy.yml --ref "$VERSION" -f target=production
```

If you deploy from `main` because it has changes of your own, that's `VERSION=main`.

## 9. The first admin

**Not run yet** against a real database.

```bash
npm run admin:link -- first ana@example.com --url https://brain.example.com
```

It prints a link that works once, for 24 hours. Open it yourself, or give it only to that person: whoever has it becomes an admin. Sent it to the wrong person? Run the command again, and the old link stops working. Pick a name and a password of at least 12 characters.

**It worked when** you're signed in, and the sidebar has an **Admin** part.

**If not:** what it refuses and why, and how to get a locked-out admin back in, is in [operations.md](runbooks/operations.md#the-first-admin).

## 10. Name the company, invite people

1. Click your name at the bottom of the sidebar, then **Settings**, **Names:** fill in **Company** and choose **Save names**.
2. **People**, your own row, **More**, **Edit access:** pick your department. Being an admin doesn't let you read a single extra document.
3. **People**, **Invite people:** one link for each person, with their role and department. The app sends no email, so you pass the link on yourself. It works once, for 7 days. Sent it to the wrong person? **Revoke** it in the list of open invites.
4. Make a second person an admin once they've joined: **More**, **Make admin**. Then you can help each other back in.

**It worked when** the sign-in page says **Sign in to** your company.

The departments are a fixed list: engineering, executive, finance, HR, legal, operations, sales and support. The roles are fixed too. You can't add your own yet.

## 11. First documents and the first question

**Not run yet** on an install without our sample documents. Tests cover it.

1. **Sources**, **Upload.** Choose who can read first, since it's fixed once a file starts. Take **Everyone** for this first try. Then drop in a few files you know well: PDF, Word, Excel, CSV, Markdown, text or pictures, up to 25 MB each.
2. Wait for the checks. The files become a **draft** that nobody can search yet. The page says "Checking the draft", usually for less than 5 minutes. It takes up to about 2 hours only when the AI models or the search index don't answer: the checks then run again by themselves.
3. **The go-live check.** It looks at who may read every piece of every document. Then it searches for up to 10 of the documents by title, as someone who may read them and as someone who may not. When it passes, the page says "A draft is ready to promote", with **ACL leaks 0**. An amber line that a title search missed a document is only a hint, common for scans.
4. Click the title of a scan or a PDF and read what the app made of it. An answer can only be as good as that text.
5. Choose **Promote draft.** Now it's live.
6. Open a new chat and ask something those files answer.

**It worked when** the answer has small numbers after its sentences, and clicking one opens your document at those words. Then ask something that's in none of the files. The app should say it doesn't have enough evidence.

**If not**

- *"The draft can't go live":* the reason is on the card, and the checks have already run again by themselves if a service didn't answer. Choose **Re-run checks** if it's offered. A day has 100 check runs.
- *A file failed:* its row says why. What can be read, and the limits for scans, is in [features/admin-sources.md](features/admin-sources.md).
- *The chat says you can't read any of the documents:* you gave the files to a department you aren't in (step 10, part 2).

Before you load everything, ask 20 real questions you know the answers to. No automatic check measures how good the answers are on your documents.

## 12. Alerts

**Not run yet** for `production`. Staging uses it.

A workflow looks at the app every 30 minutes, and GitHub emails you when it's down, stuck or nearly full, when your OpenRouter key runs low or nears its end date, or when a draft has been waiting for you. In a private copy it uses about $9 a month of GitHub's included usage.

You set its token in step 7, and the first deploy gave it to the app. Paste the app's address into the prompt, then turn it on:

```bash
gh secret set HEALTH_URL_PRODUCTION
gh variable set HEALTH_CHECKS --body production
gh workflow disable health.yml
gh workflow enable health.yml
gh workflow run health.yml
```

GitHub sends the emails to whoever turned the workflow on last, which is now you.

**It worked when** the run named **Health** is green and its log says `production: healthy`. That proves the check, not the email. How to prove the email, and what each code means: [operations.md](runbooks/operations.md#health-alerts).

**When the OpenRouter alert comes.** It comes once less than a tenth of the key's limit is left, or less than $5 on a limit of $50 or more. That needs a limit on the key (step 4). OpenRouter tells an ordinary key nothing about the account's credits, so credits that run out before the limit does raise no early alert. Auto Top-Up covers that. Once they're gone, the alert says that the model calls fail.

**In a public copy the alerts stop after 60 days without activity in the repo, and nothing tells you.** GitHub [turns the schedule off](https://docs.github.com/en/actions/reference/workflows-and-actions/events-that-trigger-workflows#schedule). Put a reminder in your calendar for every 50 days, and run these two again:

```bash
gh workflow disable health.yml
gh workflow enable health.yml
```

## 13. Limits, and how long things are kept

- **Questions:** 200 a person and 2,000 for the company each day, counted in UTC, so a script or a mistake can't run up a bill. It's fixed in the code. **Overview** shows today's count.
- **Chats:** kept until their owner deletes them. **Settings**, **Keep chats** changes that to 12, 6 or 3 months after a chat's last message, for everyone. Requests for a document then go after the same time, counted from when they were asked or answered; without it they stay. Pick it before people start.
- **People who leave:** **People**, **More**, **Remove** closes the account at once. Then **More**, **Erase data** deletes their chats, name and email for good.
- **People who never joined:** their address goes by itself, 30 days after their invite expired or was revoked.
- **Documents:** deleting one takes it out of search and answers. It doesn't wipe every stored copy. Read [data-handling.md](data-handling.md#deleting) first.

## 14. Optional: GitHub, Google Drive, Claude and ChatGPT

The first three are off until you add their values. Each needs you to [deploy again](#deploy-again) afterwards. **Not run yet** for `production`.

- **GitHub sync** (documents from a GitHub repo): make a key pair and set both halves as in [operations.md](runbooks/operations.md#connector-token-key-pair-ingestion-and-brain), with `production` for `<env>`. After the deploy: **Settings**, **Documents**, **GitHub**.
- **Google Drive sync:** make a Google service account as in [operations.md](runbooks/operations.md#google-drive-service-account-ingestion), with `production` for `<env>`. After the deploy: **Settings**, **Documents**, **Google Drive**.
- **Claude and ChatGPT** (people search and read their documents from those apps): first read what those companies [do with the text](data-handling.md#who-else-gets-text). Then add Workers KV Storage **Read** to the token from step 5, make the store and set the id it prints:

  ```bash
  CI=true npx wrangler kv namespace create useful-brain-connected-apps-production
  gh variable set OAUTH_KV_ID --env production --body '<the id>'
  ```

  After the deploy, turn on **Settings**, **Features**, **Use Claude and ChatGPT**.
- **Files in chats** needs no value and no deploy: turn on **Settings**, **Features**, **Add files to a chat**.

**To turn one off for good,** remove its values from the Environment and [deploy again](#deploy-again). Disconnect GitHub in Settings before you remove its key pair. A deploy only adds secrets, so delete the ones the Worker still holds:

```bash
npx wrangler secret delete CONNECTOR_TOKEN_PRIVATE_KEY --env production -c workers/ingestion/wrangler.jsonc
npx wrangler secret delete GOOGLE_DRIVE_SERVICE_ACCOUNT_KEY --env production -c workers/ingestion/wrangler.jsonc
```
