// Signs in the demo visitor every screen shares, and checks the stack is the workspace, not the public landing:
// on the local stack (served on 127.0.0.1) a first page visit makes a demo admin (src/lib/demo/demo-sign-in.ts) and
// `/` goes on to Chat.
// One sign-in for the whole run keeps clear of the demo's 10-a-minute sign-in limit.
import { expect, test as setup } from "@playwright/test";

import { VISITOR } from "./support";

setup("a local visit signs in a demo visitor and lands in the workspace", async ({ page }) => {
  await page.goto("/");
  await expect(page).toHaveURL(/^http:\/\/localhost:8787\/chat$/);
  await expect(page.getByRole("textbox", { name: "Question" })).toBeVisible();
  await page.context().storageState({ path: VISITOR });
});
