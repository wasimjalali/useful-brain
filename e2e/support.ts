// Shared helpers for the UI suite. The axe filter and the readiness wait follow ui-base's regression suite
// (~/Developer/ui-base/registry/regression/e2e/ui), adapted to screens that need clicks to reach.
import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Locator, type Page } from "@playwright/test";
import type { NodeResult, Result } from "axe-core";

export const THEMES = ["light", "dark"] as const;
export type Theme = (typeof THEMES)[number];

/** The demo visitor the setup project signs in (gitignored, never uploaded). */
export const VISITOR = "playwright/.auth/visitor.json";

/** Pages that always render light (src/lib/theme-key.ts LIGHT_ONLY_PATHS): shot once, in light. */
export const LIGHT_ONLY = new Set(["/design-check"]);

/** Makes the app's shuffles deal the same questions on every run, for shots. Call it before the first visit. */
export async function fixShuffle(page: Page): Promise<void> {
  await page.addInitScript(() => {
    Math.random = () => 0;
  });
}

/** The starter question's button in a new chat, shuffling until it's offered: the demo's six show four at a time. */
export async function findStarter(page: Page, question: string): Promise<Locator> {
  const starters = page.getByRole("main").getByRole("listitem").getByRole("button");
  await expect(starters).toHaveCount(4);
  const starter = page.getByRole("main").getByRole("button", { name: question });
  // Six questions, none twice until all have shown: the second set always has the two the first one lacked.
  if ((await starter.count()) === 0) await page.getByRole("button", { name: "Shuffle", exact: true }).click();
  await expect(starter).toBeVisible();
  return starter;
}

/** How a screen settles; see settle. */
export type SettleOptions = {
  /** Always renders light (LIGHT_ONLY). */
  lightOnly?: boolean;
  /**
   * Wait for the network to go quiet. Off for chat: a finished turn keeps a request open, so the test waits on the
   * answer's own controls instead.
   */
  networkIdle?: boolean;
  /** Wait for loading placeholders to go. Off for /design-check, which shows the skeletons on purpose. */
  noBusy?: boolean;
};

/**
 * Waits until the screen has stopped changing: no requests in flight, no loading placeholders, fonts in, and the
 * theme the browser asked for on the root.
 */
export async function settle(
  page: Page,
  theme: Theme,
  { lightOnly = false, networkIdle = true, noBusy = true }: SettleOptions = {},
): Promise<void> {
  if (networkIdle) await page.waitForLoadState("networkidle");
  if (noBusy) await expect(page.locator('[aria-busy="true"], [data-slot="skeleton"]')).toHaveCount(0);
  await page.evaluate(() => document.fonts.ready);
  const root = page.locator("html");
  if (theme === "dark" && !lightOnly) {
    await expect(root).toHaveClass(/\bdark\b/);
  } else {
    await expect(root).not.toHaveClass(/\bdark\b/);
  }
}

// Text that changes from run to run or day to day: dates, weekdays, relative times, durations, clock times and ids.
// Each match is replaced with the same placeholder before a shot, so the layout around it stays the same too. Order
// matters: longer forms first.
const MONTH = "(?:Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sept?|Oct|Nov|Dec)"; // en-GB writes "Sept"
const WEEKDAY = "(?:Sun|Mon|Tue|Wed|Thu|Fri|Sat)";
const DYNAMIC_TEXT: RegExp[] = [
  // The demo visitor's address, random on each stack.
  /visitor-[0-9a-f]+@demo\.invalid/g,
  /\b[a-z]{1,4}-[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}\b/gi, // prefixed UUID ids (g-…, c-…)
  /\b[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}\b/gi, // UUIDs
  /\bg-[0-9a-f]{8}\b/gi, // short generation ids (src/lib/labels.ts)
  /\b\d{4}-\d{2}-\d{2}(?:[T ][\d:.]+Z?)?\b/g, // ISO dates and times
  new RegExp(String.raw`\b\d{1,2}(?: ${MONTH})? to \d{1,2} ${MONTH}(?: \d{4})?\b`, "g"), // ranges: 4 to 10 Dec 2026
  new RegExp(String.raw`\b(?:${WEEKDAY} )?\d{1,2} ${MONTH}(?: \d{4})?\b`, "g"), // dates: 10 Dec 2026, Tue 15 Dec
  new RegExp(`^${WEEKDAY}$`, "g"), // chart axis weekdays
  /\b(?:just now|\d+ min ago|\d+ h ago|\d+ (?:second|minute|hour|day)s? ago)\b/gi, // relative times
  /\b\d{1,2}:\d{2}(?::\d{2})?(?: ?[ap]m)?\b/gi, // clock times
  /\b\d+(?:\.\d+)? (?:ms|s)\b/g, // durations: 1.4 s
];
export const MASK_PLACEHOLDER = "••••";

/** Masks dynamic text in place. Run after the axe check, which should see the real page. */
export async function maskDynamicText(page: Page): Promise<number> {
  return page.evaluate(
    ([patterns, placeholder]) => {
      const regexes = patterns.map(([source, flags]) => new RegExp(source, flags));
      const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
      const nodes: Text[] = [];
      while (walker.nextNode()) nodes.push(walker.currentNode as Text);
      let masked = 0;
      for (const node of nodes) {
        const next = regexes.reduce((text, re) => text.replace(re, placeholder), node.data);
        if (next !== node.data) {
          node.data = next;
          node.parentElement?.setAttribute("data-e2e-masked", "");
          masked += 1;
        }
      }
      return masked;
    },
    [DYNAMIC_TEXT.map((re) => [re.source, re.flags] as const), MASK_PLACEHOLDER] as const,
  );
}

/**
 * Masks dynamic text, compares the full page with its baseline (soft, so the rest of the test still runs), and keeps
 * this run's image in the results and the report, so CI uploads every screen, passing or not.
 */
export async function shoot(page: Page, name: string): Promise<void> {
  await maskDynamicText(page);
  await expect.soft(page).toHaveScreenshot(`${name}.png`, { fullPage: true });
  // The file feeds the e2e-screenshots artifact; the body goes into the HTML report.
  const path = test.info().outputPath(`${name}.png`);
  const body = await page.screenshot({ path, fullPage: true, animations: "disabled", caret: "hide" });
  await test.info().attach(`${name}.png`, { body, contentType: "image/png" });
}

// An axe rule skipped on nodes inside `selector` (el.closest(selector)), only while the `when` element is on the page
// if it names one, and only when every node axe blames for it matches `related` if it names one. The rule still runs
// everywhere else. `why` says where the issue comes from. Same shape as ui-base's Exclusion.
export type Exclusion = { rule: string; selector: string; why: string; when?: string; related?: string };

// Library behaviour, from ui-base's suite. Nothing app-specific goes here: the app's own issues are the known list.
const EXCLUDED: Exclusion[] = [
  // An open Radix Select sets aria-hidden on the rest of the page and traps focus in its list, so the hidden controls
  // can't be reached, but axe still counts them as focusable. Radix behaviour, and only while a select list is open.
  { rule: "aria-hidden-focus", selector: "[data-aria-hidden]", when: '[data-slot="select-content"]', why: "Radix hides the page while a select list is open" },
  // cmdk renders CommandSeparator (role=separator) inside its role=listbox, which axe doesn't allow there. Skipped only
  // when separators are the sole children axe objects to; a missing option or any other stray child still fails.
  { rule: "aria-required-children", selector: "[cmdk-list]", related: '[role="separator"]', why: "cmdk puts its separator inside the listbox" },
];

// The nodes a failed check points at (for aria-required-children, the children that aren't allowed).
const relatedTargets = (n: NodeResult) =>
  [...n.any, ...n.all, ...n.none].flatMap((c) => c.relatedNodes ?? []).map((r) => String(r.target[0]));

async function remaining(page: Page, v: Result): Promise<NodeResult[]> {
  const rules: Exclusion[] = [];
  for (const x of EXCLUDED.filter((x) => x.rule === v.id)) {
    if (!x.when || (await page.locator(x.when).count())) rules.push(x);
  }
  if (!rules.length) return v.nodes;
  const keep = await Promise.all(
    v.nodes.map((n) =>
      page.evaluate(
        ([target, related, rules]) => {
          const el = document.querySelector(target);
          if (!el) return true;
          const relatedMatch = (sel: string | null) =>
            !sel || (related.length > 0 && related.every((t) => document.querySelector(t)?.matches(sel)));
          return !rules.some((r) => el.closest(r.selector) && relatedMatch(r.related));
        },
        [String(n.target[0]), relatedTargets(n), rules.map((x) => ({ selector: x.selector, related: x.related ?? null }))] as const,
      ),
    ),
  );
  return v.nodes.filter((_, i) => keep[i]);
}

/** Violations per rule id: the number of nodes axe flags. */
export type AxeCounts = Record<string, number>;

/**
 * axe (WCAG 2.1 A and AA) on the page as it is now, held to the screen's entry in the known list: a new rule, more
 * nodes or fewer nodes all fail, so the list can only shrink, one deliberate edit at a time. Soft, so the screenshot
 * still runs.
 */
export async function checkAxe(page: Page, key: string, known: Record<string, AxeCounts>): Promise<void> {
  const { violations } = await new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"]).analyze();
  const found = (await Promise.all(violations.map(async (v) => ({ ...v, nodes: await remaining(page, v) })))).filter(
    (v) => v.nodes.length,
  );
  const counts: AxeCounts = Object.fromEntries(
    found.map((v) => [v.id, v.nodes.length] as const).sort(([a], [b]) => a.localeCompare(b)),
  );
  const detail = found
    .map(
      (v) =>
        `${v.id} (${v.impact}): ${v.help}\n` +
        v.nodes
          .map((n) => `  ${n.target.join(" ")}  ${n.failureSummary?.split("\n").slice(1, 2).join("") ?? ""}\n    ${n.html.slice(0, 300)}`)
          .join("\n"),
    )
    .join("\n");
  const message =
    `axe on ${key} doesn't match the known list. Fix new issues; when one is fixed, lower or remove its entry.\n` +
    `Entry for this run: ${JSON.stringify(key)}: ${JSON.stringify(counts)},\n${detail}`;
  expect.soft(counts, message).toEqual(known[key] ?? {});
}
