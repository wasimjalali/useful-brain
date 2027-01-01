// Chat, Library, search and Settings on a 390px phone (decision 0027), on the model-free demo stack: the rail opens as
// a sheet from the bar's menu button, and everything is reached by touch. Pictures in both themes, no baselines.
// Runs after visual.spec.ts by name and on a visitor of its own, since it adds a chat.
import { expect, test, type Locator, type Page } from "@playwright/test";

import { checkAxe, findStarter, settle, THEMES } from "./support";

test.use({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true, storageState: { cookies: [], origins: [] } });

const menuButton = (page: Page) => page.getByRole("button", { name: "Open menu" });
const menu = (page: Page) => page.getByRole("dialog", { name: "Menu" });

async function openMenu(page: Page) {
  await menuButton(page).tap();
  await expect(menu(page)).toBeVisible();
}

/** Nothing a person reads or taps is past the screen's edge, where the shell would cut it without a scrollbar. */
async function expectNothingCut(page: Page) {
  // Settings' strip of sections scrolls sideways; its own test reaches every one of them.
  const past = await page.evaluate(() =>
    [...document.querySelectorAll("button, a, input, textarea, h1, h2, h3, p, table, [data-slot=item]")]
      .filter((el) => el.checkVisibility() && !el.closest(".sr-only, [data-md-table], .ub-set-nav"))
      .filter((el) => {
        const { left, right, width } = el.getBoundingClientRect();
        return width > 0 && (left < 0 || right > window.innerWidth + 0.5);
      })
      .map((el) => `${el.tagName} ${el.getAttribute("aria-label") ?? el.textContent?.slice(0, 40)}`),
  );
  expect(past).toEqual([]);
  expect(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)).toBeLessThanOrEqual(0);
}

/** Checks the screen as it is and keeps its picture, light and dark. */
async function look(page: Page, name: string) {
  await expectNothingCut(page);
  for (const theme of THEMES) {
    await page.emulateMedia({ colorScheme: theme });
    // A finished turn keeps a request open, so the tests wait on each screen's own controls instead of the network.
    await settle(page, theme, { networkIdle: false });
    await checkAxe(page, `phone-${name}-${theme}`, {});
    const path = test.info().outputPath(`${theme}-phone-${name}.png`);
    const body = await page.screenshot({ path, animations: "disabled", caret: "hide" });
    await test.info().attach(`${theme}-phone-${name}.png`, { body, contentType: "image/png" });
  }
}

test("chat: a question is asked and its source read, and the menu holds every page and starts a new chat", async ({ page }) => {
  await page.goto("/chat");
  await expect(page.getByRole("heading", { name: "Ask about Brightwell", exact: true })).toBeVisible();
  const cutStarters = await page.locator(".ub-starter-in").evaluateAll((words) =>
    words.filter((el) => el.scrollHeight > el.clientHeight || el.scrollWidth > el.clientWidth).map((el) => el.textContent),
  );
  expect(cutStarters).toEqual([]);
  await look(page, "chat-empty");
  await (await findStarter(page, "How much parental leave do I get, and when am I eligible?")).tap();
  await page.getByRole("button", { name: "Send" }).tap();
  const thread = page.getByRole("log");
  await expect(thread.getByRole("button", { name: "Copy" })).toBeVisible({ timeout: 30_000 });
  // The stage has the whole width.
  expect((await page.getByRole("main").boundingBox())!.width).toBe(390);
  await look(page, "chat");

  await thread.getByRole("button", { name: "Citation 1" }).first().tap();
  // In a chat the reader is in the evidence sheet; the Library's own is named Document.
  const reader = page.getByRole("dialog", { name: "Evidence" });
  await expect(reader.getByRole("article", { name: "Parental Leave Policy" })).toBeVisible();
  await look(page, "reader");
  await reader.getByRole("button", { name: "Close document" }).tap();
  await expect(reader).toHaveCount(0);

  const bigEnough = async (control: Locator) => {
    const box = (await control.boundingBox())!;
    expect(Math.min(box.width, box.height), await control.evaluate((el) => el.outerHTML.slice(0, 120))).toBeGreaterThanOrEqual(44);
  };
  // Measured first: the open menu hides the page behind it, this button too, from a role locator.
  await bigEnough(menuButton(page));
  await openMenu(page);
  // The demo visitor is an admin: every page is in the menu, and each control is big enough for a finger.
  for (const name of ["New chat", "Library", "Overview", "To fix", "Sources", "People", "Evals", "Activity"]) {
    await expect(menu(page).getByRole("link", { name, exact: true })).toBeVisible();
  }
  await look(page, "menu");
  const controls = await menu(page).locator("a, button").all();
  expect(controls.length).toBeGreaterThan(8);
  for (const control of controls) await bigEnough(control);
  // Focus stays in the menu, all the way round.
  for (let press = 0; press <= controls.length; press += 1) {
    await page.keyboard.press("Tab");
    expect(await menu(page).evaluate((el) => el.contains(document.activeElement))).toBe(true);
  }
  // On short screens every control still takes a tap: the check scrolls to it and fails if anything covers it.
  for (const height of [664, 500]) {
    await page.setViewportSize({ width: 390, height });
    for (const control of controls) await control.tap({ trial: true });
    // Scrolled to either end, the two that stay in place are still on top.
    for (const end of [0, 9999]) {
      await menu(page).locator('[data-slot="sidebar-inner"]').evaluate((el, top) => el.scrollTo({ top }), end);
      for (const name of ["Close", /^Account menu/]) await menu(page).getByRole("button", { name }).tap({ trial: true });
    }
    await expect(menu(page).getByRole("button", { name: /^Account menu/ })).toBeInViewport({ ratio: 1 });
    await expect(menu(page).getByRole("button", { name: "Close" })).toBeInViewport({ ratio: 1 });
  }
  await look(page, "menu-short");
  await page.setViewportSize({ width: 390, height: 844 });

  await page.keyboard.press("Escape");
  await expect(menu(page)).toHaveCount(0);
  await expect(menuButton(page)).toBeFocused();

  await openMenu(page);
  await menu(page).getByRole("link", { name: "New chat" }).tap();
  await expect(menu(page)).toHaveCount(0);
  await expect(page.getByRole("heading", { name: "Ask about Brightwell", exact: true })).toBeVisible();

  // From 768px the rail is docked and there's no menu button.
  await page.setViewportSize({ width: 768, height: 844 });
  await expect(page.getByRole("complementary", { name: "Workspace" })).toBeVisible();
  await expect(menuButton(page)).toBeHidden();
});

test("Library: the menu goes there and closes, the list filters, and a row opens its document", async ({ page }) => {
  await page.goto("/chat");
  await openMenu(page);
  await menu(page).getByRole("link", { name: "Library", exact: true }).tap();
  await expect(menu(page)).toHaveCount(0);
  await expect(page.getByRole("heading", { name: "Library", exact: true })).toBeVisible();
  await look(page, "library");

  // A row found by what's inside its document says why on one line, cut to the screen's width.
  const search = page.getByRole("searchbox", { name: "Search documents" });
  await search.fill("work from home");
  const found = page.getByRole("button", { name: "Hybrid and Remote Work Policy", exact: true });
  await expect(found).toHaveAccessibleDescription(/home/i);
  const why = page.locator(`[id="${await found.getAttribute("aria-describedby")}"]`);
  const box = (await why.boundingBox())!;
  expect(box.x + box.width).toBeLessThanOrEqual(390);
  expect(box.height).toBeLessThanOrEqual(20);
  await look(page, "library-search");

  await search.fill("parental");
  await page.getByRole("button", { name: "Parental Leave Policy", exact: true }).tap();
  const reader = page.getByRole("dialog", { name: "Document" });
  await expect(reader.getByRole("heading", { level: 2, name: "Parental Leave Policy" })).toBeVisible();
  await expectNothingCut(page);
});

test("a refusal: its closest documents fit, and the requested question reads whole in Your requests", async ({ page }) => {
  const question = "Can I work from home on Fridays when the office is closed for a public holiday in another country?";
  await page.goto("/chat");
  await page.getByRole("textbox", { name: "Question" }).fill(question);
  await page.getByRole("button", { name: "Send" }).tap();
  const thread = page.getByRole("log");
  await expect(thread.getByRole("list", { name: "Closest documents" }).getByRole("button").first()).toBeVisible({ timeout: 30_000 });
  await look(page, "refusal");
  await thread.getByRole("button", { name: "Request a missing document" }).tap();
  await expect(thread.getByText("Requested", { exact: true })).toBeVisible();

  await openMenu(page);
  await menu(page).getByRole("link", { name: "Library", exact: true }).tap();
  await page.getByRole("tab", { name: /^Your requests/ }).tap();
  const asked = page.getByRole("list", { name: "Your requests" }).getByText(question, { exact: true });
  await expect(asked).toBeVisible();
  expect(await asked.evaluate((el) => el.scrollHeight > el.clientHeight && getComputedStyle(el).overflow === "hidden")).toBe(false);
  await look(page, "requests");
});

test("search: it opens from the menu, takes the whole width, and a tap opens a result", async ({ page }) => {
  await page.goto("/chat");
  await openMenu(page);
  await menu(page).getByRole("button", { name: "Search", exact: true }).tap();
  const search = page.getByRole("dialog", { name: "Search" });
  await expect(search.getByRole("combobox")).toBeFocused();
  // No key hints where there are no keys.
  await expect(search.getByRole("option", { name: "New chat" })).toBeVisible();
  await expect(search.locator("kbd").filter({ visible: true })).toHaveCount(0);
  await search.getByRole("combobox").fill("parental leave");
  const found = search.getByRole("option", { name: /Parental Leave Policy/ }).first();
  await expect(found).toBeVisible();
  await look(page, "search");

  await search.getByRole("button", { name: "Close search" }).tap();
  await expect(search).toHaveCount(0);
  await expect(menuButton(page)).toBeFocused();

  await openMenu(page);
  await menu(page).getByRole("button", { name: "Search", exact: true }).tap();
  await search.getByRole("combobox").fill("parental leave");
  await found.tap();
  await expect(page).toHaveURL(/[?&]doc=/);
  await expect(page.getByRole("dialog", { name: "Evidence" }).getByRole("article", { name: "Parental Leave Policy" })).toBeVisible();
});

test("Settings: it opens from the account menu, whose items are big enough for a finger, and every section reads in one column", async ({ page }) => {
  await page.goto("/chat");
  await openMenu(page);
  const row = menu(page).getByRole("button", { name: /^Account menu/ });
  await row.tap();
  const account = page.getByRole("menu", { name: /^Account menu/ });
  await expect(account).toBeVisible();
  await look(page, "account-menu");
  for (const item of await account.locator("[role^=menuitem]").all()) {
    const box = (await item.boundingBox())!;
    expect(Math.min(box.width, box.height), await item.innerText()).toBeGreaterThanOrEqual(44);
  }
  // Escape closes only the account menu.
  await page.keyboard.press("Escape");
  await expect(account).toHaveCount(0);
  await expect(menu(page)).toBeVisible();
  await expect(row).toBeFocused();
  await row.tap();
  await account.getByRole("menuitem", { name: "Settings" }).tap();
  await expect(menu(page)).toHaveCount(0);
  const settings = page.getByRole("dialog", { name: "Settings" });
  const nav = settings.getByRole("navigation", { name: "Settings sections" });
  const body = settings.locator("[data-settings-body]");
  const right = async (part: Locator) => {
    const box = (await part.boundingBox())!;
    return box.x + box.width;
  };
  const strip = (await nav.boundingBox())!;
  // An item crosses the fade at the strip's end, so it's plain that there's more.
  const crossing = await nav.getByRole("button").evaluateAll(
    (items, end) => items.filter((item) => item.getBoundingClientRect().left < end && item.getBoundingClientRect().right > end - 32).length,
    strip.x + strip.width,
  );
  expect(crossing).toBeGreaterThan(0);
  for (const name of ["Look", "Account", "Your apps", "Names", "Documents", "Features", "Keep chats", "Version"]) {
    const tab = nav.getByRole("button", { name });
    await tab.tap();
    await expect(settings.getByRole("heading", { name, exact: true })).toBeVisible();
    await expect(settings.getByText("Loading settings")).toHaveCount(0);
    expect((await tab.boundingBox())!.height).toBeGreaterThanOrEqual(44);
    // The strip brings the open section into sight, clear of the fade.
    await expect.poll(() => right(tab)).toBeLessThanOrEqual(strip.x + strip.width - 31);
    expect((await tab.boundingBox())!.x).toBeGreaterThanOrEqual(strip.x);
    // The strip sits over the section, which has the window's whole width and never scrolls sideways.
    expect((await body.boundingBox())!.width).toBe((await settings.boundingBox())!.width);
    expect(await body.evaluate((element) => element.scrollWidth <= element.clientWidth), name).toBe(true);
    // No row's text is squeezed to a few letters.
    const squeezed = await body.locator(".ub-set-row > div").evaluateAll((parts) =>
      parts.filter((part) => part.clientWidth < 120).map((part) => part.textContent),
    );
    expect(squeezed, name).toEqual([]);
    // A finger can hit every control. The picture of a theme is its radio, and a small control's touch area is its ::after.
    for (const control of await body.getByRole("button").or(body.getByRole("radio")).or(body.getByRole("switch")).all()) {
      const height = await control.evaluate((element) => {
        const { content, position, height: reach } = getComputedStyle(element, "::after");
        const drawn = element.getBoundingClientRect().height;
        return content !== "none" && position === "absolute" ? Math.max(drawn, parseFloat(reach)) : drawn;
      });
      expect(height, `${name}: ${await control.innerText()}`).toBeGreaterThanOrEqual(44);
    }
    await look(page, `settings-${name.toLowerCase().replace(" ", "-")}`);
  }
  // The narrowest phones: the themes and the times to keep chats still fit.
  await page.setViewportSize({ width: 320, height: 568 });
  for (const [name, choice] of [["Look", "Theme"], ["Keep chats", null]] as const) {
    await nav.getByRole("button", { name }).tap();
    if (choice) expect(await right(settings.getByRole("radiogroup", { name: choice }))).toBeLessThanOrEqual(await right(settings));
    expect(await body.evaluate((element) => element.scrollWidth <= element.clientWidth), name).toBe(true);
  }
  await look(page, "settings-narrow");
  await page.setViewportSize({ width: 390, height: 844 });

  await settings.getByRole("button", { name: "Close settings" }).tap();
  await expect(settings).toHaveCount(0);
  await expect(menuButton(page)).toBeFocused();
});
