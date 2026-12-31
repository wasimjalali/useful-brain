// The visual and accessibility baseline (decision 0004): every screen at 1440px, light and dark, compared with the
// Linux baselines in visual.spec.ts-snapshots/, with an axe check on each. A change that's meant to show updates the
// baselines on purpose (the `update-baselines` CI dispatch, docs/ci.md), so the image diff shows in the PR.
// Tests run in file order on one worker: the screens first, on one shared demo visitor, then the chat flows, which
// add a conversation and activity, each on a visitor of its own.
import { expect, test, type Page } from "@playwright/test";

import {
  checkAxe,
  findStarter,
  fixShuffle,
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
// Recorded from the first CI run (2026-12-10). None left: the hovered filter chip's count now keeps 5:1.
const KNOWN_AXE: Record<string, AxeCounts> = {};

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
  { name: "chat-empty", path: "/chat", ready: (page) => heading(page, "Ask about Brightwell") },
  { name: "library", path: "/library", ready: (page) => heading(page, "Library") },
  {
    // A row found by what's inside its document says why.
    name: "library-search",
    path: "/library",
    ready: async (page) => {
      await page.getByRole("searchbox", { name: "Search documents" }).fill("work from home");
      await expect(page.getByRole("button", { name: "Hybrid and Remote Work Policy", exact: true })).toBeVisible();
    },
  },
  {
    name: "library-reader",
    path: "/library?doc=bw_hr_parental_leave_policy",
    ready: (page) =>
      expect(page.getByRole("complementary", { name: "Document" }).getByRole("heading", { level: 2 })).toBeVisible(),
  },
  {
    name: "chat-scoped",
    path: "/chat?scope=bw_hr_parental_leave_policy",
    ready: (page) => expect(page.getByRole("group", { name: /^Asking about / })).toContainText("Parental Leave Policy"),
  },
  {
    name: "search",
    path: "/chat",
    ready: async (page) => {
      await heading(page, "Ask about Brightwell");
      await page.keyboard.press("ControlOrMeta+k");
      const search = page.getByRole("dialog", { name: "Search" });
      await search.getByRole("combobox").fill("parental leave");
      await expect(search.getByRole("option").first()).toBeVisible();
    },
  },
  {
    name: "account-menu",
    path: "/chat",
    ready: async (page) => {
      await heading(page, "Ask about Brightwell");
      await page.getByRole("button", { name: /^Account menu/ }).click();
      await expect(page.getByRole("menu", { name: /^Account menu/ })).toBeVisible();
      await page.mouse.move(0, 0);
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
  {
    name: "settings-workspace",
    path: "/chat?settings=1",
    ready: async (page) => {
      const settings = page.getByRole("dialog", { name: "Settings" });
      await settings.getByRole("button", { name: "Workspace" }).click();
      await expect(settings.getByText("Features", { exact: true })).toBeVisible();
    },
  },
  { name: "admin-overview", path: "/admin/overview", ready: (page) => heading(page, "Overview") },
  { name: "admin-to-fix", path: "/admin/to-fix", ready: (page) => heading(page, "To fix") },
  { name: "admin-sources", path: "/admin/sources", ready: (page) => heading(page, "Sources") },
  {
    // The reader docked beside Sources: the table keeps its titles and gives up its secondary columns.
    name: "admin-sources-reader",
    path: "/admin/sources",
    ready: async (page) => {
      await heading(page, "Sources");
      await page.getByRole("table", { name: "Documents" }).getByRole("button", { name: "Parental Leave Policy", exact: true }).click();
      const reader = page.getByRole("complementary", { name: "Document" });
      await expect(reader.getByRole("heading", { level: 2, name: "Parental Leave Policy" })).toBeVisible();
      await page.mouse.move(0, 0);
    },
  },
  { name: "admin-people", path: "/admin/people", ready: (page) => heading(page, "People") },
  { name: "admin-evals", path: "/admin/evals", ready: (page) => heading(page, "Evals") },
  { name: "admin-activity", path: "/admin/activity", ready: (page) => heading(page, "Activity") },
];

test.beforeEach(({ page }) => fixShuffle(page));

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

test("a small table in an answer lines up with the words, a wide one takes the whole 720px column", async ({ page }) => {
  // One gallery column at this width, so an answer has the 720px it has in the chat.
  await page.setViewportSize({ width: 1000, height: 900 });
  await page.goto("/design-check");
  const width = async (header: string) => {
    const table = page.locator("[data-look=answer] [data-md-table]").filter({ hasText: header }).first();
    return Math.round((await table.boundingBox())?.width ?? 0);
  };
  await expect.poll(() => width("USD")).toBe(512);
  await expect.poll(() => width("Renewal notice")).toBe(720);
});

for (const theme of THEMES) {
  test.describe(`${theme} chat`, () => {
    // A visitor of its own (no stored session: the first visit signs one in), so both themes start from an empty rail.
    test.use({ colorScheme: theme, storageState: { cookies: [], origins: [] } });
    test(`${theme} · cited answer and evidence inspector`, async ({ page }) => {
      await page.goto("/chat");
      await heading(page, "Ask about Brightwell");
      await (await findStarter(page, "How much parental leave do I get, and when am I eligible?")).click();
      await page.getByRole("button", { name: "Send" }).click();
      // Done: the answer's actions show and the composer is back to Send.
      await expect(page.getByRole("button", { name: "Copy" })).toBeVisible({ timeout: 30_000 });
      await expect(page.getByRole("button", { name: "Send" })).toBeVisible();
      await expect(page.getByRole("button", { name: "Citation 1" }).first()).toBeVisible();
      await expect(page.locator("[data-answering]")).toHaveCount(0);
      await check(page, "chat-answer", theme, { networkIdle: false });

      // The quote card a citation opens under the pointer.
      const quote = page.getByRole("dialog", { name: "Citation 1" });
      await page.getByRole("log").getByRole("button", { name: "Citation 1" }).first().hover();
      await expect(quote).toBeVisible();
      await check(page, "quote-card", theme, { networkIdle: false });
      await page.mouse.move(0, 0);
      await expect(quote).toHaveCount(0);

      await page.getByRole("button", { name: /^Evidence/ }).click();
      await expect(page.getByRole("heading", { name: "Cited in this answer" })).toBeVisible();
      await check(page, "evidence", theme, { networkIdle: false });

      // The reader beside the chat, then expanded over it.
      await page.getByRole("log").getByRole("button", { name: "Citation 1" }).first().click();
      const reader = page.getByRole("complementary", { name: "Document" });
      await expect(reader.getByRole("group", { name: "Citations" })).toBeVisible();
      await page.mouse.move(0, 0);
      await check(page, "reader", theme, { networkIdle: false });
      await reader.getByRole("button", { name: "Expand" }).click();
      await expect(reader.getByRole("complementary", { name: "About this document" })).toBeVisible();
      await check(page, "reader-expanded", theme, { networkIdle: false });

      // A refusal, with the closest documents above its next steps.
      await page.goto("/chat");
      await page.getByRole("textbox", { name: "Question" }).fill("Can I work from home on Fridays?");
      await page.getByRole("button", { name: "Send" }).click();
      await expect(page.getByRole("list", { name: "Closest documents" }).getByRole("button")).toHaveCount(3, { timeout: 30_000 });
      await check(page, "chat-refusal", theme, { networkIdle: false });
    });
  });
}
