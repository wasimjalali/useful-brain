// Member flows on the model-free demo stack, end to end in a browser against the real Workers: ask and cite (every
// starter question), honest refusal, the evidence inspector and document reader, Library filters, Cmd+K, the theme
// switch and deleting a chat. The demo answers starter questions with sentences quoted from one Brightwell document
// (src/lib/demo/demo-script.ts) and anything else with the app's not-enough-evidence answer.
//
// Order: Playwright runs spec files by name on one worker, so this file runs after visual.spec.ts. That matters: these
// turns add to the counts the admin screens there show. Every test here shares one demo visitor of its own, signed in
// once (the demo allows 10 new sessions a minute), so the visual suite's visitor keeps its empty rail. Each test starts
// its own chat and asserts only on what it made.
import { readFileSync } from "node:fs";

import { expect, test as base, type Locator, type Page } from "@playwright/test";

import { DEMO_QUESTIONS, type DemoQuestion } from "../src/lib/demo/demo-script";
import { CHAT_UNAVAILABLE_MESSAGE } from "../src/lib/rag/app-errors";
import { findStarter } from "./support";

const MEMBER = "playwright/.auth/member.json";
const NOT_ENOUGH_EVIDENCE = "I couldn't find this in the documents you can read, so I won't guess.";

/** The Brightwell corpus the stack seeds (scripts/e2e-stack.sh): each document's id, title, folder and access scope. */
const CORPUS = (
  JSON.parse(readFileSync("content/brightwell/manifest.json", "utf8")) as {
    documents: Array<{ document_id: string; title: string; department: string; access_scope: string }>;
  }
).documents.map((doc) => ({ id: doc.document_id, title: doc.title, folder: doc.department, scope: doc.access_scope }));

// The demo visitor holds every role and department (workers/brain/src/index.ts), so it reads every document but the
// private ones, which only named people may read.
const READABLE = CORPUS.filter((d) => d.scope !== "private");
const PRIVATE = CORPUS.filter((d) => d.scope === "private");

// The suite emulates Desktop Chrome on Windows (playwright.config.ts), where the app's shortcuts use Ctrl, whatever OS
// runs the browser (ControlOrMeta would press Cmd on a Mac).
const SEARCH_SHORTCUT = "Control+k";

function titleOf(documentId: string): string {
  const doc = CORPUS.find((d) => d.id === documentId);
  if (!doc) throw new Error(`${documentId} is not in content/brightwell`);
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
  await expect(page.getByRole("heading", { name: "Ask about Brightwell", exact: true })).toBeVisible();
}

// A turn streams for a few seconds (the demo paces its answer like a hosted model), so its end gets more time.
const TURN_DONE = { timeout: 30_000 };

/** Picks a starter, which fills the composer, sends it, and waits until the cited answer is done: its actions show. */
async function askStarter(page: Page, item: DemoQuestion): Promise<void> {
  await newChat(page);
  await (await findStarter(page, item.question)).click();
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
      // The chat takes the question as its title, and the thread shows it once, above the answer: starter questions
      // show only in a new chat, never under answers.
      await expect(page.getByRole("heading", { level: 1, name: item.question, exact: true })).toBeVisible();
      await expect(thread.getByText(item.question, { exact: true })).toHaveCount(1);
      await expect(page.getByRole("button", { name: new RegExp(`^${escape(item.question)}`) })).toHaveCount(0);
      // Each quoted sentence is its own paragraph, ending in its citation.
      for (const quote of item.quotes) {
        await expect(thread.getByText(quote)).toBeVisible();
      }
      const citations = thread.getByRole("button", { name: /^Citation \d+$/ });
      await expect(citations).toHaveCount(item.quotes.length);
      // The sources row has one pill, for the one document the script quotes, with a button per distinct citation
      // (two quotes can cite the same passage).
      const pills = thread.getByRole("group", { name: /^Source: / });
      await expect(pills).toHaveCount(1);
      const pill = thread.getByRole("group", { name: `Source: ${titleOf(item.documentId)}` });
      const distinct = new Set(await citations.evaluateAll((els) => els.map((el) => el.getAttribute("aria-label"))));
      await expect(pill.getByRole("button", { name: /^Open citation \d+: / })).toHaveCount(distinct.size);
      await expect(thread.getByText(NOT_ENOUGH_EVIDENCE)).toHaveCount(0);
    });
  }
});

test("a citation number never starts a line alone, at any width", async ({ page }) => {
  await askStarter(page, DEMO_QUESTIONS[0]);
  const answer = page.getByRole("log").locator("[data-look=answer]").first();
  /** Narrows the answer a pixel at a time: the widths that leave a number on another line than the letter before it. */
  const sweep = () =>
    answer.evaluate((root) => {
      const before = (chip: Element) => {
        const texts = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
        let last: [Node, number] | null = null;
        for (let node = texts.nextNode(); node; node = texts.nextNode()) {
          if (chip.compareDocumentPosition(node) & Node.DOCUMENT_POSITION_FOLLOWING) break;
          const at = (node.textContent ?? "").trimEnd().length - 1;
          if (at >= 0 && !node.parentElement?.closest(".ub-cite")) last = [node, at];
        }
        if (!last) throw new Error("No words before the number.");
        const range = document.createRange();
        range.setStart(last[0], last[1]);
        range.setEnd(last[0], last[1] + 1);
        return range.getBoundingClientRect();
      };
      const chips = [...root.querySelectorAll(".ub-cite")];
      // A full stop right after each number, which mustn't start a line either.
      const stops = chips.map((chip) => {
        const stop = document.createTextNode(".");
        (chip.closest(".ub-cite-join") ?? chip).after(stop);
        return stop;
      });
      const stranded: number[] = [];
      const alone: number[] = [];
      const overflowing: number[] = [];
      for (let width = 520; width >= 160; width -= 1) {
        (root as HTMLElement).style.width = `${width}px`;
        for (const [index, chip] of chips.entries()) {
          const box = chip.getBoundingClientRect();
          const middle = box.top + box.height / 2;
          const word = before(chip);
          if (middle < word.top || middle > word.bottom) alone.push(width);
          const range = document.createRange();
          range.selectNode(stops[index]);
          const stop = range.getBoundingClientRect();
          if (middle < stop.top || middle > stop.bottom) stranded.push(width);
        }
        if (root.scrollWidth > root.clientWidth) overflowing.push(width);
      }
      (root as HTMLElement).style.width = "";
      stops.forEach((stop) => stop.remove());
      return { chips: chips.length, alone, stranded, overflowing };
    });

  const kept = await sweep();
  expect(kept.chips).toBeGreaterThan(0);
  expect(kept.alone).toEqual([]);
  expect(kept.stranded).toEqual([]);
  expect(kept.overflowing).toEqual([]);

  // The measure does see a number left alone: without the joining box, some width leaves one.
  await page.addStyleTag({ content: ".ub-cite-join { white-space: normal } .ub-cite-glue::before, .ub-cite-join::after { content: none }" });
  expect((await sweep()).alone.length).toBeGreaterThan(0);

  // A long run wraps on a narrow phone: past the first few, each number follows a break of its own.
  const overflow = await answer.evaluate((root) => {
    const join = root.querySelector(".ub-cite-join")!;
    const chip = join.querySelector(".ub-cite")!;
    join.after(...Array.from({ length: 30 }, () => [document.createElement("wbr"), chip.cloneNode(true)]).flat());
    (root as HTMLElement).style.width = "280px";
    return root.scrollWidth - root.clientWidth;
  });
  expect(overflow).toBeLessThanOrEqual(0);
});

test("a refusal names its closest documents, also after a reload, and one opens in the reader", async ({ page }) => {
  await askOffScript(page, "Can I work from home on Fridays?");
  const closest = page.getByRole("log").getByRole("list", { name: "Closest documents" });
  const policy = closest.getByRole("button", { name: /^Hybrid and Remote Work Policy/ });
  await expect(policy).toBeVisible();
  await page.reload();
  await expect(closest.getByRole("button")).toHaveCount(3);
  await policy.click();
  const reader = page.getByRole("complementary", { name: "Document" });
  await expect(reader.getByRole("heading", { level: 2, name: "Hybrid and Remote Work Policy" })).toBeVisible();
  await expect(page).toHaveURL(/[?&]doc=bw_hr_hybrid_and_remote_work_policy&section=/);
});

test("an off-script question gets the not-enough-evidence answer, with no citations, and can be requested", async ({
  page,
}) => {
  await askOffScript(page, "What is on the cafeteria menu on Fridays?");
  const thread = page.getByRole("log");
  await expect(thread.getByText(/^Searched \d+ documents?/)).toBeVisible();
  await expect(thread.getByRole("button", { name: /^Citation \d+$/ })).toHaveCount(0);
  await expect(thread.getByRole("group", { name: /^Source: / })).toHaveCount(0);
  await expect(page.getByRole("button", { name: /^Evidence/ })).toHaveCount(0);

  // Edit question keeps the question: it goes back in the field, ready to ask in other words.
  await thread.getByRole("button", { name: "Edit question" }).click();
  await expect(page.getByRole("textbox", { name: "Question" })).toHaveValue("What is on the cafeteria menu on Fridays?");

  await thread.getByRole("button", { name: "Request a missing document" }).click();
  await expect(thread.getByText("Requested", { exact: true })).toBeVisible();
  await expect(thread.getByText("What happens to it shows in Library, under Your requests.")).toBeVisible();
  // The request is stored with the turn: it survives a reload.
  await page.reload();
  await expect(page.getByRole("log").getByText("Requested", { exact: true })).toBeVisible();
  await expect(page.getByRole("button", { name: /^Request / })).toHaveCount(0);

  // It's on both sides: the person's own list, and an admin's To fix (where the demo offers no step).
  const question = "What is on the cafeteria menu on Fridays?";
  await page.getByRole("link", { name: "Library", exact: true }).click();
  await page.getByRole("tab", { name: /^Your requests/ }).click();
  const mine = page.getByRole("list", { name: "Your requests" }).getByRole("listitem").filter({ hasText: question });
  await expect(mine.getByText("Open", { exact: true })).toBeVisible();
  await page.getByRole("link", { name: "Overview", exact: true }).click();
  await page.getByRole("link", { name: /^\d+ things? to fix$/ }).click();
  await expect(page).toHaveURL(/\/admin\/to-fix$/);
  const problem = page.getByRole("list", { name: "To fix" }).getByRole("listitem").filter({ hasText: question });
  await expect(problem).toContainText("No answer · 1 person · 1 request · today");
  await expect(problem.getByRole("button")).toHaveCount(0);
});

test("a vote moves its thumb when it's made, never after a reload, and only fills it with reduced motion", async ({ page }, info) => {
  const votes = {
    good: page.getByRole("log").getByRole("button", { name: "Good answer" }),
    bad: page.getByRole("log").getByRole("button", { name: "Bad answer" }),
  };
  /** Records each CSS animation the page starts, by name: a look after the click could miss one that already ended. */
  const watch = () => {
    const names: string[] = [];
    document.addEventListener("animationstart", (event) => names.push(event.animationName));
    Object.assign(window, { startedAnimations: names });
  };
  /** The vote's save is a server action. */
  const saved = () => page.waitForResponse((response) => response.request().headers()["next-action"] !== undefined);
  const started = () => page.evaluate(() => (window as unknown as { startedAnimations: string[] }).startedAnimations);
  const ink = (vote: Locator) => vote.locator("[data-filled]");

  await askStarter(page, DEMO_QUESTIONS[0]);
  // The suite runs with reduced motion: the thumb fills and the reasons show, and nothing moves.
  await page.evaluate(watch);
  const badSaved = saved();
  await votes.bad.click();
  await badSaved;
  await expect(ink(votes.bad)).toHaveCSS("opacity", "1");
  await expect(page.getByRole("group", { name: /What was wrong/ })).toBeVisible();
  expect(await started()).toEqual([]);

  // Pictures for the report, not baselines: the filled thumb, a picked reason and its thank-you, in both themes.
  const row = votes.bad.locator("xpath=..");
  const size = await row.boundingBox();
  const reasonSaved = saved();
  await page.getByRole("button", { name: "Outdated", exact: true }).click();
  await reasonSaved;
  expect(await row.boundingBox()).toEqual(size);
  await page.mouse.move(0, 0);
  const picture = async (name: string, below: number) => {
    const { x, y, width, height } = (await row.boundingBox())!;
    const left = Math.max(0, x - 16);
    for (const colorScheme of ["dark", "light"] as const) {
      await page.emulateMedia({ colorScheme });
      await expect(page.locator("html")).toHaveClass(colorScheme === "dark" ? /\bdark\b/ : /^(?!.*\bdark\b)/);
      const body = await page.screenshot({ clip: { x: left, y: Math.max(0, y - 16), width: width + 32, height: height + below } });
      await info.attach(`${name}-${colorScheme}`, { body, contentType: "image/png" });
    }
  };
  await picture("vote-and-reasons", 48);

  // On a phone the chips take two lines: Thanks fits between them, and above the open steps.
  await page.setViewportSize({ width: 390, height: 844 });
  await page.getByRole("log").getByRole("button", { name: /^Answered in/ }).click();
  const step = page.getByRole("log").locator('[data-slot="trace-line"]').first();
  await expect(step).toBeVisible();
  const reasons = page.getByRole("group", { name: /What was wrong/ });
  for (const reason of ["Wrong", "Missing source"]) {
    const picked = saved();
    await reasons.getByRole("button", { name: reason, exact: true }).click();
    await picked;
    await page.mouse.move(0, 0);
    await step.scrollIntoViewIfNeeded();
    const thanks = (await reasons.locator('[data-thanks="true"]').boundingBox())!;
    const others = await reasons.getByRole("button", { pressed: false }).all();
    for (const other of [...others, step]) {
      const box = (await other.boundingBox())!;
      const apart =
        box.y >= thanks.y + thanks.height ||
        box.y + box.height <= thanks.y ||
        box.x >= thanks.x + thanks.width ||
        box.x + box.width <= thanks.x;
      expect(apart, `Thanks for "${reason}" is clear of "${await other.textContent()}"`).toBe(true);
    }
    await picture(`vote-phone-${reason.toLowerCase().replace(" ", "-")}`, 96);
  }
  await page.setViewportSize({ width: 1440, height: 900 });

  await votes.bad.hover();
  await page.mouse.down();
  await expect(votes.bad.locator("svg")).toHaveCSS("scale", "1");
  // Let go elsewhere, so the press isn't a click.
  await page.mouse.move(0, 0);
  await page.mouse.up();

  await page.emulateMedia({ reducedMotion: "no-preference" });
  // Turning motion on starts the answer's entrance (rise, settle-actions), which carries the button with it: measure
  // once whatever holds the button has landed. Scroll-driven fades never finish, so only timed animations count.
  await votes.good.evaluate(async (button) => {
    const carrying = document.getAnimations().filter(
      ({ effect, timeline }) =>
        timeline === document.timeline && effect instanceof KeyframeEffect && effect.target?.contains(button),
    );
    await Promise.all(carrying.map((animation) => animation.finished));
  });
  const box = await votes.good.boundingBox();
  await votes.good.hover();
  await page.mouse.down();
  await expect(votes.good.locator("svg")).toHaveCSS("scale", "0.86");
  // The glyph gives, never the button.
  expect(await votes.good.boundingBox()).toEqual(box);
  const goodSaved = saved();
  await page.mouse.up();
  await expect(ink(votes.good)).toHaveCSS("opacity", "1");
  await expect(ink(votes.bad)).toHaveCSS("opacity", "0");
  await expect.poll(started).toContain("vote-up");
  // The down vote made under reduced motion didn't play when motion came back.
  expect(await started()).not.toContain("vote-down");

  // The vote is stored: it shows filled, and still.
  await (await goodSaved).finished();
  await page.addInitScript(watch);
  await page.reload();
  await expect(votes.good).toHaveAttribute("aria-pressed", "true");
  await expect(ink(votes.good)).toHaveCSS("opacity", "1");
  expect(await started()).not.toContain("vote-up");
});

test("clearing a vote mid-swing lets the thumb settle from where it is", async ({ page }) => {
  await askStarter(page, DEMO_QUESTIONS[0]);
  await page.emulateMedia({ reducedMotion: "no-preference" });
  const vote = page.getByRole("log").getByRole("button", { name: "Good answer" });
  // Holds the swing at its peak before the second click, so the test doesn't race a 320 ms motion.
  const settlesFrom = await vote.evaluate(async (button: HTMLElement) => {
    const glyph = button.querySelector("svg")!;
    const frame = () => new Promise((resolve) => requestAnimationFrame(resolve));
    button.click();
    await frame();
    const swing = glyph.getAnimations().find((animation) => animation instanceof CSSAnimation);
    if (!swing) return "no swing";
    swing.pause();
    swing.currentTime = 144;
    button.click();
    await frame();
    const settle = glyph
      .getAnimations()
      .find((animation) => !(animation instanceof CSSAnimation) && !(animation instanceof CSSTransition));
    return settle?.effect instanceof KeyframeEffect ? String(settle.effect.getKeyframes()[0].transform) : "a jump";
  });
  expect(settlesFrom).toMatch(/^(matrix|translate)/);
  await expect(vote).toHaveAttribute("aria-pressed", "false");
  await expect(vote.locator("svg")).toHaveCSS("transform", "none");
});

test("a citation opens the reader at its passage, and the evidence lists what the search read", async ({ page }) => {
  const item = DEMO_QUESTIONS.find((q) => q.documentId === "bw_hr_parental_leave_policy")!;
  const title = titleOf(item.documentId);
  await askStarter(page, item);
  const thread = page.getByRole("log");

  // Hovering a citation shows its quote card; a click opens the reader at the passage.
  await thread.getByRole("button", { name: "Citation 1" }).first().hover();
  const card = page.getByRole("dialog", { name: "Citation 1" });
  await expect(card).toBeVisible();
  await expect(card.getByText(title, { exact: true })).toBeVisible();
  await card.getByRole("button", { name: "Open at passage" }).click();
  const reader = page.getByRole("complementary", { name: "Document" });
  await expect(reader).toBeVisible();
  await expect(reader.getByRole("heading", { level: 2, name: title })).toBeVisible();
  for (const quote of item.quotes) {
    await expect(reader.getByText(quote)).toBeVisible();
  }
  // The stepper is a footer bar along the reader's bottom edge.
  const stepper = reader.getByRole("group", { name: "Citations" });
  await expect(stepper).toBeVisible();
  const [bar, pane] = await Promise.all([stepper.boundingBox(), reader.boundingBox()]);
  expect(Math.abs(bar!.y + bar!.height - (pane!.y + pane!.height))).toBeLessThanOrEqual(1);
  // The link keeps the passage (its stored citation number, which the answer may show renumbered).
  await expect(page).toHaveURL((url) => url.searchParams.get("doc") === item.documentId && url.searchParams.has("c"));

  // Contents opens only from the header button, as a popover. From the keyboard: Enter opens it with focus on the
  // section in view, Tab stays in the list, Escape closes it (not the panel) and focus goes back to the button.
  const contents = reader.getByRole("button", { name: "Contents" });
  await expect(contents).toHaveCount(1);
  await contents.focus();
  await page.keyboard.press("Enter");
  const list = page.getByRole("dialog", { name: "Contents" });
  await expect(list).toBeVisible();
  await expect(list.locator('[aria-current="location"]')).toBeFocused();
  const sections = list.getByRole("button");
  const count = await sections.count();
  for (let press = 0; press < count; press += 1) await page.keyboard.press("Tab");
  await expect(list.locator(":focus")).toHaveCount(1);
  await page.keyboard.press("Escape");
  await expect(list).toHaveCount(0);
  await expect(reader).toBeVisible();
  await expect(contents).toBeFocused();
  // Picking a section closes the list and puts focus back on the button.
  await page.keyboard.press("Enter");
  await sections.last().focus();
  await page.keyboard.press("Enter");
  await expect(list).toHaveCount(0);
  await expect(contents).toBeFocused();
  // Expand fills the stage, its details (with the file name) beside the text, and Collapse comes back.
  await reader.getByRole("button", { name: "Expand" }).click();
  const about = reader.getByRole("complementary", { name: "About this document" });
  await expect(about).toBeVisible();
  await expect(about.getByText("File", { exact: true })).toBeVisible();
  await expect(thread).toBeHidden();
  await reader.getByRole("button", { name: "Collapse" }).click();
  await expect(thread).toBeVisible();

  // The grip resizes the reader from the keyboard.
  const grip = page.getByRole("separator", { name: "Resize panel" });
  const before = Number(await grip.getAttribute("aria-valuenow"));
  await grip.focus();
  await page.keyboard.press("ArrowLeft");
  await expect(grip).toHaveAttribute("aria-valuenow", String(before + 24));

  // Back to evidence: the cited passages, then what the search also read, collapsed.
  await reader.getByRole("button", { name: "Back to evidence" }).click();
  const evidence = page.getByRole("complementary", { name: "Evidence" });
  await expect(evidence.getByRole("heading", { name: "Cited in this answer" })).toBeVisible();
  for (const quote of item.quotes) {
    await expect(evidence.getByText(quote)).toBeVisible();
  }
  const also = evidence.getByRole("button", { name: /^Also read, not cited/ });
  await expect(also).toHaveAttribute("aria-expanded", "false");
  // The demo visitor is an admin: retrieval details are there, collapsed, and list the cited document as Cited.
  const details = evidence.getByRole("button", { name: /Retrieval details/ });
  await expect(details).toHaveAttribute("aria-expanded", "false");
  await details.click();
  const table = evidence.getByRole("table", { name: "Retrieved passages" });
  await expect(table.getByText(title, { exact: true }).first()).toBeVisible();
  await expect(table.getByText("Cited", { exact: true }).first()).toBeVisible();

  // The answer's Evidence button closes it, and opens it again.
  const button = thread.getByRole("button", { name: /^Evidence, \d+ passages?$/ });
  await expect(button).toHaveAttribute("aria-pressed", "true");
  await button.click();
  await expect(evidence).toHaveCount(0);
  await button.click();
  await expect(evidence).toBeVisible();
  await evidence.getByRole("button", { name: "Open document" }).first().click();
  await expect(reader.getByRole("heading", { level: 2, name: title })).toBeVisible();
  await reader.getByRole("button", { name: "Close document" }).click();
  await expect(reader).toHaveCount(0);
});

test("a cited passage lands in the upper half of the reader, from the answer, on a second click and from the evidence", async ({ page }) => {
  // Its passage sits halfway down a long document, so the reader has to scroll to it and has room to.
  const item = DEMO_QUESTIONS.find((q) => q.documentId === "bw_support_support_sla_policy")!;
  await askStarter(page, item);
  const reader = page.getByRole("complementary", { name: "Document", exact: true });
  const passage = reader.locator("mark").filter({ hasText: "first response target of 2 hours" }).first();
  /** How far down the reader the passage starts: 0 is its top edge, 1 its bottom one. */
  const down = async () => {
    const [mark, pane] = await Promise.all([passage.boundingBox(), reader.boundingBox()]);
    return mark && pane ? (mark.y - pane.y) / pane.height : Number.NaN;
  };
  const landsHigh = async () => {
    await expect.poll(down).toBeGreaterThan(0.05);
    await expect.poll(down).toBeLessThan(0.5);
  };

  /** About a fifth of the way down, where a citation puts it. */
  const staysPut = async () => {
    await expect.poll(down).toBeGreaterThan(0.15);
    await expect.poll(down).toBeLessThan(0.35);
  };

  const citation = page.getByRole("log").getByRole("button", { name: "Citation 1" }).first();
  await citation.click();
  await landsHigh();

  // Scrolled away, a click on the same citation goes back.
  await reader.getByRole("article").focus();
  await page.keyboard.press("Home");
  await expect(passage).not.toBeInViewport();
  await citation.click();
  await landsHigh();

  await reader.getByRole("button", { name: "Back to evidence" }).click();
  await page.getByRole("complementary", { name: "Evidence" }).getByRole("button", { name: "Open document" }).first().click();
  await landsHigh();

  // Expand and Collapse wrap the text anew; the passage stays where it was.
  const about = reader.getByRole("complementary", { name: "About this document" });
  await reader.getByRole("button", { name: "Expand" }).click();
  await expect(about).toBeVisible();
  await staysPut();
  await reader.getByRole("button", { name: "Collapse" }).click();
  await expect(about).toHaveCount(0);
  await staysPut();
});

test("Library filters by department and by title, and says when nothing matches", async ({ page }) => {
  await page.goto("/library");
  await expect(page.getByRole("heading", { name: "Library", exact: true })).toBeVisible();
  const table = page.getByRole("table", { name: "Documents" });
  // Every document row is one button, its title; the header row's buttons are its sort headers.
  const rows = table.getByRole("row").filter({ has: page.getByRole("cell") });
  const filters = page.getByRole("radiogroup", { name: "Filter by department" });

  // Every document the visitor may read, and none it may not.
  await expect(rows).toHaveCount(READABLE.length);
  expect(PRIVATE.length).toBeGreaterThan(0);
  for (const doc of PRIVATE) {
    await expect(rows.filter({ hasText: doc.title })).toHaveCount(0);
  }
  await expect(page.getByRole("main").getByText(`${READABLE.length} documents you can read`, { exact: true })).toBeVisible();
  const all = filters.getByRole("radio", { name: `All ${READABLE.length}`, exact: true });
  await expect(all).toHaveAttribute("aria-checked", "true");
  // Every department has a document the visitor can read, so each gets a chip (an empty one gets none: unit-tested).
  await expect(filters.getByRole("radio", { name: `Executive ${READABLE.filter((d) => d.folder === "executive").length}`, exact: true })).toBeVisible();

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

  // The search narrows within the picked department, best match first.
  const search = page.getByRole("searchbox", { name: "Search documents" });
  await search.fill("parental leave policy");
  // By its title button: another row's reason line can name it too.
  const leave = page.getByRole("button", { name: titleOf("bw_hr_leave_and_time_off_policy"), exact: true });
  await expect(rows.filter({ has: leave })).toHaveCount(1);
  await expect(rows.first()).toContainText(titleOf("bw_hr_parental_leave_policy"));

  await search.fill("zebra migration");
  await expect(page.getByText("Nothing you can read matches “zebra migration”")).toBeVisible();
  await expect(table).toHaveCount(0);
  // The empty state's own button (the search field's clear icon has the same name but no text).
  await page.getByRole("button", { name: "Clear search" }).filter({ hasText: "Clear search" }).click();
  await expect(search).toHaveValue("");
  await expect(all).toHaveAttribute("aria-checked", "true");
  await expect(rows).toHaveCount(READABLE.length);
});

test("a Library row opens the document beside the list, and Ask about this scopes a new chat to it", async ({ page }) => {
  const id = "bw_hr_parental_leave_policy";
  const title = titleOf(id);
  await page.goto("/library");
  const table = page.getByRole("table", { name: "Documents" });
  await table.getByRole("button", { name: title, exact: true }).click();
  const reader = page.getByRole("complementary", { name: "Document" });
  await expect(reader.getByRole("heading", { level: 2, name: title })).toBeVisible();
  await expect(table.getByRole("button", { name: title, exact: true })).toHaveAttribute("aria-current", "true");
  await expect(page).toHaveURL((url) => url.pathname === "/library" && url.searchParams.get("doc") === id);

  await reader.getByRole("button", { name: "Expand" }).click();
  await expect(reader.getByRole("complementary", { name: "About this document" })).toBeVisible();
  await expect(table).toBeHidden();
  await reader.getByRole("button", { name: "Ask about this" }).click();

  // A new chat about that document, with the document open beside it.
  await expect(page).toHaveURL((url) => url.pathname === "/chat" && url.searchParams.get("scope") === id);
  const chip = page.getByRole("group", { name: `Asking about ${title}` });
  await expect(chip).toBeVisible();
  await expect(page.getByRole("textbox", { name: "Question" })).toHaveAttribute("placeholder", "Ask about this document");
  await expect(page.getByRole("complementary", { name: "Document" }).getByRole("heading", { level: 2, name: title })).toBeVisible();
  await chip.getByRole("button", { name: "Ask about every document instead" }).click();
  await expect(chip).toHaveCount(0);
  await expect(page).toHaveURL((url) => !url.searchParams.has("scope"));
});

test("a document picked with the plus button in a chat with answers is the only one searched, for that question alone", async ({ page }) => {
  await askOffScript(page, "Who waters the office cactus?");
  const field = page.getByRole("textbox", { name: "Question" });
  await page.getByRole("button", { name: "Ask about a document" }).click();
  const list = page.getByRole("dialog", { name: "Ask about a document" });
  await list.getByRole("combobox").fill("travel policy");
  const title = (await list.getByRole("option").first().innerText()).trim();
  await page.keyboard.press("Enter");
  const chip = page.getByRole("group", { name: `Asking about ${title}` });
  await expect(chip).toBeVisible();
  await expect(field).toBeFocused();
  await page.keyboard.type("Who waters the travel cactus?");
  await page.keyboard.press("Enter");
  const log = page.getByRole("log");
  // By name, once the stored answer is read.
  const searched = log.getByText(`Searched ${title}`);
  await expect(searched).toBeVisible();
  await expect(chip).toHaveCount(0);
  await field.fill("And the lobby cactus?");
  await page.keyboard.press("Enter");
  await expect(log.getByText(/^Searched \d+ documents/)).toHaveCount(2);
  // Said from the stored chat too.
  await page.reload();
  await expect(searched).toHaveCount(1);
});

test("Ask about this from a cited passage scopes a new chat to that document, wide and in the sheet", async ({ page }) => {
  const item = DEMO_QUESTIONS.find((q) => q.documentId === "bw_hr_parental_leave_policy")!;
  const title = titleOf(item.documentId);
  for (const width of [1440, 1100]) {
    await page.setViewportSize({ width, height: 900 });
    await askStarter(page, item);
    const left = new URL(page.url()).pathname;
    await page.getByRole("log").getByRole("button", { name: "Citation 1" }).first().click();
    if (width >= 1200) await page.getByRole("complementary", { name: "Document" }).getByRole("button", { name: "Expand" }).click();
    await page.getByRole("button", { name: "Ask about this" }).click();

    await expect(page).toHaveURL((url) => url.pathname === "/chat" && url.searchParams.get("scope") === item.documentId);
    await expect(page.getByRole("group", { name: `Asking about ${title}` })).toBeVisible();
    // The question gets its own chat, and that's the one on screen.
    const question = `Who feeds the office zebra at ${width}?`;
    await page.getByRole("textbox", { name: "Question" }).fill(question);
    await page.getByRole("button", { name: "Send" }).click();
    await expect(page).toHaveURL((url) => /^\/chat\/[^/]+$/.test(url.pathname) && url.pathname !== left);
    await expect(page.getByRole("log").getByText(question, { exact: true })).toBeVisible();
    await expect(page.getByRole("log").getByText(item.question, { exact: true })).toHaveCount(0);
  }
});

test("below 1200px the reader is a sheet with Ask about this in its header", async ({ page }, info) => {
  const id = "bw_hr_parental_leave_policy";
  // Pictures for the report, not baselines.
  for (const width of [1100, 390]) {
    await page.setViewportSize({ width, height: 800 });
    await page.goto(`/library?doc=${id}`);
    const sheet = page.getByRole("dialog", { name: "Document" });
    await expect(sheet.getByRole("heading", { level: 2, name: titleOf(id) })).toBeVisible();
    await expect(sheet.getByRole("button", { name: "Ask about this" })).toBeVisible();
    for (const colorScheme of ["light", "dark"] as const) {
      await page.emulateMedia({ colorScheme });
      await expect(page.locator("html")).toHaveClass(colorScheme === "dark" ? /\bdark\b/ : /^(?!.*\bdark\b)/);
      const name = `reader-sheet-${width}-${colorScheme}.png`;
      const body = await page.screenshot({ path: info.outputPath(name), animations: "disabled" });
      await info.attach(name, { body, contentType: "image/png" });
    }
  }
});

test("a sheet opens with no ring round its text, and an unavailable document offers only Close", async ({ page }) => {
  await page.setViewportSize({ width: 1100, height: 800 });
  const sheet = page.getByRole("dialog", { name: "Document" });
  const text = sheet.getByRole("article");
  // What a focus ring adds. Clipped by the scroll area, one drawn outside the text was a thick line across the panel.
  const ring = () => text.evaluate((el) => (el.matches(":focus-visible") ? getComputedStyle(el).boxShadow : "not focused"));

  await page.goto("/library?doc=no_such_document");
  await expect(sheet.getByText("This document isn't available")).toBeVisible();
  await expect(text).toBeFocused();
  expect(await ring()).toBe("none");
  await expect(sheet.getByRole("button")).toHaveCount(1);
  await expect(sheet.getByRole("button", { name: "Close document" })).toBeVisible();

  // Reached with the keyboard, a document's text has its ring, inside its own edge.
  const id = "bw_hr_parental_leave_policy";
  await page.goto(`/library?doc=${id}`);
  await expect(sheet.getByRole("heading", { level: 2, name: titleOf(id) })).toBeVisible();
  expect(await ring()).toBe("none");
  await page.keyboard.press("Shift+Tab");
  await page.keyboard.press("Tab");
  await expect(text).toBeFocused();
  expect(await ring()).toContain("inset");
});

test("a mouse pick from a header menu leaves no hint behind, so one Escape closes the sheet", async ({ page, context }) => {
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  await page.setViewportSize({ width: 1100, height: 800 });
  const id = "bw_hr_parental_leave_policy";
  await page.goto(`/library?doc=${id}`);
  const sheet = page.getByRole("dialog", { name: "Document" });
  await expect(sheet.getByRole("heading", { level: 2, name: titleOf(id) })).toBeVisible();

  // Each menu hands focus back to its button. A hint there would stay up and take the next Escape.
  const more = sheet.getByRole("button", { name: "More" });
  await more.click();
  await page.getByRole("menuitem", { name: "Copy link" }).click();
  await expect(page.getByRole("menu")).toHaveCount(0);
  await expect(more).toBeFocused();
  await expect(page.getByRole("tooltip")).toHaveCount(0);

  const contents = sheet.getByRole("button", { name: "Contents" });
  await contents.click();
  const list = page.getByRole("dialog", { name: "Contents" });
  await list.getByRole("button").last().click();
  await expect(list).toHaveCount(0);
  await expect(contents).toBeFocused();
  await expect(page.getByRole("tooltip")).toHaveCount(0);

  await page.keyboard.press("Escape");
  await expect(sheet).toHaveCount(0);

  // The keyboard still gets the hint: back from the text lands on the header's last button.
  await page.goto(`/library?doc=${id}`);
  await expect(sheet.getByRole("article")).toBeFocused();
  await page.keyboard.press("Shift+Tab");
  await expect(sheet.getByRole("button", { name: "Close document" })).toBeFocused();
  await expect(page.getByRole("tooltip")).toHaveText("Close document");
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

  const title = titleOf("bw_hr_parental_leave_policy");
  await page.keyboard.press(SEARCH_SHORTCUT);
  await input.fill("parental leave");
  // Anchored: other rows' snippets can quote this title.
  const option = search.getByRole("option", { name: new RegExp(`^${escape(title)}`) });
  await expect(option).toBeVisible();
  await option.hover();
  const preview = search.getByRole("region", { name: "Preview" });
  await expect(preview.getByText(title, { exact: true })).toBeVisible();
  const atSection = (await preview.getByRole("button", { name: "Open at this section" }).count()) > 0;
  const section = atSection ? (await preview.getByRole("heading", { level: 3 }).textContent())! : null;
  await option.click();
  await expect(page).toHaveURL((url) => url.searchParams.get("section") === section);
  await expect(search).toHaveCount(0);
  // The reader opens at the section the match is in, as the preview named it.
  await expect(page).toHaveURL((url) => url.pathname === "/chat" && url.searchParams.get("doc") === "bw_hr_parental_leave_policy");
  const reader = page.getByRole("complementary", { name: "Document" });
  await expect(reader.getByRole("heading", { level: 2, name: title })).toBeVisible();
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
  // Documents come first under All, so go to Chats (the next tab), where the first result is picked.
  await page.keyboard.press("Tab");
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
  const sections = ["General", "Account", "Workspace", "Connectors", "Model and retrieval"];
  const boxes = [];
  for (const name of sections) {
    await nav.getByRole("button", { name }).click();
    await expect(settings.getByRole("heading", { name, exact: true })).toBeVisible();
    // An admin section draws its rows once its data is in; until then there's nothing to measure.
    await expect(settings.getByText("Loading settings")).toHaveCount(0);
    await expect(settings.getByText(/^Useful Brain \d+\.\d+\.\d+$/)).toBeInViewport({ ratio: 1 });
    // An admin's General is the theme alone, so it has no second row.
    const following = settings.locator('[data-slot="item"] + [data-slot="item"]');
    if (name !== "General") await expect(following.first()).toBeVisible();
    boxes.push(await settings.boundingBox());
    // Rows in one group touch: a stray gap above a divider makes the row before it look taller.
    const gaps = await following.evaluateAll((rows) =>
      rows.map((row) => Math.round(row.getBoundingClientRect().top - row.previousElementSibling!.getBoundingClientRect().bottom)),
    );
    for (const gap of gaps) expect(gap, name).toBe(0);
    // Every row note reads in full: a one-line note that needs two is cut off with "...".
    const clipped = await settings.locator('[data-slot="item-description"]').evaluateAll((notes) =>
      notes
        .filter((note) => note.scrollWidth > note.clientWidth || note.scrollHeight > note.clientHeight)
        .map((note) => note.textContent),
    );
    expect(clipped, name).toEqual([]);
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

test("the account menu opens over its row, keeps open while a theme is picked, and works from the keyboard", async ({ page }) => {
  await page.emulateMedia({ colorScheme: "light" });
  await page.goto("/chat");
  const row = page.getByRole("complementary", { name: "Workspace" }).getByRole("button", { name: /^Account menu/ });
  const menu = page.getByRole("menu", { name: /^Account menu/ });
  const settings = page.getByRole("dialog", { name: "Settings" });
  await row.click();
  await expect(menu).toBeVisible();
  const at = (await row.boundingBox())!;
  // Once it's done opening, it's as wide as the row and ends above it.
  await expect.poll(async () => (await menu.boundingBox())!.width).toBeCloseTo(at.width, 0);
  const box = (await menu.boundingBox())!;
  expect(box.x).toBeCloseTo(at.x, 0);
  expect(box.y + box.height).toBeLessThan(at.y);
  // The demo refuses invites and has no connected apps, so it offers neither.
  await expect(menu.getByRole("menuitem")).toHaveText(["Settings", "Your requests", "Sign out"]);

  const dark = menu.getByRole("group", { name: "Theme" }).getByRole("menuitemradio", { name: "Dark" });
  await dark.click();
  await expect(dark).toHaveAttribute("aria-checked", "true");
  await expect(page.locator("html")).toHaveClass(/\bdark\b/);
  await page.keyboard.press("ArrowLeft");
  await page.keyboard.press("Space");
  await expect(page.locator("html")).not.toHaveClass(/\bdark\b/);
  await expect(menu).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(menu).toHaveCount(0);
  await expect(row).toBeFocused();

  // Settings gives focus back to the row it was opened from.
  await page.keyboard.press("Enter");
  await expect(menu.getByRole("menuitem", { name: "Settings" })).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(settings).toBeVisible();
  await expect(menu).toHaveCount(0);
  await expect(settings.getByRole("radio", { name: "Light" })).toBeChecked();
  await page.keyboard.press("Escape");
  await expect(settings).toHaveCount(0);
  await expect(row).toBeFocused();

  await page.keyboard.press("ArrowUp");
  await menu.getByRole("menuitem", { name: "Your requests" }).click();
  await expect(page).toHaveURL(/\/library\?view=requests$/);
  await expect(page.getByRole("tab", { name: "Your requests" })).toHaveAttribute("aria-selected", "true");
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
  await expect(settings.getByText("Always dark.")).toBeVisible();
  const note = settings.getByText("Always dark.");
  expect(
    await note.evaluate((element) => element.scrollWidth <= element.clientWidth && element.scrollHeight <= element.clientHeight),
  ).toBe(true);

  // The choice is stored: the next page loads dark too.
  await page.goto("/library");
  await expect(root).toHaveClass(/\bdark\b/);

  await page.goto("/chat?settings=1");
  await theme.getByRole("radio", { name: "System" }).click();
  await expect(root).not.toHaveClass(/\bdark\b/);
  await expect(settings.getByText("Follows your device (light now).")).toBeVisible();
  await page.emulateMedia({ colorScheme: "dark" });
  await expect(root).toHaveClass(/\bdark\b/);
  await expect(settings.getByText("Follows your device (dark now).")).toBeVisible();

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

test("going back to a chat or a page paints it without waiting on the server", async ({ page }) => {
  const question = "Who orders the coffee in the Lisbon office?";
  await askOffScript(page, question);
  const rail = page.getByRole("complementary", { name: "Workspace" });
  const chat = page.getByRole("log").getByText(question);
  const library = page.getByRole("heading", { level: 1, name: "Library", exact: true });
  // The first visits bring the pages.
  await rail.getByRole("link", { name: "Library" }).click();
  await expect(library).toBeVisible();
  await rail.getByRole("link", { name: question }).click();
  await expect(chat).toBeVisible();
  await rail.getByRole("link", { name: "Library" }).click();
  await expect(library).toBeVisible();

  // From here the server never answers for a page or a chat, so what shows comes from this tab.
  await page.route(
    (url) => !url.pathname.startsWith("/_next/"),
    async (route) => {
      const headers = route.request().headers();
      if (headers["rsc"] === undefined && !route.request().url().includes("/api/conversations/")) await route.continue();
    },
  );
  const row = rail.getByRole("link", { name: question });
  await row.click();
  await expect(chat).toBeInViewport();
  await expect(row).toBeFocused();
  await expect(page.locator(".ub-stage [aria-busy='true']")).toHaveCount(0);
  await rail.getByRole("link", { name: "Library" }).click();
  await expect(library).toBeVisible();
  await expect(page.locator(".ub-stage [aria-busy='true']")).toHaveCount(0);
  await page.goBack();
  await expect(chat).toBeInViewport();
  await expect(row).toHaveAttribute("aria-current", "page");
  await page.goForward();
  await expect(library).toBeVisible();
  await page.unrouteAll({ behavior: "ignoreErrors" });
});

test("renaming a chat from the keyboard keeps its new name through a reload", async ({ page }) => {
  const question = "Who books the meeting rooms in the Lisbon office?";
  await askOffScript(page, question);
  const rail = page.getByRole("complementary", { name: "Workspace" });
  await rail.getByRole("link", { name: question }).focus();
  await page.keyboard.press("Tab");
  await expect(rail.getByRole("button", { name: `More for ${question}` })).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(page.getByRole("menuitem", { name: "Rename" })).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(rail.getByRole("textbox", { name: `Rename ${question}` })).toBeFocused();
  await page.keyboard.type("Lisbon rooms");
  const saved = page.waitForResponse((response) => response.request().method() === "PATCH");
  await page.keyboard.press("Enter");
  expect((await saved).ok()).toBe(true);
  await expect(rail.getByRole("link", { name: "Lisbon rooms" })).toBeFocused();
  await expect(page.getByRole("heading", { level: 1, name: "Lisbon rooms", exact: true })).toBeVisible();
  await page.reload();
  await expect(rail.getByRole("link", { name: "Lisbon rooms" })).toBeVisible();
  await expect(rail.getByRole("link", { name: question })).toHaveCount(0);
});

test("Back while a new chat is still loading brings back the chat that was left", async ({ page }) => {
  const question = "Who empties the bins in the Lisbon office?";
  await askOffScript(page, question);
  const chatPath = new URL(page.url()).pathname;
  // A full load forgets the new chat's page, and from here the server never sends it.
  await page.reload();
  const chat = page.getByRole("log").getByText(question);
  await expect(chat).toBeVisible();
  await page.route(
    (url) => url.pathname === "/chat",
    () => {},
  );
  const rail = page.getByRole("complementary", { name: "Workspace" });
  await rail.getByRole("link", { name: "New chat" }).click();
  await expect(page.getByRole("heading", { name: "Ask about Brightwell", exact: true })).toBeVisible();
  await expect(page).toHaveURL(/\/chat$/);
  await page.goBack();
  await expect(page).toHaveURL(new RegExp(`${escape(chatPath)}$`));
  await expect(chat).toBeVisible();
  await expect(rail.getByRole("link", { name: question })).toHaveAttribute("aria-current", "page");
  await page.unrouteAll({ behavior: "ignoreErrors" });
});

test("Back and Forward each show their own chat when both were started in this tab, and so does Back from another page", async ({ page }) => {
  const first = "Who cleans the windows in the Lisbon office?";
  const second = "Who sorts the post in the Lisbon office?";
  const rail = page.getByRole("complementary", { name: "Workspace" });
  const showsOnly = async (question: string, path: string) => {
    await expect(page).toHaveURL(new RegExp(`${escape(path)}$`));
    await expect(page.getByRole("log").getByText(question)).toBeVisible();
    await expect(page.getByRole("log").getByText(question === first ? second : first)).toHaveCount(0);
    await expect(rail.getByRole("link", { name: question })).toHaveAttribute("aria-current", "page");
  };
  // Both asked on /chat, with no reload between: their history entries still hold the blank chat's page.
  await askOffScript(page, first);
  const firstPath = new URL(page.url()).pathname;
  await rail.getByRole("link", { name: "New chat" }).click();
  await expect(page.getByRole("heading", { name: "Ask about Brightwell", exact: true })).toBeVisible();
  await expect(page).toHaveURL(/\/chat$/);
  await page.getByRole("textbox", { name: "Question" }).fill(second);
  await page.getByRole("button", { name: "Send" }).click();
  await expect(page).toHaveURL(/\/chat\/[^/?]+$/);
  await expect(page.getByRole("log").getByText(NOT_ENOUGH_EVIDENCE)).toBeVisible(TURN_DONE);
  const secondPath = new URL(page.url()).pathname;

  await page.goBack();
  await showsOnly(first, firstPath);
  await page.goForward();
  await showsOnly(second, secondPath);
  await rail.getByRole("link", { name: "Library" }).click();
  await expect(page.getByRole("heading", { level: 1, name: "Library", exact: true })).toBeVisible();
  await page.goBack();
  await showsOnly(second, secondPath);
});

test("a long chat name fades out before its menu button, and a short one stays put", async ({ page }, info) => {
  const short = "Lisbon desks?";
  const long = "Which flight class can I book for the Lisbon office trip?";
  await askOffScript(page, short);
  const shortPath = new URL(page.url()).pathname;
  await askOffScript(page, long);
  const longPath = new URL(page.url()).pathname;
  const rail = page.getByRole("complementary", { name: "Workspace" });
  const field = page.getByRole("textbox", { name: "Question" });
  const linkTo = (path: string) => rail.locator(`a[href="${path}"]`);
  const rowOf = (path: string) => rail.getByRole("listitem").filter({ has: page.locator(`a[href="${path}"]`) });
  // Where the row's parts are. The name is cut at its box, and fades over the box's end padding.
  const measure = (path: string) =>
    rowOf(path).evaluate((row) => {
      const label = row.querySelector(".ub-row-label") as HTMLElement;
      const more = (row.querySelector("button") as HTMLElement).getBoundingClientRect();
      const text = document.createRange();
      text.selectNodeContents(label);
      const style = getComputedStyle(label);
      const link = (row.querySelector("a") as HTMLElement).getBoundingClientRect();
      const clip = (row.closest('[data-slot="scroll-area-viewport"]') as HTMLElement).getBoundingClientRect();
      const cut = label.getBoundingClientRect().right;
      return {
        height: row.getBoundingClientRect().height,
        rowEnd: row.getBoundingClientRect().right,
        nameStart: text.getBoundingClientRect().left,
        nameEnd: text.getBoundingClientRect().right,
        cut,
        fadeStart: cut - parseFloat(style.paddingRight),
        fades: style.maskImage.includes("linear-gradient") && style.textOverflow === "clip",
        dotEnd: row.querySelector("[data-answering]")?.getBoundingClientRect().right ?? null,
        button: more.width > 0 ? more.left : null,
        // What the list's scroll box leaves each side of the row, where its focus ring is drawn.
        ringRoom: Math.min(link.left - clip.left, clip.right - link.right),
        // A focused row is lifted, so a neighbour's fill can't paint over its ring.
        lift: getComputedStyle(row).zIndex,
        shadow: getComputedStyle(row.querySelector("a") as HTMLElement).boxShadow,
      };
    });
  const rest = async () => {
    await field.focus();
    await page.mouse.move(800, 300);
  };
  const states: Array<[string, (path: string) => Promise<void>]> = [
    ["hover", (path) => linkTo(path).hover()],
    ["focus", (path) => linkTo(path).focus()],
    [
      "menu open",
      async (path) => {
        await linkTo(path).hover();
        await rowOf(path).getByRole("button").click();
        await expect(page.getByRole("menu")).toBeVisible();
        await page.mouse.move(800, 300);
      },
    ],
  ];

  for (const theme of ["light", "dark"] as const) {
    await page.emulateMedia({ colorScheme: theme });
    for (const picked of [longPath, shortPath]) {
      await linkTo(picked).click();
      await expect(linkTo(picked)).toHaveAttribute("aria-current", "page");
      await expect(page).toHaveURL(new RegExp(`${escape(picked)}$`));
      await rest();
      const longAtRest = await measure(longPath);
      const shortAtRest = await measure(shortPath);
      expect(longAtRest.button).toBeNull();
      expect(longAtRest.cut).toBe(longAtRest.rowEnd);
      expect(longAtRest.nameEnd).toBeGreaterThan(longAtRest.cut);
      expect(longAtRest.fades).toBe(true);
      expect(shortAtRest.nameEnd).toBeLessThanOrEqual(shortAtRest.fadeStart);

      for (const [state, enter] of states) {
        await test.step(`${theme}, ${picked === longPath ? "picked" : "plain"} long row, ${state}`, async () => {
          await enter(longPath);
          const long = await measure(longPath);
          expect(long.button).not.toBeNull();
          expect(long.cut).toBeLessThanOrEqual(long.button!);
          expect(long.height).toBe(longAtRest.height);
          // The focus ring (2px of gap, 2px of ink) joins the picked row's edge.
          if (state === "focus") {
            expect(long.shadow).toContain("0px 0px 0px 4px");
            expect(long.ringRoom).toBeGreaterThanOrEqual(4);
            expect(long.lift).toBe("1");
            if (picked === longPath) expect(long.shadow).toContain(longAtRest.shadow);
          }
          await info.attach(`${theme} ${picked === longPath ? "picked" : "plain"} ${state}`, {
            body: await rail.getByRole("region", { name: "Chats" }).screenshot(),
            contentType: "image/png",
          });
          await page.keyboard.press("Escape");
          await rest();
          await enter(shortPath);
          const short = await measure(shortPath);
          expect(short.button).not.toBeNull();
          expect({ start: short.nameStart, end: short.nameEnd }).toEqual({ start: shortAtRest.nameStart, end: shortAtRest.nameEnd });
          expect(short.nameEnd).toBeLessThanOrEqual(short.fadeStart);
          await page.keyboard.press("Escape");
          await rest();
        });
      }
    }
  }

  // Answering, for as long as the server holds the turn: the name ends before the dot, and the dot before the button.
  await linkTo(longPath).click();
  await expect(page).toHaveURL(new RegExp(`${escape(longPath)}$`));
  await page.route(
    (url) => url.pathname.startsWith("/api/turns"),
    () => {},
  );
  await field.fill("And for the return flight?");
  await page.getByRole("button", { name: "Send" }).click();
  await expect(rail.getByRole("link", { name: new RegExp(`^${escape(long)} ?, answering$`) })).toBeVisible();
  await linkTo(longPath).hover();
  const answering = await measure(longPath);
  expect(answering.button).not.toBeNull();
  expect(answering.dotEnd!).toBeLessThanOrEqual(answering.button!);
  expect(answering.cut).toBeLessThan(answering.dotEnd!);
  await info.attach("answering hover", {
    body: await rail.getByRole("region", { name: "Chats" }).screenshot(),
    contentType: "image/png",
  });
  await page.unrouteAll({ behavior: "ignoreErrors" });
});

test("deleting a chat removes it from the rail at once, Undo brings it back, and the delete lands when the toast ends", async ({ page }) => {
  const question = "Who waters the plants in the Lisbon office?";
  await askOffScript(page, question);
  const chatPath = new URL(page.url()).pathname;
  const rail = page.getByRole("complementary", { name: "Workspace" });
  const row = rail.getByRole("link", { name: question });
  await expect(row).toHaveAttribute("aria-current", "page");

  await row.hover();
  await rail.getByRole("button", { name: `More for ${question}` }).click();
  await page.getByRole("menuitem", { name: "Delete" }).click();
  await expect(row).toHaveCount(0);
  await expect(page).toHaveURL(/\/chat$/);
  await expect(page.getByRole("heading", { name: "Ask about Brightwell", exact: true })).toBeVisible();

  // Undo puts it back; deleting again and dismissing the toast deletes it on the server.
  const toasts = page.getByRole("status").filter({ hasText: "Chat deleted." });
  await toasts.getByRole("button", { name: "Undo" }).click();
  await expect(row).toHaveCount(1);
  await row.hover();
  await rail.getByRole("button", { name: `More for ${question}` }).click();
  await page.getByRole("menuitem", { name: "Delete" }).click();
  await expect(row).toHaveCount(0);
  const deleted = page.waitForResponse((response) => response.request().method() === "DELETE");
  await toasts.getByRole("button", { name: "Dismiss" }).click();
  expect((await deleted).ok()).toBe(true);

  // Gone for good: the old address can't load it, and a fresh load doesn't bring it back to the rail.
  await page.goto(chatPath);
  await expect(page.getByRole("main").getByText(CHAT_UNAVAILABLE_MESSAGE)).toBeVisible();
  await expect(page.getByRole("log")).toHaveCount(0);
  await expect(rail.getByRole("link", { name: question })).toHaveCount(0);
});

test("closing the tab while Undo is still open deletes the chat", async ({ page, context }) => {
  const question = "Who polishes the brass on the front door?";
  await askOffScript(page, question);
  const chatPath = new URL(page.url()).pathname;
  const rail = page.getByRole("complementary", { name: "Workspace" });
  await rail.getByRole("link", { name: question }).hover();
  await rail.getByRole("button", { name: `More for ${question}` }).click();
  await page.getByRole("menuitem", { name: "Delete" }).click();
  await expect(page.getByRole("status").filter({ hasText: "Chat deleted." })).toBeVisible();

  const stored = async () => ((await (await context.request.get(`/api${chatPath.replace("/chat/", "/conversations/")}`)).json()) as { ok: boolean }).ok;
  // Still there: only the closing tab can delete it now.
  expect(await stored()).toBe(true);
  const closed = page.waitForEvent("close");
  // Closed as a person closes it, so the page hears about it.
  await page.close({ runBeforeUnload: true });
  await closed;
  await expect.poll(stored).toBe(false);
});

test("a chat can be deleted and brought back from the keyboard alone", async ({ page }) => {
  const question = "Who feeds the fish in the Porto office?";
  await askOffScript(page, question);
  const row = page.getByRole("complementary", { name: "Workspace" }).getByRole("link", { name: question });
  await row.focus();
  await page.keyboard.press("Tab");
  await expect(page.getByRole("button", { name: `More for ${question}` })).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(page.getByRole("menuitem", { name: "Rename" })).toBeFocused();
  await page.keyboard.press("ArrowDown");
  await expect(page.getByRole("menuitem", { name: "Delete" })).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(row).toHaveCount(0);
  await expect(page.getByRole("textbox", { name: "Question" })).toBeFocused();

  await page.keyboard.press("Control+z");
  await expect(row).toBeFocused();
  await expect(page.getByRole("log").getByText(NOT_ENOUGH_EVIDENCE)).toBeVisible();
});

test("deleting a chat opened by its address leaves Ctrl+Z working from the new chat's empty field", async ({ page }) => {
  const question = "Who repairs the clock in the Porto office?";
  await askOffScript(page, question);
  const chat = page.url();
  // The chat's own page, not the new chat it was asked in: deleting it mounts a new chat, which takes the focus.
  await page.reload();
  await expect(page.getByRole("log").getByText(NOT_ENOUGH_EVIDENCE)).toBeVisible();
  const row = page.getByRole("complementary", { name: "Workspace" }).getByRole("link", { name: question });
  await row.hover();
  await page.getByRole("button", { name: `More for ${question}` }).click();
  await page.getByRole("menuitem", { name: "Delete" }).click();
  await expect(row).toHaveCount(0);
  await expect(page.getByRole("textbox", { name: "Question" })).toBeFocused();

  await page.keyboard.press("Control+z");
  await expect(page).toHaveURL(chat);
  await expect(row).toBeFocused();
  await expect(page.getByRole("log").getByText(NOT_ENOUGH_EVIDENCE)).toBeVisible();
});

// Only a real server render shows it: the notice once crashed there while its component tests passed. The demo has no
// invites to check, so it says it couldn't; a dead link gets the same notice in other words.
test("an invite link that isn't open gets a notice and no form", async ({ page }) => {
  await page.goto("/invite/not-a-real-token");
  await expect(page.getByRole("heading", { level: 1, name: "We couldn't check this invite link" })).toBeVisible();
  await expect(page.getByRole("textbox")).toHaveCount(0);
});

test("Library finds a document by what's in it and opens it at that section", async ({ page }) => {
  await page.goto("/library");
  await page.getByRole("searchbox", { name: "Search documents" }).fill("work from home");
  const table = page.getByRole("table", { name: "Documents" });
  const title = titleOf("bw_hr_hybrid_and_remote_work_policy");
  const row = table.getByRole("button", { name: title, exact: true });
  await expect(table.getByRole("row").filter({ has: page.getByRole("cell") }).first()).toContainText(title);
  await expect(row).toHaveAccessibleDescription(/home/i);
  await expect(page.getByRole("button", { name: "Request this document" })).toHaveCount(0);
  await row.click();
  await expect(page.getByRole("complementary", { name: "Document" }).getByRole("heading", { level: 2, name: title })).toBeVisible();
});
