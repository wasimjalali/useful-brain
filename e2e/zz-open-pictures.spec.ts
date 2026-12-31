// Takes the product pictures on /open (public/open). It only runs when CI rewrites the baselines, so a normal run
// skips it. To retake them:
//   gh workflow run CI --ref <branch> -f update-baselines=true
//   gh run download <run-id> -n e2e-baselines -D e2e/
//   cp e2e/open-pictures-snapshots/* public/open/
// Then look at every picture, and give open-landing.tsx any new size (open-landing.test.tsx fails until you do).
//
// The app uses the system font, which CI's Linux doesn't have, so only here the pages are drawn in Inter
// (fonts/, SIL Open Font License), which is close to San Francisco. The app ships no font for this.
// Last in the run (zz-): it asks questions, which would move the counts the admin screens show.
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

import { expect, test, type Locator, type Page } from "@playwright/test";

import { findStarter, fixShuffle, settle, THEMES, VISITOR, type Theme } from "./support";

const OUT = join(__dirname, "open-pictures-snapshots");
const FONT = "Capture Inter";
const FONT_FILE = join(__dirname, "fonts", "InterVariable.woff2");
/** The app's other faces, which it ships itself. */
const APP_FACES = /geist[ _]?mono|newsreader/i;
const QUALITY = 0.8;
const PARENTAL = "How much parental leave do I get, and when am I eligible?";
const TUITION = "Does Brightwell pay tuition for a master's degree?";

// Linux's font hinting snaps letters to whole pixels, which leaves uneven gaps inside words; a Mac doesn't.
test.use({ launchOptions: { args: ["--font-render-hinting=none"] } });

type Box = { x: number; y: number; width: number; height: number };

test.beforeEach(async ({ page }, testInfo) => {
  test.skip(testInfo.config.updateSnapshots !== "all", "Takes /open's pictures only when baselines are rewritten.");
  await fixShuffle(page);
});

/** Draws the page's system-font text in Inter. Rejects when the file doesn't load. */
async function drawInInter(page: Page): Promise<void> {
  await page.evaluate(
    async ([name, data]) => {
      const bytes = Uint8Array.from(atob(data), (c) => c.charCodeAt(0));
      const face = new FontFace(name, bytes, { weight: "100 900" });
      document.fonts.add(await face.load());
    },
    [FONT, readFileSync(FONT_FILE, "base64")] as const,
  );
  await page.addStyleTag({
    content: `:root, :host { --font-sans: "${FONT}" !important; --default-font-family: "${FONT}" !important; }
      html, body { font-family: "${FONT}" !important; }
      /* Inter runs wider than San Francisco. */
      body { letter-spacing: -0.016em; }
      /* The app asks for tabular figures. Inter's also widen the space, hyphen and other punctuation, which San
         Francisco's don't, so words would come out spaced apart. */
      * { font-variant-numeric: normal !important; }
      /* The pictures show the window as it opens, with no scroll thumb. */
      * { scrollbar-width: none !important; }
      /* The app's own overlay thumb fades on a timer, so it would land in some pictures and not others. */
      [data-slot="scroll-area-scrollbar"] { display: none !important; }`,
  });
  await page.evaluate(() => document.fonts.ready);
}

/** Fails unless every piece of text inside the picture is in Inter or one of the app's own fonts, and some is Inter. */
async function expectFont(page: Page, clip: Box): Promise<void> {
  const found = await page.evaluate(
    ([name, area, allowed]) => {
      const faces = new RegExp(allowed, "i");
      const loaded = [...document.fonts].some((f) => f.family.replace(/"/g, "") === name && f.status === "loaded");
      const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
      let inter = 0;
      const other: string[] = [];
      while (walker.nextNode()) {
        const node = walker.currentNode as Text;
        const parent = node.parentElement!;
        if (!node.data.trim() || !parent.checkVisibility({ visibilityProperty: true })) continue;
        const range = document.createRange();
        range.selectNodeContents(node);
        const inside = [...range.getClientRects()].some(
          (r) => r.right > area.x && r.left < area.x + area.width && r.bottom > area.y && r.top < area.y + area.height,
        );
        if (!inside) continue;
        const first = getComputedStyle(parent).fontFamily.split(",")[0].replace(/["']/g, "").trim();
        if (first === name) inter += 1;
        else if (!faces.test(first)) other.push(`${first}: ${node.data.slice(0, 40)}`);
      }
      return { loaded, inter, other };
    },
    [FONT, clip, APP_FACES.source] as const,
  );
  expect(found.other, "text not in Inter").toEqual([]);
  expect(found.loaded, "Inter loaded").toBe(true);
  expect(found.inter, "text in Inter").toBeGreaterThan(0);
}

/** Keeps only the picture: the browser adds a colour profile, which the page's size test doesn't read past. */
function plainWebp(file: Buffer): Buffer {
  for (let at = 12; at + 8 <= file.length; ) {
    const size = file.readUInt32LE(at + 4);
    const end = at + 8 + size + (size % 2);
    if (file.toString("latin1", at, at + 4) === "VP8 ") {
      const head = Buffer.from("RIFF....WEBP", "latin1");
      head.writeUInt32LE(end - at + 4, 4);
      return Buffer.concat([head, file.subarray(at, end)]);
    }
    at = end;
  }
  throw new Error("The browser's WebP has no lossy picture.");
}

/** Re-encodes a PNG shot as a lossy WebP in the browser, and saves it. */
async function save(page: Page, file: string, png: Buffer): Promise<void> {
  const webp = await page.evaluate(
    async ([data, quality]) => {
      const bytes = Uint8Array.from(atob(data), (c) => c.charCodeAt(0));
      const image = await createImageBitmap(new Blob([bytes], { type: "image/png" }));
      const canvas = new OffscreenCanvas(image.width, image.height);
      canvas.getContext("2d", { alpha: false })!.drawImage(image, 0, 0);
      const blob = await canvas.convertToBlob({ type: "image/webp", quality });
      let binary = "";
      for (const byte of new Uint8Array(await blob.arrayBuffer())) binary += String.fromCharCode(byte);
      return btoa(binary);
    },
    [png.toString("base64"), QUALITY] as const,
  );
  mkdirSync(OUT, { recursive: true });
  writeFileSync(join(OUT, file), plainWebp(Buffer.from(webp, "base64")));
}

/** Checks the font, then saves the part of the page inside `clip` under `file`. */
async function picture(page: Page, file: string, clip: Box): Promise<void> {
  const rounded = { x: clip.x, y: clip.y, width: Math.round(clip.width), height: Math.round(clip.height) };
  await expectFont(page, rounded);
  await save(page, file, await page.screenshot({ clip: rounded, animations: "disabled", caret: "hide" }));
  test.info().annotations.push({ type: "size", description: `${file}: ${rounded.width} x ${rounded.height}` });
  console.log(`picture ${file}: ${rounded.width} x ${rounded.height}`);
}

const box = async (locator: Locator): Promise<Box> => (await locator.boundingBox())!;

/** Leaves only this element on the page, at this width, so it's painted whole inside the viewport. */
async function alone(locator: Locator, width: number): Promise<void> {
  await locator.evaluate((el, w) => {
    const target = el as HTMLElement;
    target.style.width = `${w}px`;
    target.style.maxWidth = "none";
    for (let node: Element = el; node !== document.body; node = node.parentElement!) {
      for (const other of node.parentElement!.children) {
        if (other !== node && other instanceof HTMLElement) other.style.display = "none";
      }
    }
    window.scrollTo(0, 0);
  }, width);
}

async function ask(page: Page, send: () => Promise<void>, theme: Theme): Promise<void> {
  await page.goto("/chat");
  await expect(page.getByRole("heading", { name: "Ask about Brightwell" })).toBeVisible();
  await drawInInter(page);
  await send();
  await page.getByRole("button", { name: "Send", exact: true }).click();
  await expect(page.locator("[data-answering]")).toHaveCount(0, { timeout: 30_000 });
  await settle(page, theme, { networkIdle: false });
}

/**
 * For a picture cut from inside the chat panel: no rail, no panel edge, and the window sized so the panel is exactly
 * as wide as the picture. Returns the panel's left edge.
 */
async function panelOnly(page: Page, width: number): Promise<number> {
  await page.addStyleTag({
    content: ".ub-rail { display: none !important; } .ub-stage { border-color: transparent !important; box-shadow: none !important; }",
  });
  const stage = page.locator(".ub-stage");
  const around = page.viewportSize()!.width - (await box(stage)).width;
  await page.setViewportSize({ width: Math.round(width + around), height: 900 });
  const fitted = await box(stage);
  expect(Math.round(fitted.width), "the panel is as wide as the picture").toBe(width);
  return fitted.x;
}

async function askParental(page: Page, theme: Theme): Promise<void> {
  await ask(page, async () => (await findStarter(page, PARENTAL)).click(), theme);
  await expect(page.getByRole("button", { name: "Copy" })).toBeVisible({ timeout: 30_000 });
  // The demo runs no model, so its answer time would show a speed the product doesn't have. The time comes with the
  // stored turn, which loads after the answer.
  await expect(page.getByRole("log").getByRole("button", { name: /^Answered in/ })).toBeVisible();
  await page.evaluate(() => {
    for (const el of document.querySelectorAll<HTMLElement>('[role="log"] button')) {
      if (/^Answered in/.test(el.innerText)) el.style.visibility = "hidden";
    }
  });
}

test("the font check fails on the app's own font", async ({ page }) => {
  await page.goto("/open");
  await expect(expectFont(page, { x: 0, y: 0, width: 1280, height: 720 })).rejects.toThrow("text not in Inter");
});

for (const theme of THEMES) {
  test.describe(`${theme} pictures`, () => {
    test.use({ colorScheme: theme, storageState: VISITOR, deviceScaleFactor: 2 });

    test(`${theme} answer`, async ({ page }) => {
      await page.setViewportSize({ width: 1300, height: 760 });
      await askParental(page, theme);
      await page.getByRole("button", { name: /^Evidence/ }).click();
      await expect(page.getByRole("heading", { name: "Cited in this answer" })).toBeVisible();
      // The window at 1240 by 660 on open ground, so the panels' whole shadow shows. No rail.
      await page.addStyleTag({
        content:
          ".ub-shell { width: 1240px !important; height: 660px !important; min-height: 0 !important; overflow: visible !important; } .ub-rail { visibility: hidden; }",
      });
      await page.mouse.move(0, 0);
      const stage = await box(page.locator(".ub-stage"));
      const panel = await box(page.locator(".ub-panel"));
      expect(stage.height, "room for the shadow").toBe(640);
      const width = panel.x + panel.width - stage.x + 40;
      expect(width, "the two panels and their shadows").toBe(1022);
      await picture(page, `answer-${theme}.webp`, { x: stage.x - 20, y: stage.y - 1, width, height: 681 });
    });

    test(`${theme} answer on a phone`, async ({ page }) => {
      await page.setViewportSize({ width: 1300, height: 900 });
      await askParental(page, theme);
      const x = await panelOnly(page, 402);
      await page.getByRole("log").getByRole("button", { name: "Citation 1" }).first().hover();
      await expect(page.getByRole("dialog", { name: "Citation 1" })).toBeVisible();
      const bubble = await box(page.locator('[role="log"] [data-slot="bubble-content"]').first());
      await picture(page, `answer-phone-${theme}.webp`, { x, y: bubble.y - 20, width: 402, height: 565 });
    });

    for (const [name, width] of [["refusal", 700], ["refusal-phone", 438]] as const) {
      test(`${theme} ${name}`, async ({ page }) => {
        // Asked in a wide window, where the composer has room, then cut down to the picture's width.
        await page.setViewportSize({ width: 1300, height: 900 });
        await ask(page, () => page.getByRole("textbox", { name: "Question" }).fill(TUITION), theme);
        const request = page.getByRole("button", { name: /^Request (this|a missing) document$/ });
        const requested = page.getByRole("log").getByText("Requested", { exact: true });
        // The stored turn loads after the answer, bringing the time and whether this question is already requested.
        const searched = page.getByRole("log").getByText(/^Searched /);
        await expect(searched).toContainText(" · ");
        if (await request.isVisible()) await request.click();
        await expect(requested).toBeVisible();
        const x = await panelOnly(page, width);
        await searched.evaluate((el) => {
          for (const node of el.childNodes) if (/^ · /.test(node.textContent ?? "")) node.textContent = "";
        });
        await page.mouse.move(0, 0);
        const bubble = await box(page.locator('[role="log"] [data-slot="bubble-content"]').first());
        const note = await box(page.getByRole("log").getByText(/^An admin will see it/));
        const y = bubble.y - 24;
        await picture(page, `${name}-${theme}.webp`, { x, y, width, height: note.y + note.height + 20 - y });
      });
    }

    for (const [name, viewport, width] of [["to-fix", 1000, 660], ["to-fix-phone", 420, 366]] as const) {
      test(`${theme} ${name}`, async ({ page }) => {
        await page.setViewportSize({ width: viewport, height: 900 });
        await page.goto("/design-check");
        await drawInInter(page);
        await settle(page, "light", { lightOnly: true, noBusy: false });
        const section = page
          .locator(".dc-force")
          .nth(theme === "light" ? 0 : 1)
          .locator("section")
          .filter({ has: page.getByRole("heading", { name: "Admin to fix", exact: true }) });
        await alone(section, width);
        await section.evaluate((el) => ((el as HTMLElement).style.padding = "24px"));
        const rows = section.getByRole("list", { name: "To fix" }).first().getByRole("listitem");
        const first = await box(rows.nth(0));
        const third = await box(rows.nth(2));
        const y = first.y - 2;
        const x = (await box(section)).x;
        await picture(page, `${name}-${theme}.webp`, { x, y, width, height: third.y + third.height - 1 - y });
      });
    }

    for (const [name, viewport, width, below] of [["disagree", 900, 510, 12], ["disagree-phone", 420, 316, 13]] as const) {
      test(`${theme} ${name}`, async ({ page }) => {
        await page.setViewportSize({ width: viewport, height: 900 });
        await page.goto("/design-check");
        await drawInInter(page);
        await settle(page, "light", { lightOnly: true, noBusy: false });
        const second = page
          .locator(".dc-force")
          .nth(theme === "light" ? 0 : 1)
          .getByRole("region", { name: "Budget Policy 2027" });
        const dialog = second.locator('xpath=ancestor::div[contains(@class, "max-w-4xl")][1]');
        await alone(dialog, width);
        const top = await box(dialog);
        const quote = await box(second.locator("blockquote"));
        await picture(page, `${name}-${theme}.webp`, { ...top, width, height: quote.y + quote.height + below - top.y });
      });
    }

    for (const [name, width] of [["sources", 552], ["sources-phone", 440]] as const) {
      test(`${theme} ${name}`, async ({ page }) => {
        await page.setViewportSize({ width: 900, height: 900 });
        await page.goto("/design-check");
        await drawInInter(page);
        await settle(page, "light", { lightOnly: true, noBusy: false });
        const view = page
          .locator(".dc-force")
          .nth(theme === "light" ? 0 : 1)
          .getByText("Documents, up to date and a draft to promote", { exact: true })
          .locator("xpath=following-sibling::div");
        // The rows alone: they say where each one stands.
        await view.locator(".ub-set-pic").evaluate((el) => ((el as HTMLElement).style.display = "none"));
        await alone(view, width);
        await expect(view.getByText("A draft is ready to promote")).toBeInViewport();
        await picture(page, `${name}-${theme}.webp`, await box(view));
      });
    }
  });
}

test.describe("the shared link's picture", () => {
  test.use({ colorScheme: "light", viewport: { width: 1200, height: 630 } });

  test("share", async ({ page }) => {
    // The hero shows the answer picture just taken, not the committed one.
    await page.route("**/open/answer-light.webp", (route) =>
      route.fulfill({ path: join(OUT, "answer-light.webp"), contentType: "image/webp" }),
    );
    await page.goto("/open");
    await drawInInter(page);
    const hero = page.locator("main img:visible").first();
    await hero.scrollIntoViewIfNeeded();
    await expect.poll(() => hero.evaluate((el: HTMLImageElement) => el.complete && el.naturalWidth)).toBe(2044);
    // The hero without what only makes sense on the page: buttons and links.
    await page.addStyleTag({
      content: `header > a, main > section:first-child > :not(h1) { display: none !important; }
        main > section:first-child { padding-top: 32px !important; }
        main > section:nth-child(2) { padding-top: 48px !important; }`,
    });
    await page.evaluate(() => window.scrollTo(0, 0));
    await expectFont(page, { x: 0, y: 0, width: 1200, height: 630 });
    mkdirSync(OUT, { recursive: true });
    await page.screenshot({ path: join(OUT, "share.png"), animations: "disabled", scale: "css" });
  });
});
