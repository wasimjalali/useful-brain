// The composer's autosize, which needs real layout (jsdom has none): the field grows to 192px, then scrolls, shrinks
// when cleared, and is measured again when its column changes width. The composer is a 52px pill while the text
// fits on one line beside Send, and a box with Send below once it wraps. And the plus button's list of documents, by
// keyboard and by touch. Nothing here sends a question.
import { expect, test, type Locator, type Page } from "@playwright/test";

import { checkAxe, settle, THEMES, VISITOR } from "./support";

test.use({ storageState: VISITOR });

const LINE = 24;
const MAX = 192;

type Size = { height: number; content: number; overflowY: string; box: number };

/** The field's height, the height its text needs, its scroll mode and the height of the pill or box around it. */
const size = (field: Locator): Promise<Size> =>
  field.evaluate((el) => {
    const area = el as HTMLTextAreaElement;
    return {
      height: area.clientHeight,
      content: area.scrollHeight,
      overflowY: getComputedStyle(area).overflowY,
      box: area.closest("form")!.getBoundingClientRect().height,
    };
  });

async function openComposer(page: Page): Promise<Locator> {
  await page.goto("/chat");
  await expect(page.getByRole("heading", { name: "Ask about Brightwell", exact: true })).toBeVisible();
  const field = page.getByRole("textbox", { name: "Question" });
  await field.click();
  return field;
}

test("the composer grows to 192px, then scrolls, and shrinks when cleared", async ({ page }) => {
  const field = await openComposer(page);
  expect(await size(field)).toMatchObject({ height: LINE, box: 52 });

  await field.fill("one\ntwo\nthree");
  expect(await size(field)).toMatchObject({ height: 3 * LINE, content: 3 * LINE, overflowY: "hidden" });

  await field.fill(Array.from({ length: 12 }, (_, i) => `line ${i + 1}`).join("\n"));
  const full = await size(field);
  expect(full).toMatchObject({ height: MAX, overflowY: "auto" });
  expect(full.content).toBeGreaterThan(MAX);

  await field.fill("");
  expect(await size(field)).toMatchObject({ height: LINE, box: 52 });
});

test("typing across the wrap point never hides a line", async ({ page }) => {
  const field = await openComposer(page);
  const text =
    "Which teams own the incident response runbook, who reviews it each quarter, and where do the escalation " +
    "contacts for a P1 outage live once the on-call engineer has paged the duty manager and the vendor?";
  const hidden: string[] = [];
  for (const [i, char] of [...text].entries()) {
    await page.keyboard.type(char);
    const now = await size(field);
    if (now.content > now.height) hidden.push(`after ${i + 1} characters: ${now.content}px of text in ${now.height}px`);
  }
  expect(hidden).toEqual([]);
});

test("the composer is measured again when its column changes width", async ({ page }) => {
  const field = await openComposer(page);
  await field.fill("How many days of parental leave do new parents get this year?");
  expect(await size(field)).toMatchObject({ height: LINE, box: 52 });

  // The column narrows, as it does when the window shrinks or a panel opens beside it: the text now wraps.
  await field.evaluate((el) => {
    el.closest("form")!.parentElement!.style.width = "320px";
  });
  await expect.poll(async () => (await size(field)).height).toBeGreaterThan(LINE);
  const narrow = await size(field);
  expect(narrow.content).toBeLessThanOrEqual(narrow.height);

  // And back: one line again, in the pill.
  await field.evaluate((el) => {
    el.closest("form")!.parentElement!.style.width = "";
  });
  await expect.poll(() => size(field)).toMatchObject({ height: LINE, box: 52 });
});

const plus = (page: Page) => page.getByRole("button", { name: "Ask about a document" });
const picker = (page: Page) => page.getByRole("dialog", { name: "Ask about a document" });

/** Keeps a picture of the screen, without a baseline. */
async function keep(page: Page, name: string) {
  const path = test.info().outputPath(`${name}.png`);
  const body = await page.screenshot({ path, animations: "disabled", caret: "hide" });
  await test.info().attach(`${name}.png`, { body, contentType: "image/png" });
}

for (const theme of THEMES) {
  test.describe(`${theme} plus button`, () => {
    test.use({ colorScheme: theme });
    test("a document is picked by keyboard, and a second press or Escape closes the list", async ({ page }) => {
      const field = await openComposer(page);
      // At the left, before the text. Once the text wraps it's under it, in the same corner.
      const corner = () =>
        field.evaluate((el) => {
          const box = el.closest("[data-slot=input-group]")!.getBoundingClientRect();
          const button = document.querySelector("[data-composer-document]")!.getBoundingClientRect();
          const text = el.getBoundingClientRect();
          return {
            left: Math.round(button.left - box.left),
            bottom: Math.round(box.bottom - button.bottom),
            beside: button.right <= text.left,
            under: button.top >= text.bottom,
          };
        });
      expect(await corner()).toEqual({ left: 8, bottom: 8, beside: true, under: false });
      await field.fill("How much leave do new parents get? ".repeat(6));
      await expect.poll(corner).toEqual({ left: 8, bottom: 8, beside: false, under: true });
      await field.fill("");
      await page.keyboard.type("How much leave?");
      await page.keyboard.press("Tab");
      await expect(plus(page)).toBeFocused();
      await page.keyboard.press("Enter");
      const search = picker(page).getByRole("combobox");
      await expect(search).toBeFocused();
      await expect(picker(page).getByRole("option").first()).toBeVisible();
      await settle(page, theme);
      await checkAxe(page, `document-picker-${theme}`, {});
      await keep(page, `${theme}-document-picker`);
      await page.keyboard.press("Escape");
      await expect(picker(page)).toHaveCount(0);
      await expect(plus(page)).toBeFocused();

      await page.keyboard.press("Enter");
      await expect(search).toBeFocused();
      await page.keyboard.type("parental leave");
      await expect(picker(page).getByRole("option")).toHaveCount(1);
      await page.keyboard.press("Enter");
      await expect(field).toBeFocused();
      await expect(page.getByRole("group", { name: "Asking about Parental Leave Policy, for this question only" })).toBeVisible();
      // The caret is where it was.
      await page.keyboard.type(" And when?");
      await expect(field).toHaveValue("How much leave? And when?");
      await keep(page, `${theme}-document-picked`);
    });
  });
}

// A phone. Pictures only, no baselines.
for (const theme of THEMES) {
  test.describe(`${theme} phone`, () => {
    test.use({ colorScheme: theme, viewport: { width: 390, height: 844 }, hasTouch: true });
    test("the chip shows which document the chat is about, and its x takes a tap", async ({ page }) => {
      await page.goto("/chat?scope=bw_hr_parental_leave_policy");
      const chip = page.getByRole("group", { name: "Asking about Parental Leave Policy" });
      await expect(chip).toBeVisible();
      await settle(page, theme);
      const title = chip.locator(":scope > span").first();
      const drop = chip.getByRole("button", { name: "Ask about every document instead" });

      // The title has room for a word, shows all of itself and stays on the screen.
      const fit = () =>
        title.evaluate((el) => ({
          width: el.getBoundingClientRect().width,
          cut: el.scrollWidth > el.clientWidth || el.scrollHeight > el.clientHeight,
          pastStage: el.closest("form")!.getBoundingClientRect().right > el.closest("main")!.getBoundingClientRect().right,
          pastBox: el.parentElement!.getBoundingClientRect().right > el.closest("form")!.getBoundingClientRect().right,
        }));
      const shown = await fit();
      expect(shown).toMatchObject({ cut: false, pastStage: false, pastBox: false });
      expect(shown.width).toBeGreaterThanOrEqual(60);

      const path = test.info().outputPath(`${theme}-phone-chip.png`);
      const body = await page.screenshot({ path, animations: "disabled", caret: "hide" });
      await test.info().attach(`${theme}-phone-chip.png`, { body, contentType: "image/png" });

      // The heading's words fit whole, also a workspace name of 12 letters. No mid-word breaking while measuring.
      const heading = page.getByRole("heading", { level: 1 });
      const headingFits = () =>
        heading.evaluate((el: HTMLElement) => {
          el.style.overflowWrap = "normal";
          return el.scrollWidth <= el.clientWidth;
        });
      expect(await headingFits()).toBe(true);
      await heading.evaluate((el) => (el.textContent = "Ask about Northwestern"));
      expect(await headingFits()).toBe(true);

      // A name with nowhere to break wraps too.
      await title.evaluate((el) => el.append("x".repeat(120)));
      expect(await fit()).toMatchObject({ cut: false, pastStage: false, pastBox: false });
      // And keeps more than half the chip.
      expect((await fit()).width).toBeGreaterThan((await chip.boundingBox())!.width / 2);

      expect((await drop.boundingBox())!.width).toBeGreaterThanOrEqual(24);
      await drop.tap();
      await expect(chip).toHaveCount(0);
    });

    test("the plus button opens a sheet whose rows take a tap, and the picked document shows in the chip", async ({ page }) => {
      await page.goto("/chat");
      await expect(page.getByRole("heading", { name: "Ask about Brightwell", exact: true })).toBeVisible();
      // The target reaches past the drawn circle.
      const circle = (await plus(page).boundingBox())!;
      await page.touchscreen.tap(circle.x + circle.width / 2, circle.y - 3);
      const rows = picker(page).getByRole("option");
      await expect(rows.first()).toBeVisible();
      // The list first: the keyboard would cover half of it.
      await expect(picker(page).getByRole("combobox")).not.toBeFocused();
      await settle(page, theme);
      await checkAxe(page, `phone-document-picker-${theme}`, {});
      await keep(page, `${theme}-phone-document-picker`);
      const heights = await rows.evaluateAll((all) => all.map((row) => row.getBoundingClientRect().height));
      expect(Math.min(...heights)).toBeGreaterThanOrEqual(44);
      const close = (await picker(page).getByRole("button", { name: "Close" }).boundingBox())!;
      expect(Math.min(close.width, close.height)).toBeGreaterThanOrEqual(44);

      await picker(page).getByRole("combobox").fill("parental leave");
      await rows.first().tap();
      await expect(picker(page)).toHaveCount(0);
      await expect(page.getByRole("group", { name: "Asking about Parental Leave Policy" })).toBeVisible();
      await expect(page.getByRole("textbox", { name: "Question" })).toBeFocused();
      await keep(page, `${theme}-phone-document-picked`);
    });
  });
}
