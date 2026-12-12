// Member flows on the model-free demo stack, end to end in a browser against the real Workers: ask and cite (every
// starter question), honest refusal, the evidence inspector and document reader, Library filters, Cmd+K, the theme
// switch and deleting a chat. The demo answers starter questions with sentences quoted from one Northwind document
// (src/lib/demo/demo-script.ts) and anything else with the app's not-enough-evidence answer.
//
// Order: Playwright runs spec files by name on one worker, so this file runs after visual.spec.ts. That matters: these
// turns add to the counts the admin screens there show. Every test here shares one demo visitor of its own, signed in
// once (the demo allows 10 new sessions a minute), so the visual suite's visitor keeps its empty rail. Each test starts
// its own chat and asserts only on what it made.
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";

import { expect, test as base, type Page } from "@playwright/test";

import { DEMO_QUESTIONS, type DemoQuestion } from "../src/lib/demo/demo-script";
import { CHAT_UNAVAILABLE_MESSAGE } from "../src/lib/rag/app-errors";

const MEMBER = "playwright/.auth/member.json";
const NOT_ENOUGH_EVIDENCE = "I couldn't find this in the documents you can read, so I won't guess.";

/** The Northwind corpus the stack seeds (scripts/e2e-stack.sh): each document's id, title, folder and access scope. */
const CORPUS = readdirSync("content/northwind", { withFileTypes: true })
  .filter((entry) => entry.isDirectory())
  .flatMap((dir) =>
    readdirSync(join("content/northwind", dir.name))
      .filter((file) => file.endsWith(".md"))
      .map((file) => {
        const text = readFileSync(join("content/northwind", dir.name, file), "utf8");
        const field = (name: string) => {
          const value = new RegExp(`^${name}: (.+)$`, "m").exec(text)?.[1];
          if (!value) throw new Error(`${dir.name}/${file} has no ${name}`);
          return value.replace(/^"(.*)"$/, "$1");
        };
        return { id: field("document_id"), title: field("title"), folder: dir.name, scope: field("access_scope") };
      }),
  );

// The demo visitor holds every role and department (workers/brain/src/index.ts), so it reads every document but the
// private ones, which only named people may read.
const READABLE = CORPUS.filter((d) => d.scope !== "private");
const PRIVATE = CORPUS.filter((d) => d.scope === "private");

// The suite emulates Desktop Chrome on Windows (playwright.config.ts), where the app's shortcuts use Ctrl, whatever OS
// runs the browser (ControlOrMeta would press Cmd on a Mac).
const SEARCH_SHORTCUT = "Control+k";

function titleOf(documentId: string): string {
  const doc = CORPUS.find((d) => d.id === documentId);
  if (!doc) throw new Error(`${documentId} is not in content/northwind`);
  return doc.title;
}

const escape = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

// One visitor for the whole file, signed in once per worker (Playwright's "authenticate once per worker" pattern): a
// first page visit on the demo signs in a new visitor (src/lib/demo/demo-sign-in.ts).
const test = base.extend<object, { memberState: string }>({
  memberState: [
    async ({ browser }, provide, info) => {
      const context = await browser.newContext({ baseURL: info.project.use.baseURL });
      const page = await context.newPage();
      await page.goto("/chat");
      await expect(page.getByRole("textbox", { name: "Question" })).toBeVisible();
      await context.storageState({ path: MEMBER });
      await context.close();
      await provide(MEMBER);
    },
    { scope: "worker" },
  ],
  // `provide` is the fixture callback Playwright calls `use`, renamed so the React hooks lint leaves it alone.
  storageState: ({ memberState }, provide) => provide(memberState),
});

/** Opens a new chat and waits until the composer can send. */
async function newChat(page: Page): Promise<void> {
  await page.goto("/chat");
  await expect(page.getByRole("heading", { name: "Ask about Northwind", exact: true })).toBeVisible();
}

// A turn streams for a few seconds (the demo paces its answer like a hosted model), so its end gets more time.
const TURN_DONE = { timeout: 30_000 };

/** Picks a starter, which fills the composer, sends it, and waits until the cited answer is done: its actions show. */
async function askStarter(page: Page, item: DemoQuestion): Promise<void> {
  await newChat(page);
  await page.getByRole("button", { name: new RegExp(`^${escape(item.question)}`) }).click();
  await expect(page.getByRole("textbox", { name: "Question" })).toHaveValue(item.question);
  await page.getByRole("button", { name: "Send" }).click();
  await expect(page).toHaveURL(/\/chat\/[^/?]+$/);
  await expect(page.getByRole("log").getByRole("button", { name: "Copy" })).toBeVisible(TURN_DONE);
}

/** Types an off-script question, sends it, and waits for the not-enough-evidence answer. */
async function askOffScript(page: Page, question: string): Promise<void> {
  await newChat(page);
  await page.getByRole("textbox", { name: "Question" }).fill(question);
  await page.getByRole("button", { name: "Send" }).click();
  await expect(page).toHaveURL(/\/chat\/[^/?]+$/);
  await expect(page.getByRole("log").getByText(NOT_ENOUGH_EVIDENCE)).toBeVisible(TURN_DONE);
}

test.describe("ask and cite", () => {
  for (const item of DEMO_QUESTIONS) {
    test(`the starter "${item.question}" gets a cited answer from ${item.documentId}`, async ({ page }) => {
      await askStarter(page, item);
      const thread = page.getByRole("log");
      // The chat takes the question as its title, and the thread shows it above the answer (the first match: the
      // demo keeps its starters under the answers too).
      await expect(page.getByRole("heading", { level: 1, name: item.question, exact: true })).toBeVisible();
      await expect(thread.getByText(item.question, { exact: true }).first()).toBeVisible();
      // Each quoted sentence is its own paragraph, ending in its citation.
      for (const quote of item.quotes) {
        await expect(thread.getByText(quote)).toBeVisible();
      }
      await expect(thread.getByRole("button", { name: /^Citation \d+$/ })).toHaveCount(item.quotes.length);
      // Every source chip names the one document the script quotes.
      const chips = thread.getByRole("button", { name: /^Source \d+: / });
      await expect(chips.first()).toBeVisible();
      const fromDocument = thread.getByRole("button", {
        name: new RegExp(`^Source \\d+: ${escape(titleOf(item.documentId))}, `),
      });
      await expect(fromDocument).toHaveCount(await chips.count());
      await expect(thread.getByText(NOT_ENOUGH_EVIDENCE)).toHaveCount(0);
    });
  }
});

test("an off-script question gets the not-enough-evidence answer, with no citations, and can be requested", async ({
  page,
}) => {
  await askOffScript(page, "What is on the cafeteria menu on Fridays?");
  const thread = page.getByRole("log");
  await expect(thread.getByText(/^Searched \d+ documents?/)).toBeVisible();
  await expect(thread.getByRole("button", { name: /^Citation \d+$/ })).toHaveCount(0);
  await expect(thread.getByRole("button", { name: /^Source \d+: / })).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Evidence" })).toHaveCount(0);

  await thread.getByRole("button", { name: "Request this document" }).click();
  await expect(thread.getByText("Requested", { exact: true })).toBeVisible();
  await expect(thread.getByText("Admins see it under Unanswered questions.")).toBeVisible();
  // The request is stored with the turn: it survives a reload.
  await page.reload();
  await expect(page.getByRole("log").getByText("Requested", { exact: true })).toBeVisible();
  await expect(page.getByRole("button", { name: "Request this document" })).toHaveCount(0);
});

test("the evidence inspector shows the cited passages and opens the document reader", async ({ page }) => {
  const item = DEMO_QUESTIONS.find((q) => q.documentId === "nw_hr_parental_leave")!;
  const title = titleOf(item.documentId);
  await askStarter(page, item);

  // A citation in the answer opens the inspector on the Cited tab.
  await page.getByRole("log").getByRole("button", { name: "Citation 1" }).first().click();
  const evidence = page.getByRole("complementary", { name: "Evidence" });
  await expect(evidence).toBeVisible();
  await expect(evidence.getByRole("tab", { name: /^Cited/ })).toHaveAttribute("aria-selected", "true");
  const cited = evidence.getByRole("tabpanel");
  for (const quote of item.quotes) {
    await expect(cited.getByText(quote)).toBeVisible();
  }
  await expect(cited.getByText(title, { exact: true }).first()).toBeVisible();

  // Retrieved lists what search returned, the cited document marked as cited.
  await evidence.getByRole("tab", { name: /^Retrieved/ }).click();
  await expect(evidence.getByRole("tab", { name: /^Retrieved/ })).toHaveAttribute("aria-selected", "true");
  const retrieved = evidence.getByRole("tabpanel");
  await expect(retrieved.getByText(title, { exact: true }).first()).toBeVisible();
  await expect(retrieved.getByText("Cited", { exact: true }).first()).toBeVisible();
  await evidence.getByRole("tab", { name: /^Cited/ }).click();

  // The reader shows the whole document with the cited sentences in it.
  await evidence.getByRole("button", { name: "Open document" }).first().click();
  const reader = page.getByRole("complementary", { name: "Document" });
  await expect(reader).toBeVisible();
  await expect(reader.getByRole("heading", { name: title })).toBeVisible();
  for (const quote of item.quotes) {
    await expect(reader.getByText(quote)).toBeVisible();
  }
  await expect(reader.getByRole("heading", { level: 3 }).first()).toBeVisible();

  await reader.getByRole("button", { name: "Back to evidence" }).click();
  await expect(evidence).toBeVisible();
  await expect(reader).toHaveCount(0);

  await evidence.getByRole("button", { name: "Close evidence" }).click();
  await expect(evidence).toHaveCount(0);

  // The Evidence button opens it again; Open in Library goes to the Library.
  await page.getByRole("button", { name: "Evidence" }).click();
  await expect(evidence).toBeVisible();
  await evidence.getByRole("button", { name: "Open document" }).first().click();
  await reader.getByRole("button", { name: "Open in Library" }).click();
  await expect(page).toHaveURL(/\/library$/);
  await expect(page.getByRole("heading", { name: "Library", exact: true })).toBeVisible();
});

test("Library filters by department and by title, and says when nothing matches", async ({ page }) => {
  await page.goto("/library");
  await expect(page.getByRole("heading", { name: "Library", exact: true })).toBeVisible();
  const table = page.getByRole("table", { name: "Documents" });
  const rows = table.getByRole("row").filter({ has: page.getByRole("button", { name: "Ask about this" }) });
  const filters = page.getByRole("radiogroup", { name: "Filter by department" });

  // Every document the visitor may read, and none it may not.
  await expect(rows).toHaveCount(READABLE.length);
  expect(PRIVATE.length).toBeGreaterThan(0);
  for (const doc of PRIVATE) {
    await expect(rows.filter({ hasText: doc.title })).toHaveCount(0);
  }
  await expect(page.getByText(`${READABLE.length} documents you can read`, { exact: true })).toBeVisible();
  const all = filters.getByRole("radio", { name: `All ${READABLE.length}`, exact: true });
  await expect(all).toHaveAttribute("aria-checked", "true");
  // A department with nothing readable gets no chip.
  await expect(filters.getByRole("radio", { name: /^Executive/ })).toHaveCount(0);

  const inFolder = (folder: string) => READABLE.filter((d) => d.folder === folder);
  const hr = filters.getByRole("radio", { name: `HR ${inFolder("hr").length}`, exact: true });
  await hr.click();
  await expect(hr).toHaveAttribute("aria-checked", "true");
  await expect(all).toHaveAttribute("aria-checked", "false");
  await expect(rows).toHaveCount(inFolder("hr").length);
  for (const doc of inFolder("hr")) {
    await expect(rows.filter({ hasText: doc.title })).toHaveCount(1);
  }

  // The chips are one radio group: an arrow moves to the next chip and Space picks it.
  await page.keyboard.press("ArrowRight");
  const legal = filters.getByRole("radio", { name: `Legal ${inFolder("legal").length}`, exact: true });
  await expect(legal).toBeFocused();
  await page.keyboard.press("Space");
  await expect(legal).toHaveAttribute("aria-checked", "true");
  await expect(rows).toHaveCount(inFolder("legal").length);
  await hr.click();
  await expect(rows).toHaveCount(inFolder("hr").length);

  // The title search narrows within the picked department.
  const search = page.getByRole("searchbox", { name: "Search titles and sections" });
  await search.fill("parental");
  await expect(rows).toHaveCount(1);
  await expect(rows.first()).toContainText(titleOf("nw_hr_parental_leave"));

  await search.fill("zebra migration");
  await expect(page.getByText("Nothing you can read matches “zebra migration”")).toBeVisible();
  await expect(table).toHaveCount(0);
  // The empty state's own button (the search field's clear icon has the same name but no text).
  await page.getByRole("button", { name: "Clear search" }).filter({ hasText: "Clear search" }).click();
  await expect(search).toHaveValue("");
  await expect(all).toHaveAttribute("aria-checked", "true");
  await expect(rows).toHaveCount(READABLE.length);
});

test("Cmd+K finds a document and opens it in the reader, and Escape gives focus back", async ({ page }) => {
  await newChat(page);
  const composer = page.getByRole("textbox", { name: "Question" });
  await composer.focus();
  await page.keyboard.press(SEARCH_SHORTCUT);
  const search = page.getByRole("dialog", { name: "Search" });
  await expect(search).toBeVisible();
  const input = search.getByRole("combobox");
  await expect(input).toBeFocused();

  await input.fill("qqqzzz");
  await expect(search.getByText("No results for “qqqzzz”")).toBeVisible();

  await page.keyboard.press("Escape");
  await expect(search).toHaveCount(0);
  await expect(composer).toBeFocused();

  const title = titleOf("nw_hr_parental_leave");
  await page.keyboard.press(SEARCH_SHORTCUT);
  await input.fill("parental leave");
  // Anchored: other rows' snippets can quote this title.
  const option = search.getByRole("option", { name: new RegExp(`^${escape(title)}`) });
  await expect(option).toBeVisible();
  await option.click();
  await expect(search).toHaveCount(0);
  await expect(page).toHaveURL((url) => url.pathname === "/chat" && url.searchParams.get("doc") === "nw_hr_parental_leave");
  const reader = page.getByRole("complementary", { name: "Document" });
  await expect(reader.getByRole("heading", { name: title })).toBeVisible();
});

test("Cmd+K finds a chat by its question, and Enter opens it", async ({ page }) => {
  // A question no other test asks, so its chat is the only one with this title.
  const question = "Where is the bike storage in the Austin office?";
  await askOffScript(page, question);
  const chatPath = new URL(page.url()).pathname;
  await newChat(page);

  await page.keyboard.press(SEARCH_SHORTCUT);
  const search = page.getByRole("dialog", { name: "Search" });
  await search.getByRole("combobox").fill("bike storage");
  // Chats come first, and the first result is picked.
  const option = search.getByRole("option", { name: new RegExp(`^${escape(question)}`) });
  await expect(option).toHaveAttribute("aria-selected", "true");
  await page.keyboard.press("Enter");
  await expect(search).toHaveCount(0);
  await expect(page).toHaveURL((url) => url.pathname === chatPath);
  await expect(page.getByRole("heading", { level: 1, name: question, exact: true })).toBeVisible();
  await expect(page.getByRole("log").getByText(NOT_ENOUGH_EVIDENCE)).toBeVisible();
});

test("Settings keeps one size for every section, and only its body scrolls on a short window", async ({ page }) => {
  await page.goto("/chat?settings=1");
  const settings = page.getByRole("dialog", { name: "Settings" });
  const nav = settings.getByRole("navigation", { name: "Settings sections" });
  await expect(settings).toBeVisible();
  // The demo visitor is an admin, so every section is there.
  const sections = ["Appearance", "Account", "Workspace", "Model and retrieval", "Connectors"];
  const boxes = [];
  for (const name of sections) {
    await nav.getByRole("button", { name }).click();
    await expect(settings.getByRole("heading", { name, exact: true })).toBeVisible();
    boxes.push(await settings.boundingBox());
  }
  for (const box of boxes) expect(box).toEqual(boxes[0]);

  await page.setViewportSize({ width: 1280, height: 520 });
  await nav.getByRole("button", { name: "Model and retrieval" }).click();
  await expect(settings.getByText("Rerank floor")).toBeVisible();
  const close = settings.getByRole("button", { name: "Close settings" });
  const before = { close: await close.boundingBox(), nav: await nav.boundingBox() };
  const body = settings.locator("[data-settings-body]");
  expect(await body.evaluate((element) => element.scrollHeight > element.clientHeight)).toBe(true);
  await body.evaluate((element) => element.scrollTo({ top: element.scrollHeight }));
  await expect.poll(() => body.evaluate((element) => element.scrollTop)).toBeGreaterThan(0);
  expect({ close: await close.boundingBox(), nav: await nav.boundingBox() }).toEqual(before);
});

test("the theme switch picks light, dark or the device's theme, and the choice survives a reload", async ({ page }) => {
  await page.emulateMedia({ colorScheme: "light" });
  await page.goto("/chat?settings=1");
  const settings = page.getByRole("dialog", { name: "Settings" });
  await expect(settings).toBeVisible();
  const theme = settings.getByRole("radiogroup", { name: "Theme" });
  const root = page.locator("html");

  await theme.getByRole("radio", { name: "Dark" }).click();
  await expect(theme.getByRole("radio", { name: "Dark" })).toHaveAttribute("aria-checked", "true");
  await expect(root).toHaveClass(/\bdark\b/);
  await expect(settings.getByText("Always dark, whatever your device uses.")).toBeVisible();

  // The choice is stored: the next page loads dark too.
  await page.goto("/library");
  await expect(root).toHaveClass(/\bdark\b/);

  await page.goto("/chat?settings=1");
  await theme.getByRole("radio", { name: "System" }).click();
  await expect(root).not.toHaveClass(/\bdark\b/);
  await expect(settings.getByText("Follows your device. Light right now.")).toBeVisible();
  await page.emulateMedia({ colorScheme: "dark" });
  await expect(root).toHaveClass(/\bdark\b/);
  await expect(settings.getByText("Follows your device. Dark right now.")).toBeVisible();

  await theme.getByRole("radio", { name: "Light" }).click();
  await expect(root).not.toHaveClass(/\bdark\b/);
  await page.reload();
  await expect(root).not.toHaveClass(/\bdark\b/);
  await expect(theme.getByRole("radio", { name: "Light" })).toHaveAttribute("aria-checked", "true");
});

test("the chat's title stays its heading at 1100px wide, below the evidence stage breakpoint", async ({ page }) => {
  const question = "Who restocks the kitchen in the Lisbon office?";
  await askOffScript(page, question);
  await page.setViewportSize({ width: 1100, height: 900 });
  await expect(page.getByRole("heading", { level: 1, name: question, exact: true })).toBeVisible();
});

test("deleting a chat removes it from the rail at once, Undo brings it back, and the delete lands when the toast ends", async ({ page }) => {
  const question = "Who waters the plants in the Lisbon office?";
  await askOffScript(page, question);
  const chatPath = new URL(page.url()).pathname;
  const rail = page.getByRole("complementary", { name: "Workspace" });
  const row = rail.getByRole("link", { name: question });
  await expect(row).toHaveAttribute("aria-current", "page");

  await row.hover();
  await rail.getByRole("button", { name: `Delete chat: ${question}` }).click();
  await expect(row).toHaveCount(0);
  await expect(page).toHaveURL(/\/chat$/);
  await expect(page.getByRole("heading", { name: "Ask about Northwind", exact: true })).toBeVisible();

  // Undo puts it back; deleting again and dismissing the toast deletes it on the server.
  const toasts = page.getByRole("status").filter({ hasText: "Chat deleted." });
  await toasts.getByRole("button", { name: "Undo" }).click();
  await expect(row).toHaveCount(1);
  await row.hover();
  await rail.getByRole("button", { name: `Delete chat: ${question}` }).click();
  await expect(row).toHaveCount(0);
  const deleted = page.waitForResponse(
    (response) => response.request().method() === "POST" && response.request().headers()["next-action"] !== undefined,
  );
  await toasts.getByRole("button", { name: "Dismiss" }).click();
  expect((await deleted).ok()).toBe(true);

  // Gone for good: the old address can't load it, and a fresh load doesn't bring it back to the rail.
  await page.goto(chatPath);
  await expect(page.getByRole("main").getByText(CHAT_UNAVAILABLE_MESSAGE)).toBeVisible();
  await expect(page.getByRole("log")).toHaveCount(0);
  await expect(rail.getByRole("link", { name: question })).toHaveCount(0);
});
