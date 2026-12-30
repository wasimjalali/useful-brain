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
const MANIFEST = (JSON.parse(readFileSync("content/brightwell/manifest.json", "utf8")) as { documents: Array<{ access_scope: string }> })
  .documents;
const DOCUMENTS = MANIFEST.length;
/** What People counts out of: everyone's private documents are left out. */
const SHARED_DOCUMENTS = MANIFEST.filter(({ access_scope }) => access_scope !== "private").length;
/** The Brightwell test questions the Evals screen's full check asked. */
const EVAL_QUESTIONS = (JSON.parse(readFileSync("content/brightwell/questions.json", "utf8")) as { questions: unknown[] })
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

/**
 * The page's own region, for finding text right after a load. While a page streams in, React keeps a hidden copy of it
 * at the end of the body, which only a role locator passes over.
 */
const inPage = (page: Page) => page.getByRole("main");

/** A table's data rows: the rows with cells, not the header. */
const dataRows = (table: Locator) => table.getByRole("row").filter({ has: table.page().getByRole("cell") });

/** Asks a question from the composer and waits until the turn has settled into an answer or a refusal. */
async function ask(page: Page, question: string, settled: Locator): Promise<void> {
  await page.getByRole("textbox", { name: "Question" }).fill(question);
  await page.getByRole("button", { name: "Send" }).click();
  await expect(settled).toBeVisible({ timeout: 30_000 });
  await expect(page.getByRole("button", { name: "Send" })).toBeVisible();
}

/** At laptop widths a table's text column keeps room and nothing pushes the page sideways. */
async function expectRoomAtLaptopWidths(page: Page, path: string, table: string, column: string): Promise<void> {
  const before = page.viewportSize()!;
  for (const width of [1024, 1152]) {
    await page.setViewportSize({ width, height: 800 });
    await page.goto(path);
    await heading(page, table);
    const header = page.getByRole("table", { name: table }).getByRole("columnheader", { name: column });
    expect((await header.boundingBox())?.width, `${column} at ${width}px`).toBeGreaterThanOrEqual(140);
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
    expect(overflow, `${path} at ${width}px`).toBeLessThanOrEqual(0);
  }
  await page.setViewportSize(before);
}

test.describe("on the shared demo visitor", () => {
  test.use({ storageState: VISITOR });

  test("Overview shows the last 7 days, a model-free system and no eval run yet, and Open evals goes to Evals", async ({
    page,
  }) => {
    await page.goto("/admin/overview");
    await heading(page, "Overview");
    await expect(inPage(page).getByText(/^Last 7 days · /)).toBeVisible();

    const kpis = page.getByRole("list", { name: "Key numbers" });
    for (const label of ["Questions", "Answered with citations", "No evidence", "Median answer"]) {
      await expect(kpis.getByText(label, { exact: true })).toBeVisible();
    }

    // The knowledge base at a glance: the active generation is live, with its documents and how it's searched.
    const facts = page.getByRole("list", { name: "Knowledge base" });
    await expect(facts.getByRole("listitem").filter({ hasText: "Active generation" })).toContainText("Live");
    await expect(facts.getByRole("listitem").filter({ hasText: "Documents" })).toContainText(/\d/);
    await expect(facts.getByRole("listitem").filter({ hasText: "Retrieval" })).toContainText("Keyword");

    // The period switches to 30 days through the URL, and back.
    const period = page.getByRole("radiogroup", { name: "Period" });
    await period.getByRole("radio", { name: "30 days" }).click();
    await expect(page).toHaveURL(/\/admin\/overview\?range=30d$/);
    await expect(inPage(page).getByText(/^Last 30 days · /)).toBeVisible();
    await expect(kpis).toContainText("the 30 days before");
    await period.getByRole("radio", { name: "7 days" }).click();
    await expect(inPage(page).getByText(/^Last 7 days · /)).toBeVisible();

    // The demo runs only the corpus database and its index: no model or vector index to report, and no row that is
    // always healthy.
    await expect(page.getByRole("listitem").filter({ hasText: "Corpus database" })).toContainText("Healthy");
    await expect(
      page.getByRole("listitem").filter({ has: page.getByText("Active generation", { exact: true }) }).filter({ hasText: "Updated" }),
    ).toContainText(/Updated (just now|.+ ago)/);
    for (const absent of ["Workers AI", "AI Gateway", "Vector index", "Brain worker"]) {
      await expect(page.getByText(absent, { exact: true })).toHaveCount(0);
    }

    // The demo can't run evals, so the section has no run to show.
    await expect(page.getByRole("region", { name: "Evals" })).toContainText("No eval runs yet");

    await page.getByRole("link", { name: "Open evals" }).click();
    await expect(page).toHaveURL(/\/admin\/evals$/);
    await heading(page, "Evals");
    await expect(inPage(page).getByText("No eval runs yet", { exact: true })).toBeVisible();
  });

  test("in a narrow window a header's actions and a To fix row's step go under the text, and beside it where they fit", async ({
    page,
  }, testInfo) => {
    // Both read at once: the design page scrolls by itself while it loads.
    const below = async (lower: Locator, upper: Locator) =>
      lower.evaluate(
        (low, up) => low.getBoundingClientRect().top >= up!.getBoundingClientRect().bottom,
        await upper.elementHandle(),
      );
    // Under 768px the page has the rail's room too, so a header's actions fit beside its text at 640px, not on a phone.
    for (const width of [390, 640, 1024]) {
      await page.setViewportSize({ width, height: 800 });
      // The demo's own To fix offers no steps, so the row is the sample one. Its header is the one Overview has.
      await page.goto("/design-check");
      const row = page.getByRole("list", { name: "To fix", exact: true }).first().getByRole("listitem").first();
      const step = row.getByRole("button", { name: /^Write the answer: / });
      await expect(step).toBeVisible();
      expect(await below(step, row.getByText(/^No answer · /)), `row at ${width}px`).toBe(width < 768);
      await testInfo.attach(`to-fix-row-${width}`, { body: await row.screenshot(), contentType: "image/png" });

      await page.goto("/admin/overview");
      await heading(page, "Overview");
      const period = page.getByRole("radiogroup", { name: "Period" });
      expect(await below(period, inPage(page).getByText(/^Last 7 days · /)), `header at ${width}px`).toBe(width === 390);
      await testInfo.attach(`header-${width}`, { body: await page.screenshot(), contentType: "image/png" });
    }
  });

  test("Sources shows the active generation, no open draft and a searchable document list", async ({ page }) => {
    await page.goto("/admin/sources");
    await heading(page, "Sources");
    await expect(page.getByRole("heading", { name: "All documents are live", exact: true })).toBeVisible();

    // Exact: "Past generations" is a region of its own.
    const generations = page.getByRole("region", { name: "Generations", exact: true });
    await expect(generations.getByText("Active generation", { exact: true })).toBeVisible();
    await expect(generations).toContainText(new RegExp(`Documents\\s*${DOCUMENTS}(?!\\d)`));
    // The demo is keyword search only: it binds no vector index.
    await expect(generations).toContainText(/Retrieval\s*Keyword/);
    await expect(page.getByRole("button", { name: "Promote draft" })).toHaveCount(0);

    // Every document is live, so there is no status to filter by and no row carries one.
    await expect(page.getByRole("radiogroup", { name: "Filter by status" })).toHaveCount(0);
    const documents = page.getByRole("table", { name: "Documents" });
    await expect(dataRows(documents)).toHaveCount(DOCUMENTS);

    await page.getByRole("searchbox", { name: "Search documents and file names" }).fill("parental-leave-policy.md");
    await expect(dataRows(documents)).toHaveCount(1);
    await expect(dataRows(documents)).toContainText("Parental Leave Policy");

    // An active document's title opens it in the reader beside the table, read with the admin's own rights.
    await documents.getByRole("button", { name: "Parental Leave Policy", exact: true }).click();
    const reader = page.getByRole("complementary", { name: "Document" });
    await expect(reader.getByRole("heading", { level: 2, name: "Parental Leave Policy" })).toBeVisible();

    // With the reader docked, at its default width and at its narrowest, the table gives up secondary columns:
    // every title stays readable and clickable, and stays clear of the reader.
    await page.getByRole("searchbox", { name: "Search documents and file names" }).fill("");
    await expect(dataRows(documents)).toHaveCount(DOCUMENTS);
    const grip = page.getByRole("separator", { name: "Resize panel" });
    await expect(grip).toHaveAttribute("aria-valuenow", "560");
    const titleRoom = async (title: string) => {
      const button = documents.getByRole("button", { name: title, exact: true });
      await expect(button).toBeVisible();
      const box = await button.boundingBox();
      const panel = await reader.boundingBox();
      expect(box!.width).toBeGreaterThan(120);
      expect(box!.x + box!.width).toBeLessThanOrEqual(panel!.x);
    };
    await titleRoom("Parental Leave Policy");
    await expect(documents.getByRole("columnheader", { name: "Department" })).toBeHidden();
    await documents.getByRole("button", { name: "Equipment Return Policy", exact: true }).click();
    await expect(reader.getByRole("heading", { level: 2, name: "Equipment Return Policy" })).toBeVisible();
    await expect(documents.getByRole("button", { name: "Equipment Return Policy", exact: true })).toHaveAttribute(
      "aria-current",
      "true",
    );

    await grip.focus();
    for (let step = 0; step < 8; step++) await grip.press("ArrowRight");
    await expect(grip).toHaveAttribute("aria-valuenow", "380");
    await titleRoom("Equipment Return Policy");

    // Closing hands focus back to the title that opened the document.
    await reader.getByRole("button", { name: "Close document" }).click();
    await expect(reader).toHaveCount(0);
    await expect(documents.getByRole("button", { name: "Equipment Return Policy", exact: true })).toBeFocused();
    await expect(documents.getByRole("columnheader", { name: "Department" })).toBeVisible();
  });

  test("a document title too long for its column shows whole in a hint on hover", async ({ page }) => {
    const title = "Headcount by Department and Office (Nov 2026)";
    // The table is about 320px wide on a phone: the title column can't hold the longest title.
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto("/admin/sources");
    const text = page.getByRole("table", { name: "Documents" }).getByText(title, { exact: true });
    await text.scrollIntoViewIfNeeded();
    expect(await text.evaluate((el) => el.scrollWidth > el.clientWidth), "the title is cut off").toBe(true);
    await expect(page.getByRole("tooltip")).toHaveCount(0);
    // The hint mounts as the pointer comes in and opens as it moves on, so it takes a second move.
    await text.hover({ position: { x: 4, y: 4 } });
    await text.hover({ position: { x: 24, y: 8 } });
    await expect(page.getByRole("tooltip")).toHaveText(title);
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
        // The role reads as text; it changes from the row's More menu.
        .filter({ has: page.getByRole("cell", { name: "Member", exact: true }) })
        .first();

    // Picks a member of a department from the list and reads their name and readable count off their row.
    async function pick(department: string): Promise<{ name: string; readable: number }> {
      const row = member(department);
      const label = await row.getByRole("button", { name: /^View as / }).getAttribute("aria-label");
      const name = (label ?? "").replace(/^View as /, "");
      const count = await row.getByRole("cell", { name: new RegExp(`^\\d+ of ${SHARED_DOCUMENTS}$`) }).innerText();
      const [, readable] = /^(\d+) of /.exec(count) ?? [];
      expect(readable).toBeDefined();
      expect(name).not.toBe("");
      return { name, readable: Number(readable) };
    }

    async function viewAs(person: { name: string }): Promise<void> {
      await page.goto("/admin/people");
      await page.getByRole("searchbox", { name: "Search name, email or department" }).fill(person.name);
      await page.getByRole("button", { name: `View as ${person.name}`, exact: true }).click();
      await expect(page).toHaveURL(/\/chat\?viewAs=/);
    }

    await expectRoomAtLaptopWidths(page, "/admin/people", "People", "Name");
    await page.goto("/admin/people");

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

  test("Evals leads with the full check of the whole question set, and says what a run would ask", async ({ page }) => {
    await page.goto("/admin/evals");
    await heading(page, "Evals");
    const check = page.getByRole("region", { name: "Full check", exact: true });
    await expect(check.getByRole("heading", { level: 2 })).toHaveText(new RegExp(`^\\d+ of ${EVAL_QUESTIONS} test questions right$`));
    const kinds = check.getByRole("region", { name: "Full check by kind of question" });
    for (const kind of ["One document", "Two documents", "Look-alikes", "Tables", "Images", "Scans", "Not covered", "Permissions"]) {
      await expect(kinds.getByText(kind, { exact: true })).toBeVisible();
    }
    // The demo has no run, so nothing else on the page is a score.
    await expect(inPage(page).getByText("No eval runs yet", { exact: true })).toBeVisible();
    await expect(inPage(page).getByText(/^Run evals asks \d+ of these questions on the live model with your access\./)).toBeVisible();
    await expect(page.getByText(/Northwind/)).toHaveCount(0);
    await expect(page.getByText(/npm run/)).toHaveCount(0);
  });

  test("the demo refuses uploads, re-indexing and invites with its read-only message and changes nothing", async ({
    page,
  }) => {
    await page.goto("/admin/sources");
    await heading(page, "Sources");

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
    await expect(page.getByRole("heading", { name: "All documents are live", exact: true })).toBeVisible();
    await expect(dataRows(page.getByRole("table", { name: "Documents" }))).toHaveCount(DOCUMENTS);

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
    await expect(confirm).toContainText(/Asks \d+ of the \d+ test questions on the live model, with your access\. It takes about \d+ minutes and costs about \$\d+\.\d\d\./);
    await confirm.getByRole("button", { name: "Run evals" }).click();
    await expect(page.getByRole("alert").filter({ hasText: READ_ONLY })).toBeVisible();
    await expect(inPage(page).getByText("No eval runs yet", { exact: true })).toBeVisible();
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
      ["Error", 0],
    ] as const) {
      await expect(outcomes.getByRole("radio", { name: new RegExp(`^${label}\\s*${count}$`) })).toBeVisible();
    }
    // The rarer outcomes sit under More outcomes, with their counts.
    await page.getByRole("button", { name: "More outcomes" }).click();
    const more = page.getByRole("menu", { name: "More outcomes" });
    for (const label of ["Invalid citation", "Skipped search", "Approved", "Denied", "Expired"]) {
      await expect(more.getByRole("menuitemradio", { name: new RegExp(`^${label}\\s*0$`) })).toBeVisible();
    }
    await page.keyboard.press("Escape");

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

    // No failure and no bad citation, so nothing is asked of the admin.
    await expect(page.getByRole("heading", { name: "Nothing needs a look", level: 2 })).toBeVisible();

    // The filter narrows the list to one outcome, and the URL keeps it over a reload.
    await outcomes.getByRole("radio", { name: /^No evidence\s*1$/ }).click();
    await expect(dataRows(activity)).toHaveCount(1);
    await expect(dataRows(activity)).toContainText(action);
    await expect(page).toHaveURL(/\/admin\/activity\?outcome=no_evidence$/);

    // Back to it from another page, the kept copy settles on the outcome in the URL.
    await page.getByRole("link", { name: "Overview", exact: true }).click();
    await heading(page, "Overview");
    await page.goBack();
    await expect(page).toHaveURL(/\/admin\/activity\?outcome=no_evidence$/);
    await expect(outcomes.getByRole("radio", { name: /^No evidence\s*1$/ })).toBeChecked();
    await expect(dataRows(activity)).toHaveCount(1);
    await expect(dataRows(activity)).toContainText(action);

    await page.reload();
    await expect(outcomes.getByRole("radio", { name: /^No evidence\s*1$/ })).toBeChecked();
    await expect(dataRows(activity)).toHaveCount(1);

    // With rows to show, the question keeps room at laptop widths.
    await expectRoomAtLaptopWidths(page, "/admin/activity", "Activity", "Question");

    await page.goto("/admin/overview");
    await heading(page, "Overview");
    const kpis = page.getByRole("list", { name: "Key numbers" });
    await expect(kpis).toContainText(/Questions\s*2(?!\d)/);
    await expect(kpis).toContainText(/Answered with citations\s*50\.0%/);
    await expect(kpis).toContainText(/No evidence\s*1\s*50\.0% of questions/);
  });
});
