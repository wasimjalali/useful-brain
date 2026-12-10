// The visual and accessibility baseline (decision 0004): every screen at 1440px, light and dark, compared with the
// Linux baselines in visual.spec.ts-snapshots/, with an axe check on each. A change that's meant to show updates the
// baselines on purpose (the `update-baselines` CI dispatch, docs/ci.md), so the image diff shows in the PR.
// Tests run in file order on one worker: the screens first, on one shared demo visitor, then the chat flows, which
// add a conversation and activity, each on a visitor of its own.
import { expect, test, type Page } from "@playwright/test";

import {
  checkAxe,
  LIGHT_ONLY,
  settle,
  shoot,
  THEMES,
  VISITOR,
  type AxeCounts,
  type SettleOptions,
  type Theme,
} from "./support";

// The axe issues the app has today, per screen and theme: rule id -> flagged nodes. The suite fails on anything new
// and on anything fixed, so this list only shrinks, by deliberate edits. Never add to it to make a check pass.
// Recorded from the first CI run (2026-12-10). Where each comes from:
// - label-content-name-mismatch: a source chip's label ("Source 1: <document>, <section>") doesn't contain its
//   visible text (src/components/chat/answer/sources-row.tsx); on /open, the header's "Useful Brain, by Useful Build"
//   link (src/components/open/open-landing.tsx).
// - aria-required-children: the CSS-grid tables put a loading placeholder (Library's skeleton) or an expand button
//   (Activity) straight inside role="table" (src/ui/table.tsx consumers), seen on /design-check.
// - color-contrast: a hovered filter chip's count, 4.03:1 light and 4.16:1 dark. /design-check forces the hover fill
//   but not the count's step up (src/ui/filter-chip.tsx).
const KNOWN_AXE: Record<string, AxeCounts> = {
  "design-check-light": { "aria-required-children": 4, "color-contrast": 2, "label-content-name-mismatch": 4 },
  "open-light": { "label-content-name-mismatch": 1 },
  "chat-answer-light": { "label-content-name-mismatch": 2 },
  "evidence-light": { "label-content-name-mismatch": 2 },
  "chat-answer-dark": { "label-content-name-mismatch": 2 },
  "evidence-dark": { "label-content-name-mismatch": 2 },
};

type Screen = {
  name: string;
  path: string;
  /** Brings the screen to the state the shot shows, once the page has loaded. */
  ready: (page: Page) => Promise<void>;
  /** Shows loading placeholders on purpose. */
  showsSkeletons?: boolean;
};

const heading = (page: Page, name: string) => expect(page.getByRole("heading", { name, exact: true })).toBeVisible();

const SCREENS: Screen[] = [
  {
    name: "design-check",
    path: "/design-check",
    ready: (page) => heading(page, "Design check, light"),
    showsSkeletons: true,
  },
  { name: "open", path: "/open", ready: (page) => expect(page.getByRole("banner")).toBeVisible() },
  { name: "chat-empty", path: "/chat", ready: (page) => heading(page, "Ask about Northwind") },
  { name: "library", path: "/library", ready: (page) => heading(page, "Library") },
  {
    name: "search",
    path: "/chat",
    ready: async (page) => {
      await heading(page, "Ask about Northwind");
      await page.keyboard.press("ControlOrMeta+k");
      const search = page.getByRole("dialog", { name: "Search" });
      await search.getByRole("combobox").fill("parental leave");
      await expect(search.getByRole("option").first()).toBeVisible();
    },
  },
  {
    name: "settings",
    path: "/chat?settings=1",
    ready: async (page) => {
      const settings = page.getByRole("dialog", { name: "Settings" });
      await expect(settings).toBeVisible();
      await expect(settings.getByText("Loading settings")).toHaveCount(0);
    },
  },
  { name: "admin-overview", path: "/admin/overview", ready: (page) => heading(page, "Overview") },
  { name: "admin-sources", path: "/admin/sources", ready: (page) => heading(page, "Sources") },
  { name: "admin-people", path: "/admin/people", ready: (page) => heading(page, "People") },
  { name: "admin-evals", path: "/admin/evals", ready: (page) => heading(page, "Evals") },
  { name: "admin-activity", path: "/admin/activity", ready: (page) => heading(page, "Activity") },
];

async function check(page: Page, name: string, theme: Theme, options?: SettleOptions): Promise<void> {
  await settle(page, theme, options);
  await checkAxe(page, `${name}-${theme}`, KNOWN_AXE);
  await shoot(page, `${theme}-${name}`);
}

for (const theme of THEMES) {
  test.describe(`${theme} screens`, () => {
    test.use({ colorScheme: theme, storageState: VISITOR });
    for (const screen of SCREENS) {
      const lightOnly = LIGHT_ONLY.has(screen.path);
      if (lightOnly && theme === "dark") continue;
      test(`${theme} · ${screen.name}`, async ({ page }) => {
        await page.goto(screen.path);
        await screen.ready(page);
        await check(page, screen.name, theme, { lightOnly, noBusy: !screen.showsSkeletons });
      });
    }
  });
}

for (const theme of THEMES) {
  test.describe(`${theme} chat`, () => {
    // A visitor of its own (no stored session: the first visit signs one in), so both themes start from an empty rail.
    test.use({ colorScheme: theme, storageState: { cookies: [], origins: [] } });
    test(`${theme} · cited answer and evidence inspector`, async ({ page }) => {
      await page.goto("/chat");
      await heading(page, "Ask about Northwind");
      await page.getByRole("button", { name: /How much parental leave do I get/ }).click();
      await page.getByRole("button", { name: "Send" }).click();
      // Done: the answer's actions show and the composer is back to Send.
      await expect(page.getByRole("button", { name: "Copy" })).toBeVisible({ timeout: 30_000 });
      await expect(page.getByRole("button", { name: "Send" })).toBeVisible();
      await expect(page.getByRole("button", { name: "Citation 1" }).first()).toBeVisible();
      await check(page, "chat-answer", theme, { networkIdle: false });

      await page.getByRole("button", { name: "Evidence" }).click();
      await expect(page.getByRole("tab", { name: "Cited" })).toBeVisible();
      await check(page, "evidence", theme, { networkIdle: false });
    });
  });
}
