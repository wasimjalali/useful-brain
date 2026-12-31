# Releases

What changed in each version, newest first, for the people who run and use it. Dates are on [GitHub's releases](https://github.com/wasimjalali/useful-brain/releases). How to take one: [updating.md](updating.md). What the numbers mean: [decision 0031](decisions/0031-versions-of-a-self-hosted-app.md).

Each version says what's new, what you must do by hand, and what stops you from going back to the one before.

## 1.0.0

The first version a company can install in its own Cloudflare account. Before it, there was only our own staging and the public demo.

**For everyone**

- Ask questions about your company's documents. Every factual sentence shows where it comes from, and the app says so when it doesn't know.
- Browse and search the documents you may read, and ask about just one.
- Speak a question instead of typing it. The recording never leaves your computer.
- Change your own password.
- Connect Claude or ChatGPT to search the documents you can read, if an admin turned it on.
- Add a file of your own to a chat, if an admin turned it on.

**For admins**

- Upload documents, or sync them from GitHub and Google Drive. Nothing goes live before it passes the checks on who may read it.
- One unreadable file no longer stops a whole Google Drive folder.
- Invite people, make reset links for forgotten passwords, and make the first admin from your own computer.
- Remove people, and erase what the app holds about them.
- Choose how long chats are kept.
- See what needs fixing: questions without an answer, bad answers, overdue documents and documents that disagree.
- At most 200 questions a person and 2,000 for the company each day, so costs can't run away.

**For whoever runs it**

- Install without editing a file, and deploy a version by hand ([install.md](install.md)).
- An email when the app is down, stuck or nearly full.
- The version shows at the bottom of Settings.

**To do by hand:** nothing, it's the first version. Follow the install guide.

**Going back:** there's no earlier version to go back to.

**Known limits**

- Departments and roles are a fixed list.
- The app sends no email: you pass invites and reset links on yourself.
- Deleting a document doesn't wipe its text from older versions, or its file from the bucket ([data-handling.md](data-handling.md#deleting)).
- Answers were measured on our made-up company only. Try your own questions before you rely on it.
- No two-factor sign-in, and no single sign-on.
