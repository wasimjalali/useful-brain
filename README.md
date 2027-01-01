# Useful Brain

**Ask your company's documents a question, and get an answer that shows its source.** It reads only what the person asking may read, cites the exact words behind every factual sentence and says so when the documents don't have the answer.

You run it yourself, in your own Cloudflare account. It's open source under MIT, one install serves one company, and there's no hosted version to sign up for.

**[Try the demo](https://brain.usefulbuild.com)** · **[Install it](docs/install.md)** · [What happens to your data](docs/data-handling.md) · [Docs](docs/README.md)

![A cited answer beside the Evidence panel, which highlights the exact sentences it used.](docs/images/readme/chat-evidence.jpg)

## What it does

**For everyone**

- **Answers with sources.** Hover a citation to read its passage, or click it to open the document there.
- **Honest refusals.** Without evidence it says so, lists the closest documents you can read and lets you ask for the missing one.
- **Library and search.** Browse and search the documents you can read, or ask about just one.
- **Dictation.** Speak a question. The speech model runs in your browser, so the recording never leaves your computer.
- **Claude and ChatGPT.** Search the documents you can read from either one, if an admin turned it on.

**For admins**

- **Sources.** Upload PDF, Word, Excel, CSV, Markdown and pictures, or sync from GitHub and Google Drive. New documents wait as a draft until they pass the checks on who may read them.
- **People.** Invite people and set what they can read, by department and role. Being an admin adds no read rights.
- **To fix.** Questions without an answer, answers voted down, overdue documents and documents that disagree, each with its next step.
- **Overview and Activity.** Health, answer quality, every question and every admin change.

| Who can read what | Documents and their readers |
|---|---|
| ![People: each person's role, department and how many documents they can read.](docs/images/readme/people.jpg) | ![Sources: the live documents, with each one's department and readers.](docs/images/readme/sources.jpg) |
| **Tables, in dark mode** | **Health and answer quality** |
| ![A pay schedule table answered from a policy, with the matching cells highlighted.](docs/images/readme/chat-table-dark.jpg) | ![Overview: system health, questions, cited answers and what needs fixing.](docs/images/readme/overview.jpg) |

The pictures show the real app with the documents of Brightwell, a company we made up.

## How well it works

- **116 of 120** test questions right on Brightwell's 91 documents, in our [newest run](evals/system-evals/2026-12-31-whole-multi-part.md) (31 December 2026). It missed 4: it answered one question it had to refuse with a related fact, refused 2 it could have answered and left out part of a job title. Nobody was shown a document they may not read. One run is one sample: the run before scored 118.
- **Not proven yet:** real company documents. Ask your own questions before you rely on it.

Every test, the misses included, is written up in [evals/](evals/README.md).

## The demo

[brain.usefulbuild.com](https://brain.usefulbuild.com) is the real app with Brightwell's documents and no AI model behind it. You're signed in as an admin of your own. Six starter questions answer with real, cited sentences. Any other question gets the "not enough evidence" answer. Nothing you do changes it for others.

## Install it

[docs/install.md](docs/install.md) takes you from an empty Cloudflare account to a first answered question. You need Cloudflare's Workers Paid plan ($5 a month, plus about $0.002 for each question), a domain on Cloudflare and a GitHub account. You edit no files, and GitHub Actions does every deploy.

**Where it stands, 31 December 2026:** the app runs on our own staging with real models and made-up data. Nobody has installed it by following the guide yet. The guide marks every step that hasn't been run.

| | |
|---|---|
| [Install](docs/install.md) | Step by step, with what you should see |
| [Update](docs/updating.md) | Take a new version, or go back |
| [Releases](docs/releases.md) | What changed in each version |
| [Your data](docs/data-handling.md) | What's stored where, and who can read it |
| [Restore](docs/runbooks/restore.md) | Get lost data back |

## Run it on your own computer

For working on the code. You need Node.js 22.19 or newer, npm 10 and a Cloudflare account: the databases and files are local, but the AI models and the search index run in your account, and are billed there.

```bash
npm install
npx wrangler login
npm run preview:cf
```

The app opens on `http://127.0.0.1:8787`, signed in as an admin. Before the first run, create the development index ([operations.md](docs/runbooks/operations.md#moving-an-environment-to-a-new-embedding-model-or-index)), and load Brightwell's documents with [operations.md](docs/runbooks/operations.md#seeding-the-brightwell-corpus). To add its people: `DEMO_PASSWORD=<at least 12 characters> npm run seed:demo`.

## How it's built

Next.js, React and TypeScript on Cloudflare Workers, with D1, Vectorize, R2, Queues, Workflows and Durable Objects. The models run through [OpenRouter](https://openrouter.ai), only at providers that keep nothing. Keyword and vector search run together, filtered by what the person may read before anything reaches a model. Code, not the model, checks that every cited sentence is really in the source. The picture and the details are in [docs/architecture.md](docs/architecture.md).

To change something, start with [AGENTS.md](AGENTS.md). Planned work is in the [Roadmap issue](https://github.com/wasimjalali/useful-brain/issues/87), and open fixes are `backlog` issues.

## License

[MIT](LICENSE)
