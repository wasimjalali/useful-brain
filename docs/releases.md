# Releases

What changed in each version, newest first, for the people who run and use it. Dates are on [GitHub's releases](https://github.com/wasimjalali/useful-brain/releases). How to take one: [updating.md](updating.md). What the numbers mean: [decision 0031](decisions/0031-versions-of-a-self-hosted-app.md).

Each version says what's new, what you must do by hand, and what stops you from going back to the one before.

## 1.0.0

The first version. It answers questions from a company's own documents, and a company installs it in its own Cloudflare account. This is what it does.

**Answers**

- Every factual sentence shows where it comes from, and the app says so when it doesn't know.
- Answers use only documents the person asking may read. You can also ask about just one document.
- Speak a question instead of typing it. The recording never leaves your computer.
- Add a file of your own to a chat, if an admin turned it on.
- Connect Claude or ChatGPT to search the documents you can read, if an admin turned it on.

**Documents**

- Browse and search the documents you may read.
- Admins upload documents, or sync them from GitHub and Google Drive, and choose who may read each one.
- Changes wait in a draft. Nothing goes live before it passes the checks on who may read it, and an admin can go back to any of the last 10 versions.

**People and sign-in**

- Admins invite people, give them a role and a department, and remove them.
- Everyone can change their own password. Admins make reset links for forgotten ones, and the first admin is made from your own computer.

**Keeping it right**

- Admins see what needs fixing: questions without an answer, bad answers, overdue documents and documents that disagree.
- Activity shows who changed what.

**Privacy and security**

- The AI models run through your own OpenRouter account, only at providers that keep nothing.
- Erase what the app holds about someone who was removed.
- Choose how long chats and document requests are kept: until deleted, or 12, 6 or 3 months.
- Other sites can't show the app inside their own pages, and browsers are told never to guess a file's type.
- What the app stores, where, and who can read it: [data-handling.md](data-handling.md).

**Running it**

- Install without editing a file, and deploy a version by hand ([install.md](install.md)).
- An email when the app is down, stuck or nearly full.
- At most 200 questions a person and 2,000 for the company each day, so costs can't run away.
- The version shows at the bottom of Settings.

**To do by hand:** nothing on a new install. Follow the install guide.

If you already ran the app from `main` before this version, the search model changed, and the search index has a new name. Promote or discard the open draft in Sources, make the OpenRouter key ([install.md](install.md#4-turnstile-and-the-key-for-the-ai-models), step 4) and store it as `OPENROUTER_API_KEY` ([step 7](install.md#7-your-values)), create the index `useful-brain-production` with the two `vectorize` commands of [step 3](install.md#3-create-the-empty-resources), deploy, then **Re-index** and **Promote draft** in Sources ([updating.md](updating.md#update), steps 3 to 5).

**Going back:** there's no earlier version to go back to.

**Known limits**

- Departments and roles are a fixed list.
- The app sends no email: you pass invites and reset links on yourself.
- A deleted document's text and file stay with the 10 versions before, to roll back to, and go once 10 more were published. There's no button to wipe them sooner ([data-handling.md](data-handling.md#deleting)).
- Answers were measured on our made-up company only. Try your own questions before you rely on it.
- No two-factor sign-in, and no single sign-on.
