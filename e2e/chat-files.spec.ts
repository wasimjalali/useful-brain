// A person's own file in a chat, on the real chat page. The demo has files switched off and nothing that reads one, so
// the page is told they're on, and what Brain would say about a file is a stand-in here. The questions and the company's
// answers are the demo's own.
import { expect, test, type Page } from "@playwright/test";

import { chatFileMessage } from "../src/lib/ingest/chat-file-rules";
import { checkAxe, settle, THEMES } from "./support";

const QUESTION = "How much parental leave do I get, and when am I eligible?";
const QUOTE = "Parents get 12 weeks of paid leave.";

type File = {
  id: string;
  name: string;
  state: "waiting" | "ready" | "failed";
  conversationId: string | null;
  failure: { reason: string; message: string } | null;
};
const UNREADABLE = { reason: "NO_TEXT", message: chatFileMessage("NO_TEXT") };
type Stand = {
  /** The chat's file, as Brain has it. */
  file: File | null;
  /** The file whose bytes have arrived. Only then is there a read to end: the page sends them just after its name. */
  reading: string | null;
  /** Lets the file that's being read end, readable or not. */
  finish: (how: "ready" | "unreadable") => void;
  asked: Array<Record<string, unknown>>;
  /** How often the page has read a stored chat whose answer quotes the file. */
  reread: number;
};

const shown = (file: File) => ({ ...file, size: 5, addedAt: 1, expiresAt: null });

/** Files in chats on, with a stand-in for the reader. */
async function filesOn(page: Page): Promise<Stand> {
  const stand: Stand = { file: null, reading: null, finish: () => {}, asked: [], reread: 0 };
  let made = 0;
  /** The answers that quote a file, with that file's id. */
  const quoting = new Map<string, string>();
  /** Done once the question on its way, if any, has tied its file to the chat. */
  let tied: Promise<void> = Promise.resolve();
  const quotesOf = (fileId: string) =>
    stand.file?.id === fileId ? { state: "quoted", name: stand.file.name, quotes: [QUOTE] } : { state: "deleted" };
  // The first page and what React reads beside it both say it. The plus button was drawn by the server.
  await page.route(/\/chat(\/[^/?]+)?(\?[^/]*)?$/, async (route) => {
    // The page reads the stored chat behind an answer: Brain keeps what the file said with it, which the demo can't.
    if (route.request().method() === "POST") {
      const response = await route.fetch();
      let body = await response.text();
      for (const [answer, fileId] of quoting) {
        const id = `"id":"${answer}"`;
        if (body.includes(id)) stand.reread += 1;
        body = body.replaceAll(id, `${id},"file":${JSON.stringify(quotesOf(fileId))}`);
      }
      return route.fulfill({ response, body });
    }
    if (route.request().resourceType() !== "document") return route.fallback();
    const response = await route.fetch();
    const body = (await response.text())
      .replace(/(chatFiles\\?":)false/g, "$1true")
      .replace('aria-haspopup="dialog" aria-label="Ask about a document"', 'aria-haspopup="menu" aria-label="Add a file or a document"');
    await route.fulfill({ response, body });
  });
  await page.route(/\/api\/chat-files(\/|\?|$)/, async (route) => {
    const request = route.request();
    const method = request.method();
    if (method === "POST") {
      const { name, conversationId } = request.postDataJSON() as Pick<File, "name" | "conversationId">;
      stand.file = { id: `cf-${++made}`, name, state: "waiting", conversationId, failure: null };
      return route.fulfill({ json: shown(stand.file) });
    }
    if (method === "PUT") {
      const how = await new Promise<"ready" | "unreadable">((resolve) => {
        stand.finish = resolve;
        stand.reading = stand.file!.name;
      });
      stand.reading = null;
      if (how === "ready") {
        stand.file = { ...stand.file!, state: "ready" };
        return route.fulfill({ json: shown(stand.file) });
      }
      stand.file = { ...stand.file!, state: "failed", failure: UNREADABLE };
      return route.fulfill({ status: 422, json: { code: "FILE_REFUSED", ...UNREADABLE } });
    }
    if (method === "DELETE") {
      stand.file = null;
      return route.fulfill({ json: { ok: true } });
    }
    const chat = new URL(request.url()).searchParams.get("conversationId");
    // Brain ties the file to the chat before it tells the page the chat's id. Here only the turn's result has that id.
    if (chat) {
      await tied;
      return route.fulfill({ json: { file: stand.file?.conversationId === chat ? shown(stand.file) : null } });
    }
    return stand.file ? route.fulfill({ json: shown(stand.file) }) : route.fulfill({ status: 404, json: { code: "NOT_FOUND" } });
  });
  await page.route("**/api/turns", async (route) => {
    const { chatFileId, ...question } = route.request().postDataJSON() as Record<string, unknown>;
    stand.asked.push({ ...question, chatFileId });
    let done = () => {};
    if (chatFileId) tied = new Promise((resolve) => (done = resolve));
    try {
      const response = await route.fetch({ postData: question });
      const result = (await response.json()) as { ok: boolean; data?: Record<string, unknown> };
      if (chatFileId && result.data) {
        // As in Brain, the file is that chat's from its first question on.
        stand.file!.conversationId = String(result.data.conversationId);
        quoting.set(String(result.data.assistantMessageId), stand.file!.id);
        result.data.file = quotesOf(stand.file!.id);
      }
      await route.fulfill({ response, json: result });
    } finally {
      done();
    }
  });
  return stand;
}

const chip = (page: Page, words: string) => page.getByRole("group", { name: `Your file in this chat: ${words}` });
const plus = (page: Page) => page.getByRole("button", { name: "Add a file or a document" });
const field = (page: Page) => page.getByRole("textbox", { name: "Question" });

/** Drops or pastes a file on the question field, as the browser would report it. */
const give = (page: Page, how: "drop" | "dragenter" | "paste", name: string) =>
  field(page).evaluate(
    (el, [how, name]) => {
      const data = new DataTransfer();
      data.items.add(new File(["hello"], name));
      const on = { bubbles: true, cancelable: true };
      el.dispatchEvent(how === "paste" ? new ClipboardEvent("paste", { ...on, clipboardData: data }) : new DragEvent(how, { ...on, dataTransfer: data }));
    },
    [how, name] as const,
  );

for (const theme of THEMES) {
  for (const [device, viewport] of [["desktop", { width: 1440, height: 900 }], ["phone", { width: 390, height: 844 }]] as const) {
    test.describe(`${theme} ${device}`, () => {
      // A visitor of its own, so the shared one's rail stays as the other specs left it.
      test.use({ colorScheme: theme, viewport, hasTouch: device === "phone", storageState: { cookies: [], origins: [] } });

      test("a file is attached, dropped and pasted, read, asked about, replaced and removed", async ({ page }) => {
        const look = async (name: string) => {
          await settle(page, theme, { networkIdle: false });
          await checkAxe(page, `chat-file-${name}-${device}-${theme}`, {});
          const path = test.info().outputPath(`${theme}-${device}-chat-file-${name}.png`);
          const body = await page.screenshot({ path, animations: "disabled", caret: "hide" });
          await test.info().attach(`${theme}-${device}-chat-file-${name}.png`, { body, contentType: "image/png" });
          // Nothing sticks out of the screen.
          expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
        };
        // On the narrowest phones nothing over or in the field is cut off or sticks out.
        const fitsAt320 = async () => {
          await page.setViewportSize({ width: 320, height: 700 });
          await settle(page, theme, { networkIdle: false });
          const cut = await page.locator("form:has([data-chat-file])").evaluate((form) => {
            const found = document.documentElement.scrollWidth > window.innerWidth ? ["the page scrolls sideways"] : [];
            for (const el of form.querySelectorAll("*")) {
              const { left, right, width, height } = el.getBoundingClientRect();
              // Words for a screen reader alone are a pixel big.
              if (width <= 1 || height <= 1) continue;
              const isCut = getComputedStyle(el).overflowX !== "visible" && el.scrollWidth > el.clientWidth + 1;
              if (isCut || left < 0 || right > window.innerWidth) found.push(`${el.tagName} "${el.textContent}" ${left}-${right}, ${el.scrollWidth} in ${el.clientWidth}`);
            }
            return found;
          });
          expect(cut).toEqual([]);
          await page.setViewportSize(viewport);
        };
        // Signs the visitor in.
        await page.goto("/chat");
        await expect(field(page)).toBeVisible();
        const stand = await filesOn(page);
        await page.reload();

        // The button: a menu of two, then the computer's own window.
        await plus(page).click();
        await expect(page.getByRole("menuitem")).toHaveCount(2);
        await look("menu");
        // By keyboard: down to the second, out with Escape, back in with Enter.
        await expect(page.getByRole("menuitem", { name: /^Attach a file/ })).toBeFocused();
        await page.keyboard.press("ArrowDown");
        await expect(page.getByRole("menuitem", { name: /^Ask about a document/ })).toBeFocused();
        await page.keyboard.press("Escape");
        await expect(page.getByRole("menu")).toHaveCount(0);
        await expect(plus(page)).toBeFocused();
        await page.keyboard.press("Enter");
        await expect(page.getByRole("menuitem", { name: /^Attach a file/ })).toBeFocused();
        const choosing = page.waitForEvent("filechooser");
        await page.getByRole("menuitem", { name: /^Attach a file/ }).click();
        await (await choosing).setFiles({ name: "contract.pdf", mimeType: "application/pdf", buffer: Buffer.from("hello") });
        await expect(chip(page, "contract.pdf, reading")).toBeVisible();
        await field(page).fill(QUESTION);
        await expect(page.getByRole("button", { name: "Send" })).toBeDisabled();
        await expect(page.getByText("Send waits until your file is read.").first()).toBeVisible();
        await look("reading");
        await expect.poll(() => stand.reading).toBe("contract.pdf");
        stand.finish("ready");
        await expect(chip(page, "contract.pdf, for this whole chat")).toBeVisible();
        await look("ready");

        // Asked: the file's words and the company's stand apart, and the file stays.
        await page.getByRole("button", { name: "Send" }).click();
        await expect(page.getByRole("button", { name: "Copy" })).toBeVisible({ timeout: 30_000 });
        // It's still there once the page has read the stored chat behind the answer.
        await expect.poll(() => stand.reread).toBeGreaterThan(0);
        const quotes = page.getByRole("region", { name: "Your file" });
        await expect(quotes).toContainText(QUOTE);
        expect(stand.asked).toEqual([expect.objectContaining({ question: QUESTION, chatFileId: "cf-1" })]);
        await expect(chip(page, "contract.pdf, for this whole chat")).toBeVisible();
        await quotes.scrollIntoViewIfNeeded();
        await look("answered");
        await expect(quotes).toContainText(QUOTE);

        // A document for the next question beside it.
        await plus(page).click();
        await page.getByRole("menuitem", { name: /^Ask about a document/ }).click();
        await page.getByRole("combobox").fill("parental leave");
        await page.getByRole("option").first().click();
        await expect(page.getByRole("group", { name: /^Asking about Parental Leave Policy/ })).toBeVisible();
        await look("both-chips");
        if (device === "phone") await fitsAt320();

        // A reload finds it again.
        await page.reload();
        await expect(chip(page, "contract.pdf, for this whole chat")).toBeVisible();

        // A second file, dropped: it asks first.
        await give(page, "dragenter", "offer.docx");
        await expect(page.getByText("Drop it to add it to this chat")).toBeVisible();
        await look("drop");
        await give(page, "drop", "offer.docx");
        await expect(page.getByText("Drop it to add it to this chat")).toHaveCount(0);
        await look("second");
        if (device === "phone") await fitsAt320();
        await page.getByRole("button", { name: "Replace file" }).click();
        await expect(chip(page, "offer.docx, reading")).toBeVisible();
        await expect.poll(() => stand.reading).toBe("offer.docx");
        stand.finish("ready");
        await expect(chip(page, "offer.docx, for this whole chat")).toBeVisible();

        await page.getByRole("button", { name: "Remove offer.docx" }).click();
        await expect(page.locator("[data-chat-file]")).toHaveCount(0);
        expect(stand.file).toBeNull();

        // A pasted screenshot that can't be read says why.
        await give(page, "paste", "screenshot.png");
        await expect(chip(page, "screenshot.png, reading")).toBeVisible();
        await expect.poll(() => stand.reading).toBe("screenshot.png");
        stand.finish("unreadable");
        await expect(chip(page, "screenshot.png, couldn't be read")).toBeVisible();
        await expect(page.getByText(UNREADABLE.message)).toBeVisible();
        await look("failed");
        // Brain keeps the reason, so a reload has it too.
        await page.reload();
        await expect(chip(page, "screenshot.png, couldn't be read")).toBeVisible();
        await expect(page.getByText(UNREADABLE.message)).toBeVisible();
      });
    });
  }
}

test.describe("files off, as on the demo", () => {
  test.use({ storageState: { cookies: [], origins: [] } });
  test("the page asks nothing about files, and the plus opens the document list at once", async ({ page }) => {
    const asked: string[] = [];
    page.on("request", (request) => {
      if (request.url().includes("/api/chat-files")) asked.push(request.url());
    });
    await page.goto("/chat");
    await page.getByRole("button", { name: "Ask about a document" }).click();
    await expect(page.getByRole("dialog", { name: "Ask about a document" })).toBeVisible();
    await expect(page.getByRole("menu")).toHaveCount(0);
    expect(asked).toEqual([]);
  });
});
