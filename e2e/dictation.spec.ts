// Dictation in the composer, on /design-check/dictation (a page only this suite's build has: the demo itself has no
// mic). The engine follows a script and the microphone is Chromium's fake one, so this is what a person presses, sees and
// gets, and how it moves. Two tests run the real parts on a page isolated as the chat is: the engine as far as the demo
// can (its worker and runtime start in the built app, and the model's files aren't there), and the recorder. Nothing here
// sends a question.
import { expect, test, type Page } from "@playwright/test";

import type { DictationScript } from "../src/components/chat/dictation/scripted-engine";

import { checkAxe, THEMES, VISITOR } from "./support";

test.use({
  storageState: VISITOR,
  permissions: ["microphone"],
  launchOptions: { args: ["--use-fake-device-for-media-stream", "--use-fake-ui-for-media-stream"] },
});

const TEXT = "What does section 7.3(b) of the data retention policy say?";

const form = (page: Page) => page.locator("[data-check] form");
const field = (page: Page) => page.getByRole("textbox", { name: "Question" });
const mic = (page: Page) => page.locator("[data-composer-mic]");
const button = (page: Page, name: string) => form(page).getByRole("button", { name, exact: true });
const timer = (page: Page) => form(page).getByRole("timer", { includeHidden: true });
const panel = (page: Page) => form(page).getByRole("group", { name: "Set up dictation" });
const boxHeight = (page: Page) => form(page).evaluate((el) => Math.round(el.getBoundingClientRect().height));

/** The page with every microphone it opens written down, and motion on unless `calm`. */
async function open(page: Page, script: DictationScript = {}, { query = "", calm = false } = {}): Promise<void> {
  await page.emulateMedia({ reducedMotion: calm ? "reduce" : "no-preference" });
  await page.addInitScript((given) => {
    window.__dictation = given;
    const streams: MediaStream[] = [];
    Object.assign(window, { micStreams: streams });
    const real = navigator.mediaDevices.getUserMedia.bind(navigator.mediaDevices);
    navigator.mediaDevices.getUserMedia = async (constraints) => {
      const stream = await real(constraints);
      streams.push(stream);
      return stream;
    };
  }, script);
  await page.goto(`/design-check/dictation${query}`);
  await expect(field(page)).toBeVisible();
}
/** Serves the check with the headers the chat's own page gets (src/proxy.ts): isolated, so the runtime has its threads. */
async function likeTheChat(page: Page): Promise<void> {
  const sent = (await page.request.get("/chat")).headers();
  const theirs = Object.fromEntries(["document-isolation-policy", "permissions-policy"].map((name) => [name, sent[name]]));
  expect(Object.values(theirs)).toEqual(["isolate-and-credentialless", expect.stringContaining("microphone=(self)")]);
  await page.route(/\/design-check\/dictation(\?|$)/, async (route) => {
    const response = await route.fetch();
    await route.fulfill({ response, headers: { ...response.headers(), ...theirs } });
  });
}
const microphoneOn = (page: Page) =>
  page.evaluate(() =>
    (window as unknown as { micStreams: MediaStream[] }).micStreams.some((stream) =>
      stream.getTracks().some((track) => track.readyState === "live"),
    ),
  );
async function dictate(page: Page): Promise<void> {
  await button(page, "Dictate").click();
  await expect(button(page, "Finish")).toBeVisible();
  await expect(timer(page)).toBeVisible();
}
/** Nothing moves any more: the composer has the height it stays at. */
const still = (page: Page) => expect(page.locator("[data-morphing], [data-mic-flying], [data-layered]")).toHaveCount(0);
const select = (page: Page, from: number, to: number) =>
  field(page).evaluate(
    (el, [a, b]) => {
      (el as HTMLTextAreaElement).focus();
      (el as HTMLTextAreaElement).setSelectionRange(a, b);
    },
    [from, to],
  );

test("a question is dictated into the empty pill, and Enter finishes without sending", async ({ page }) => {
  await open(page);
  await dictate(page);
  await expect(form(page)).toContainText("Listening. Enter to finish, Esc to cancel");
  expect(await boxHeight(page)).toBe(52);
  expect(await microphoneOn(page)).toBe(true);
  await page.keyboard.press("Enter");
  await expect(field(page)).toHaveValue(TEXT);
  await expect(field(page)).toBeFocused();
  expect(await microphoneOn(page)).toBe(false);
  await still(page);
  expect(await boxHeight(page)).toBe(52);
  await expect(page.locator("[data-sent] li")).toHaveCount(0);
});

test("Undo brings back what was heard, then the draft", async ({ page }) => {
  await open(page, { text: "The subprocesser register?" });
  await field(page).fill("Is it in");
  await dictate(page);
  await page.keyboard.press("Enter");
  await expect(field(page)).toHaveValue("Is it in the subprocessor register?");
  await still(page);
  await page.keyboard.press("ControlOrMeta+z");
  await expect(field(page)).toHaveValue("Is it in the subprocesser register?");
  await page.keyboard.press("ControlOrMeta+z");
  await expect(field(page)).toHaveValue("Is it in");
});

test("with a draft it opens the box, writes at the cursor, and Escape brings the draft back", async ({ page }) => {
  await open(page, { text: "The travel policy." });
  await field(page).fill("Compare the old plan and the new one");
  await select(page, 8, 20);
  await dictate(page);
  await expect(form(page)).toContainText("Enter to finish, Esc to cancel");
  await expect(form(page).locator(".dictation-selected")).toHaveText("the old plan");
  await expect(page.locator("[data-morphing]")).toHaveCount(0);
  expect(await boxHeight(page)).toBeGreaterThan(80);
  await page.keyboard.press("Escape");
  await still(page);
  await expect(field(page)).toHaveValue("Compare the old plan and the new one");
  await expect(field(page)).toBeFocused();
  expect(await field(page).evaluate((el) => [(el as HTMLTextAreaElement).selectionStart, (el as HTMLTextAreaElement).selectionEnd])).toEqual([8, 20]);
  expect(await microphoneOn(page)).toBe(false);
  expect(await boxHeight(page)).toBe(52);

  await dictate(page);
  await button(page, "Finish").click();
  await expect(field(page)).toHaveValue("Compare the travel policy and the new one");
});

test("the layer draws the draft exactly where the field does", async ({ page }) => {
  const draft = "Which teams own the incident response runbook, who reviews it each quarter, and where do the contacts for a P1 outage live once the on-call engineer has paged the duty manager?";
  await open(page, {}, { calm: true });
  await field(page).fill(draft);
  await dictate(page);
  const lines = await page.evaluate(() => {
    const area = document.querySelector<HTMLTextAreaElement>("#chat-question")!;
    const ink = document.querySelector<HTMLElement>(".dictation-ink")!;
    const at = (el: HTMLElement) => el.getBoundingClientRect();
    return {
      left: at(ink).left - at(area).left,
      top: at(ink).top - at(area).top,
      width: at(ink).width - area.clientWidth,
      // The trace may need one more line than the draft has.
      more: ink.offsetHeight - area.scrollHeight,
    };
  });
  expect(lines).toMatchObject({ left: 0, top: 0, width: 0 });
  expect([0, 24]).toContain(lines.more);
  await page.keyboard.press("Escape");
});

test("an answer that's running keeps its Stop, and the text waits for its turn", async ({ page }) => {
  await open(page, {}, { query: "?pending=1&scope=1" });
  await dictate(page);
  await button(page, "Stop").click();
  await expect(page.locator("[data-told]")).toHaveText("Stopped");
  await button(page, "Finish").click();
  await expect(field(page)).toHaveValue(TEXT);
  await expect(page.locator("[data-sent] li")).toHaveCount(0);
});

test("leaving the chat turns the microphone off", async ({ page }) => {
  await open(page);
  await dictate(page);
  await page.getByRole("button", { name: "Leave the chat" }).click();
  await expect(form(page)).toHaveCount(0);
  expect(await microphoneOn(page)).toBe(false);
});

test("the first time: one press sets it up, and they're talking", async ({ page }) => {
  await open(page, { model: "none", downloadMs: 800 });
  await button(page, "Dictate").click();
  await expect(panel(page)).toContainText("284 MB, one time. Your voice never leaves this computer.");
  await button(page, "Download and start").click();
  await expect(panel(page)).toContainText("Then just start talking");
  await expect(field(page)).toBeFocused();
  // The browser asked at the press. Until they talk, the microphone is off again.
  expect(await microphoneOn(page)).toBe(false);
  await expect(timer(page)).toBeVisible();
  await expect(panel(page)).toHaveCount(0);
  await expect(button(page, "Finish")).toBeFocused();
  await expect(form(page)).toContainText("Start talking.");
  await page.keyboard.press("Enter");
  await expect(field(page)).toHaveValue(TEXT);
});

test("typing while it downloads keeps the microphone off, and the mic says it's ready", async ({ page }) => {
  await open(page, { model: "none", downloadMs: 1500 });
  await button(page, "Dictate").click();
  await button(page, "Download and start").click();
  await expect(panel(page)).toContainText("Downloading dictation");
  await page.keyboard.type("What");
  await expect(panel(page)).toContainText("Keep typing");
  await expect(mic(page)).toHaveAttribute("data-armed");
  await expect(panel(page)).toHaveCount(0);
  expect(await microphoneOn(page)).toBe(false);
  await expect(field(page)).toHaveValue("What");
});

test("a click on what the empty pill says goes to the field", async ({ page }) => {
  await open(page, { model: "none", downloadMs: 300 });
  await button(page, "Dictate").click();
  await button(page, "Download and start").click();
  await expect(panel(page)).toContainText("Downloading dictation");
  // Outside the composer: they aren't waiting for it any more.
  await page.getByRole("heading", { name: "Dictation check" }).click();
  const words = form(page).getByText("Dictation is ready. Press the mic to talk");
  await expect(words).toBeVisible();
  await expect(field(page)).not.toBeFocused();
  const at = (await words.boundingBox())!;
  await page.mouse.click(at.x + at.width / 2, at.y + at.height / 2);
  await expect(field(page)).toBeFocused();
});

test("Tab never lands on the mic while the panel has it", async ({ page }) => {
  await open(page, { model: "none" });
  await button(page, "Dictate").click();
  await expect(button(page, "Download and start")).toBeFocused();
  await page.keyboard.press("Tab");
  await expect(field(page)).toBeFocused();
  await page.keyboard.press("Tab");
  await expect(page.getByRole("button", { name: "Leave the chat" })).toBeFocused();
  await button(page, "Not now").click();
  await page.keyboard.press("Tab");
  await expect(button(page, "Dictate")).toBeFocused();
});

test("a narrow composer keeps every control on it", async ({ page }) => {
  await page.setViewportSize({ width: 700, height: 700 });
  await open(page, { model: "none", downloadMs: 60_000 }, { calm: true });
  // As wide as the chat gets beside an open evidence panel.
  await page.locator("[data-check]").evaluate((el) => ((el as HTMLElement).style.maxWidth = "360px"));
  // Every box from one moment: read one call at a time, the panel can open between the form's box and a button's.
  const inside = async () => {
    const { box, shown } = await form(page)
      .getByRole("button")
      .evaluateAll((buttons) => {
        const rect = (el: Element) => el.getBoundingClientRect().toJSON() as DOMRect;
        return {
          box: rect(buttons[0]!.closest("form")!),
          shown: buttons.filter((el) => el.checkVisibility({ visibilityProperty: true })).map(rect).filter((at) => at.width && at.height),
        };
      });
    expect(shown.length).toBeGreaterThan(0);
    for (const at of shown) {
      expect(at.x).toBeGreaterThanOrEqual(box.x);
      expect(at.x + at.width).toBeLessThanOrEqual(box.x + box.width);
      expect(at.y + at.height).toBeLessThanOrEqual(box.y + box.height);
    }
  };
  await button(page, "Dictate").click();
  await expect(panel(page)).toBeVisible();
  await inside();
  await button(page, "Download and start").click();
  await expect(panel(page)).toContainText("Downloading");
  await inside();
});

test("the real engine's worker and runtime start in the built app, isolated and on several threads", async ({ page }) => {
  await likeTheChat(page);
  await open(page, {}, { query: "?engine=device" });
  expect(await page.evaluate(() => crossOriginIsolated)).toBe(true);
  // The worker asks for a model file only once the runtime has run a tiny model of its own (dictation.worker.ts).
  const modelFile = page.waitForResponse((response) => response.url().includes("/api/dictation/model/"));
  const starting = page.waitForEvent("worker");
  await button(page, "Dictate").click();
  const worker = await starting;
  // What the worker picks its threads by.
  expect(await worker.evaluate(() => crossOriginIsolated && navigator.hardwareConcurrency > 1)).toBe(true);
  await button(page, "Download and start").click();
  expect((await modelFile).status()).toBe(404);
  await expect(panel(page)).toContainText("The download stopped");
  await button(page, "Cancel").click();
  await expect(panel(page)).toHaveCount(0);
});

test("the app's recorder hears the microphone through its worklet, on a page isolated as the chat is", async ({ page }) => {
  await likeTheChat(page);
  await open(page, { recorder: true });
  expect(await page.evaluate(() => crossOriginIsolated)).toBe(true);
  await dictate(page);
  // Chromium's fake microphone beeps. The recorder hands over nothing for silence, and then there'd be no text.
  await expect(timer(page)).toHaveText("0:02");
  await page.keyboard.press("Enter");
  await expect(field(page)).toHaveValue(TEXT);
  expect(await microphoneOn(page)).toBe(false);
});

// ---------- how it moves ----------

type Spot = { x: number; y: number; size: number };
type Frame = { bar: Spot | null; disc: Spot | null; flight: Spot | null; send: Spot | null; text: number | null; value: string; focused: boolean };

/** Writes down where things are, frame by frame, from the box's bottom right corner. */
const watch = (page: Page) =>
  page.evaluate(() => {
    const frames: Frame[] = [];
    Object.assign(window, { frames });
    const look = () => {
      const box = document.querySelector<HTMLElement>("[data-check] [data-slot=input-group]")!;
      const edge = box.getBoundingClientRect();
      const spot = (selector: string): Spot | null => {
        const el = box.querySelector<HTMLElement>(selector);
        if (!el || getComputedStyle(el).opacity === "0") return null;
        const at = el.getBoundingClientRect();
        return { x: edge.right - at.x - at.width / 2, y: edge.bottom - at.y - at.height / 2, size: at.width };
      };
      const input = box.querySelector("textarea")!;
      frames.push({
        bar: spot("[data-composer-mic]"),
        disc: spot("[data-mic-disc]"),
        flight: spot("[data-mic-flight] .dictation-disc"),
        send: spot("button[type=submit]"),
        text: document.querySelector(".dictation-head[data-written]") ? input.getBoundingClientRect().top - edge.top : null,
        value: input.value,
        focused: document.activeElement === input,
      });
      requestAnimationFrame(look);
    };
    requestAnimationFrame(look);
  });
const seen = (page: Page) => page.evaluate(() => (window as unknown as { frames: Frame[] }).frames);

test("the mic is one object on its way up into the panel and back down", async ({ page }) => {
  await open(page, { model: "none", downloadMs: 300 });
  await watch(page);
  await button(page, "Dictate").click();
  await expect(panel(page)).toBeVisible();
  await expect(page.locator("[data-mic-flying]")).toHaveCount(0);
  const rising = await seen(page);
  await button(page, "Download and start").click();
  await expect(timer(page)).toBeVisible();
  await expect(page.locator("[data-mic-flying]")).toHaveCount(0);
  const all = await seen(page);
  for (const [frames, way] of [[rising, 1], [all.slice(rising.length), -1]] as const) {
    const flying = frames.filter((f) => f.flight);
    expect(flying.length).toBeGreaterThan(3);
    for (const f of flying) expect([f.bar, f.disc]).toEqual([null, null]);
    flying.reduce((a, b) => {
      expect(way * (b.flight!.x - a.flight!.x)).toBeGreaterThanOrEqual(-0.5);
      expect(way * (b.flight!.size - a.flight!.size)).toBeGreaterThanOrEqual(-0.5);
      return b;
    });
  }
  // Send never leaves its corner while the box grows and closes.
  for (const f of all) {
    expect(Math.abs(f.send!.x - 26)).toBeLessThan(1);
    expect(Math.abs(f.send!.y - 26)).toBeLessThan(1);
  }
});

test("a long text opens the box: the field has it all, with focus, before the first word shows", async ({ page }) => {
  const text = `${"Which teams own the incident response runbook, who reviews it each quarter and where is it kept? ".repeat(3)}Thanks.`;
  await open(page, { text });
  await dictate(page);
  await watch(page);
  await page.keyboard.press("Enter");
  await expect(field(page)).toHaveValue(text);
  await still(page);
  const frames = await seen(page);
  const writing = frames.filter((f) => f.text !== null);
  expect(writing.length).toBeGreaterThan(3);
  for (const f of writing) {
    expect(f.value).toBe(text);
    expect(f.focused).toBe(true);
    // The first line stays 14px under the box's top edge the whole way.
    expect(Math.abs(f.text! - 14)).toBeLessThan(1);
  }
  for (const f of frames) expect(Math.abs(f.send!.y - 26)).toBeLessThan(1);
});

// ---------- how it looks ----------

const PICTURES: Record<string, { script?: DictationScript; go: (page: Page) => Promise<void> }> = {
  mic: { go: async () => {} },
  recording: { script: { silent: true }, go: dictate },
  draft: {
    script: { silent: true },
    go: async (page) => {
      await field(page).fill("Compare the old plan and the new one");
      await select(page, 8, 20);
      await dictate(page);
    },
  },
  setup: {
    script: { model: "none" },
    go: async (page) => {
      await button(page, "Dictate").click();
      await expect(panel(page)).toBeVisible();
    },
  },
  stopped: {
    script: { model: "none", downloadMs: 200, stopAt: { share: 0.5, as: "failed" } },
    go: async (page) => {
      await button(page, "Dictate").click();
      await button(page, "Download and start").click();
      await expect(panel(page)).toContainText("50% is saved");
      // The water follows the bytes a little behind.
      await expect
        .poll(() => form(page).locator(".dictation-water").evaluate((el) => /px 29\.\d+px/.test((el as HTMLElement).style.clipPath) || /px 30\.\d+px/.test((el as HTMLElement).style.clipPath)))
        .toBe(true);
    },
  },
  blocked: {
    go: async (page) => {
      await page.evaluate(() => {
        navigator.mediaDevices.getUserMedia = () => Promise.reject(new DOMException("", "NotAllowedError"));
      });
      await button(page, "Dictate").click();
      await expect(form(page).getByRole("alert")).toBeVisible();
    },
  },
};

for (const theme of THEMES) {
  for (const [name, { script, go }] of Object.entries(PICTURES)) {
    test(`${theme} · dictation, ${name}`, async ({ page }) => {
      await open(page, script, { query: `?theme=${theme}`, calm: true });
      await page.evaluate(() => document.fonts.ready);
      await go(page);
      await page.mouse.move(0, 0);
      await checkAxe(page, `dictation-${name}-${theme}`, {});
      await expect
        .soft(page.locator("[data-check]"))
        .toHaveScreenshot(`${theme}-dictation-${name}.png`, { mask: [timer(page)] });
    });
  }
}
