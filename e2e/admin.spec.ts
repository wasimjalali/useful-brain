// The admin flows on the public demo's model-free stack (scripts/e2e-stack.sh): Overview, Sources, People and View as,
// Evals and an Activity trace, plus the demo's refusal of every shared write. Each check is on what an admin sees
// (roles, names and text), never on layout, and the counts come from the corpus in content/brightwell/, not from the app.
// The screens run on the shared demo visitor and change nothing it sees (View as stores no chat, and every refused
// write leaves the data as it was), so the visual suite's shots after this file are unaffected. The Activity flow asks
// questions, so it signs in a visitor of its own: each demo visitor sees only their own questions.
import { readFileSync } from "node:fs";

import { expect, test, type Locator, type Page } from "@playwright/test";

import { VISITOR } from "./support";

/** Documents in the demo corpus: every document in content/brightwell/manifest.json, whatever its format. */
const DOCUMENTS = (JSON.parse(readFileSync("content/brightwell/manifest.json", "utf8")) as { documents: unknown[] }).documents
  .length;
/** Questions in the frozen Northwind battery the Evals screen keeps as a historical benchmark. */
const EVAL_QUESTIONS = (JSON.parse(readFileSync("content/northwind/questions.json", "utf8")) as { questions: unknown[] })
  .questions.length;

const READ_ONLY = "Changes are turned off in this demo.";
const NO_EVIDENCE = "I couldn't find this in the documents you can read, so I won't guess.";
// A starter question (src/lib/demo/demo-script.ts) whose only source, the Log Retention Policy, Engineering alone can
// read (content/brightwell/engineering/log-retention-policy.md).
const ENGINEERING_ONLY = "How long are system logs kept?";
const LOG_QUOTE =
  "The retention job removes application logs older than 30 days, debug logs older than 7 days, access logs older than 1 year and security logs older than 6 years.";

const heading = (page: Page, name: string) =>
  expect(page.getByRole("heading", { name, exact: true, level: 1 })).toBeVisible();

/** A table's data rows: the rows with cells, not the header. */
const dataRows = (table: Locator) => table.getByRole("row").filter({ has: table.page().getByRole("cell") });

/** Asks a question from the composer and waits until the turn has settled into an answer or a refusal. */
async function ask(page: Page, question: string, settled: Locator): Promise<void> {
  await page.getByRole("textbox", { name: "Question" }).fill(question);
  await page.getByRole("button", { name: "Send" }).click();
  await expect(settled).toBeVisible({ timeout: 30_000 });
  await expect(page.getByRole("button", { name: "Send" })).toBeVisible();
}

test.describe("on the shared demo visitor", () => {
  test.use({ storageState: VISITOR });

  test("Overview shows the last 7 days, a model-free system and no eval run yet, and Open evals goes to Evals", async ({
    page,
  }) => {
    await page.goto("/admin/overview");
    await heading(page, "Overview");
    await expect(page.getByText(/^Last 7 days · /)).toBeVisible();

    const kpis = page.getByRole("group", { name: "Key numbers" });
    for (const label of [
      "Questions",
      "Answered with citations",
      "No evidence",
      "Median answer",
      "p95 answer",
      "Errors",
      "Thumbs down",
      "Keyword-only search",
    ]) {
      await expect(kpis.getByText(label, { exact: true })).toBeVisible();
    }

    // The demo runs only the corpus database and its index: no model or vector index to report, and no row that is
    // always healthy.
    await expect(page.getByRole("listitem").filter({ hasText: "Corpus database" })).toContainText("Healthy");
    await expect(
      page.getByRole("listitem").filter({ has: page.getByText("Index", { exact: true }) }),
    ).toContainText(/Updated (just now|.+ ago)/);
    for (const absent of ["Workers AI", "AI Gateway", "Vector index", "Brain worker"]) {
      await expect(page.getByText(absent, { exact: true })).toHaveCount(0);
    }

    // The demo can't run evals, so the card has no run to show.
    await expect(page.getByText("No eval runs yet. Run the check from Evals.")).toBeVisible();

    await page.getByRole("button", { name: "Open evals" }).click();
    await expect(page).toHaveURL(/\/admin\/evals$/);
    await heading(page, "Evals");
    await expect(page.getByText("No eval runs yet", { exact: true })).toBeVisible();
  });

  test("Sources shows the active generation, no open draft and a filterable document list", async ({ page }) => {
    await page.goto("/admin/sources");
    await heading(page, "Sources");
    await expect(page.getByText(`${DOCUMENTS} documents · readers only see the active generation`)).toBeVisible();

    // Exact: "Past generations" is a region of its own.
    const generations = page.getByRole("region", { name: "Generations", exact: true });
    await expect(generations.getByText("Active generation", { exact: true })).toBeVisible();
    await expect(generations).toContainText(new RegExp(`Documents\\s*${DOCUMENTS}(?!\\d)`));
    // The demo is keyword search only: it binds no vector index.
    await expect(generations).toContainText(/Retrieval\s*Keyword/);
    await expect(page.getByRole("button", { name: "Promote draft" })).toHaveCount(0);

    const filters = page.getByRole("radiogroup", { name: "Filter by status" });
    const all = filters.getByRole("radio", { name: new RegExp(`^All\\s*${DOCUMENTS}$`) });
    await expect(all).toBeChecked();
    await expect(filters.getByRole("radio", { name: new RegExp(`^Active\\s*${DOCUMENTS}$`) })).toBeVisible();
    await expect(filters.getByRole("radio", { name: /^Failed\s*0$/ })).toBeVisible();

    const documents = page.getByRole("table", { name: "Documents" });
    await expect(dataRows(documents)).toHaveCount(DOCUMENTS);
    await expect(documents.getByRole("cell", { name: "Active", exact: true })).toHaveCount(DOCUMENTS);

    // The draft view: nothing is waiting for promotion.
    const draft = filters.getByRole("radio", { name: /^Draft\s*0$/ });
    await draft.click();
    await expect(draft).toBeChecked();
    await expect(dataRows(documents)).toHaveCount(0);

    await all.click();
    await page.getByRole("searchbox", { name: "Search documents and file names" }).fill("parental-leave-policy.md");
    await expect(dataRows(documents)).toHaveCount(1);
    await expect(dataRows(documents)).toContainText("Parental Leave Policy");
  });

  test("People lists everyone with what they can read, and View as answers with that person's grants", async ({
    page,
  }) => {
    await page.goto("/admin/people");
    await heading(page, "People");
    await expect(page.getByRole("tab", { name: /^People\s*\d+$/ })).toHaveAttribute("aria-selected", "true");

    const people = page.getByRole("table", { name: "People" });
    const member = (department: string) =>
      dataRows(people)
        .filter({ has: page.getByRole("cell", { name: department, exact: true }) })
        // The role is a select on each row the admin may change.
        .filter({ has: page.getByRole("combobox", { name: /^Role for / }).filter({ hasText: /^Member$/ }) })
        .first();

    // Picks a member of a department from the list and reads their name and readable count off their row.
    async function pick(department: string): Promise<{ name: string; readable: number }> {
      const row = member(department);
      const label = await row.getByRole("button", { name: /^View as / }).getAttribute("aria-label");
      const name = (label ?? "").replace(/^View as /, "");
      const bar = row.getByRole("progressbar", { name: "Documents readable" });
      const [, readable] = /^(\d+) of (\d+)$/.exec((await bar.getAttribute("aria-valuetext")) ?? "") ?? [];
      await expect(bar).toHaveAttribute("aria-valuetext", `${readable} of ${DOCUMENTS}`);
      expect(name).not.toBe("");
      return { name, readable: Number(readable) };
    }

    async function viewAs(person: { name: string }): Promise<void> {
      await page.goto("/admin/people");
      await page.getByRole("searchbox", { name: "Search name or email" }).fill(person.name);
      await page.getByRole("button", { name: `View as ${person.name}`, exact: true }).click();
      await expect(page).toHaveURL(/\/chat\?viewAs=/);
    }

    const engineer = await pick("Engineering");
    const support = await pick("Support");

    // An engineer can read the log policy: a cited answer, under the banner that names them and their grants.
    await viewAs(engineer);
    await ask(page, ENGINEERING_ONLY, page.getByRole("button", { name: "Citation 1" }).first());
    await expect(page.getByText(LOG_QUOTE)).toBeVisible();
    await expect(
      page.getByText(`Viewing as ${engineer.name} · Engineering · ${engineer.readable} documents`, { exact: true }),
    ).toBeVisible();
    await expect(page.getByRole("textbox", { name: "Question" })).toHaveAttribute("placeholder", `Ask as ${engineer.name}`);

    // Someone in Support can't, so the same question gets the honest refusal.
    await viewAs(support);
    await ask(page, ENGINEERING_ONLY, page.getByText(NO_EVIDENCE));
    await expect(page.getByText(LOG_QUOTE)).toHaveCount(0);
    await expect(
      page.getByText(`Viewing as ${support.name} · Support · ${support.readable} documents`, { exact: true }),
    ).toBeVisible();

    // Exit drops back to the admin's own chat.
    await page.getByRole("button", { name: "Exit" }).click();
    await expect(page.getByText(`Viewing as ${support.name}`)).toHaveCount(0);
    await expect(page.getByRole("textbox", { name: "Question" })).toHaveAttribute("placeholder", "Ask a question");
  });

  test("a role control opens by click, Enter or a letter on the list, changes nothing, and Escape hands focus back", async ({
    page,
  }) => {
    await page.goto("/admin/people");
    await heading(page, "People");
    const members = page
      .getByRole("table", { name: "People" })
      .getByRole("combobox", { name: /^Role for / })
      .filter({ hasText: /^Member$/ });
    // Each control is pinned by its name before it opens: an open list hides the rest of the page from the
    // accessibility tree, and a member's row would leave the filter if their role changed.
    const roleFor = async (index: number) =>
      page.getByRole("combobox", { name: (await members.nth(index).getAttribute("aria-label")) ?? "", exact: true });
    const [first, second, third] = [await roleFor(0), await roleFor(1), await roleFor(2)];
    const list = page.getByRole("listbox");

    // The list offers both roles with the current one selected, and focus lands on `focused`.
    async function expectOpen(focused: "Admin" | "Member") {
      await expect(list.getByRole("option")).toHaveText(["Admin", "Member"]);
      await expect(list.getByRole("option", { name: "Member", selected: true })).toBeVisible();
      await expect(list.getByRole("option", { name: focused, exact: true })).toBeFocused();
    }
    async function escapeTo(control: Locator) {
      await page.keyboard.press("Escape");
      await expect(list).toHaveCount(0);
      await expect(control).toBeFocused();
      await expect(control).toHaveText("Member");
    }

    await first.click();
    await expectOpen("Member");
    await escapeTo(first);
    // Once opened, a letter on the closed control still opens the list rather than picking the role unseen.
    await page.keyboard.press("a");
    await expectOpen("Admin");
    await escapeTo(first);

    await second.focus();
    await page.keyboard.press("Enter");
    await expectOpen("Member");
    await escapeTo(second);

    await third.focus();
    await page.keyboard.press("a");
    await expectOpen("Admin");
    await escapeTo(third);
  });

  test("Evals keeps the frozen Northwind campaign as a labelled benchmark, with each failure's detail", async ({ page }) => {
    await page.goto("/admin/evals");
    await heading(page, "Evals");
    await expect(page.getByRole("heading", { name: /^Historical benchmark \(Northwind, frozen \d+ \w+ \d{4}\)$/ })).toBeVisible();
    await expect(page.getByRole("img", { name: /^Pass rate across \d+ runs$/ })).toBeVisible();

    const latest = page.getByRole("region", { name: "Last benchmark run by category" });
    for (const category of ["Factual", "Trap", "Permission", "Unanswerable", "Multi-hop"]) {
      await expect(latest.getByText(category, { exact: true })).toBeVisible();
    }

    const remaining = page.getByRole("region", { name: "Remaining failures" });
    const title = await remaining.getByRole("heading").textContent();
    const [, count, total] = /^Remaining failures (\d+) of (\d+)$/.exec(title ?? "") ?? [];
    expect(Number(total)).toBe(EVAL_QUESTIONS);
    const failures = remaining.getByRole("listitem");
    await expect(failures).toHaveCount(Number(count));

    // A closed failure opens to say who asked, what it expected and what the check looks for.
    const closed = remaining.getByRole("button", { expanded: false }).first();
    const [id] = /q\d+/.exec((await closed.textContent()) ?? "") ?? [];
    const failure = failures.filter({ hasText: id });
    await failure.getByRole("button").click();
    await expect(failure.getByRole("button")).toHaveAttribute("aria-expanded", "true");
    for (const term of ["Asked as", "Expected", "Looks for"]) {
      await expect(failure.getByText(term, { exact: true })).toBeVisible();
    }

    await expect(page.getByText(/npm run/)).toHaveCount(0);
  });

  test("the demo refuses uploads, re-indexing and invites with its read-only message and changes nothing", async ({
    page,
  }) => {
    await page.goto("/admin/sources");
    await heading(page, "Sources");
    const draft = page.getByRole("radiogroup", { name: "Filter by status" }).getByRole("radio", { name: /^Draft\s*0$/ });

    // Re-index asks first; once confirmed, the demo refuses it.
    await page.getByRole("button", { name: "Re-index" }).click();
    const reindex = page.getByRole("alertdialog", { name: "Re-index all documents" });
    await reindex.getByRole("button", { name: "Re-index" }).click();
    await expect(reindex).toHaveCount(0);
    // Filtered by text: Next's route announcer is an alert too.
    await expect(page.getByRole("alert").filter({ hasText: READ_ONLY })).toBeVisible();

    await page.getByRole("button", { name: "Upload documents" }).click();
    const upload = page.getByRole("dialog", { name: "Upload documents" });
    await upload.getByLabel("Choose files").setInputFiles({
      name: "visitor-notes.md",
      mimeType: "text/markdown",
      buffer: Buffer.from("# Visitor notes\n\nA synthetic file the demo must refuse.\n"),
    });
    const file = upload.getByRole("list", { name: "Files" }).getByRole("listitem").filter({ hasText: "visitor-notes.md" });
    await expect(file).toContainText(READ_ONLY);
    await expect(upload.getByRole("button", { name: "Remove visitor-notes.md" })).toBeVisible();
    await upload.getByRole("button", { name: "Close" }).click();
    await expect(upload).toHaveCount(0);
    // No draft was opened, and the corpus is as it was.
    await expect(draft).toBeVisible();
    await expect(page.getByText(`${DOCUMENTS} documents · readers only see the active generation`)).toBeVisible();

    await page.goto("/admin/people");
    await heading(page, "People");
    await page.getByRole("button", { name: "Invite people" }).click();
    const invite = page.getByRole("dialog", { name: "Invite people" });
    await invite.getByLabel("Email").fill("new.hire@brightwell.example");
    await invite.getByRole("button", { name: "Create invite" }).click();
    await expect(invite.getByRole("alert")).toHaveText(READ_ONLY);
    await expect(invite.getByLabel("Invite link")).toHaveCount(0);

    // Run evals says what a run spends before it starts; the demo refuses it and no run appears.
    await page.goto("/admin/evals");
    await heading(page, "Evals");
    await page.getByRole("button", { name: "Run evals" }).click();
    const confirm = page.getByRole("alertdialog", { name: "Run evals" });
    await expect(confirm).toContainText("questions on the live model");
    await confirm.getByRole("button", { name: "Run evals" }).click();
    await expect(page.getByRole("alert").filter({ hasText: READ_ONLY })).toBeVisible();
    await expect(page.getByText("No eval runs yet", { exact: true })).toBeVisible();
  });
});

test.describe("on a visitor of its own", () => {
  // No stored session: the first visit signs in a new demo visitor, whose Activity starts empty.
  test.use({ storageState: { cookies: [], origins: [] } });

  test("Activity traces each question, offers no approval, and Overview counts them", async ({ page }) => {
    const answered = "How much parental leave do I get, and when am I eligible?";
    const action = "Open a ticket to reset the VPN for the Relay team";

    await page.goto("/chat");
    await expect(page.getByRole("heading", { name: "Ask about Brightwell", exact: true })).toBeVisible();
    await ask(page, answered, page.getByRole("button", { name: "Copy" }));
    await expect(page.getByRole("button", { name: "Citation 1" }).first()).toBeVisible();
    // The demo binds no action tools, so an action request is refused like any other unsupported question and never
    // reaches an approval.
    await ask(page, action, page.getByText(NO_EVIDENCE));
    await expect(page.getByRole("button", { name: /^Approve/ })).toHaveCount(0);

    await page.goto("/admin/activity");
    await heading(page, "Activity");
    const outcomes = page.getByRole("radiogroup", { name: "Filter by outcome" });
    for (const [label, count] of [
      ["All", 2],
      ["Answered", 1],
      ["No evidence", 1],
      ["Invalid citation", 0],
      ["Skipped search", 0],
      ["Approved", 0],
      ["Denied", 0],
      ["Expired", 0],
      ["Error", 0],
    ] as const) {
      await expect(outcomes.getByRole("radio", { name: new RegExp(`^${label}\\s*${count}$`) })).toBeVisible();
    }

    const activity = page.getByRole("table", { name: "Activity" });
    await expect(dataRows(activity)).toHaveCount(2);
    await expect(dataRows(activity).filter({ hasText: answered })).toContainText("Answered");
    await expect(dataRows(activity).filter({ hasText: action })).toContainText("No evidence");

    // The answered question's trace: its steps, with no evidence text in it.
    await activity.getByRole("button", { name: `Details for ${answered}`, exact: true }).click();
    const trace = activity.getByRole("group", { name: `Trace for ${answered}`, exact: true });
    const steps = trace.getByRole("listitem");
    await expect(steps.filter({ hasText: "Search" }).first()).toBeVisible();
    await expect(steps.filter({ hasText: "Result" }).first()).toBeVisible();
    await expect(trace).not.toContainText("18 weeks");

    // The filter narrows the list to one outcome.
    await outcomes.getByRole("radio", { name: /^No evidence\s*1$/ }).click();
    await expect(dataRows(activity)).toHaveCount(1);
    await expect(dataRows(activity)).toContainText(action);

    await page.goto("/admin/overview");
    await heading(page, "Overview");
    const kpis = page.getByRole("group", { name: "Key numbers" });
    await expect(kpis).toContainText(/Questions\s*2(?!\d)/);
    await expect(kpis).toContainText(/Answered with citations\s*50\.0%/);
    await expect(kpis).toContainText(/No evidence\s*1\s*50\.0% of questions/);
  });
});
