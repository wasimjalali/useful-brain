import { defineConfig, devices } from "@playwright/test";

// The UI suite (e2e/): every screen, light and dark, at one desktop width, with an axe check on each
// (decision 0004). It boots the public demo's model-free stack on 127.0.0.1 (scripts/e2e-stack.sh), so it needs no
// secrets and makes no paid calls.
//   npm run test:e2e           compare with the committed baselines
//   npm run test:e2e:update    rewrite them (Linux only: CI's e2e job, `update-baselines` dispatch)
// Approach from ui-base's regression suite (~/Developer/ui-base/registry/regression): Desktop Chrome, a fixed pixel
// budget per shot, animations off, baselines named per OS. One worker in a fixed order: the screens share one
// stack, and the chat flows (which add activity) run after the admin screens.
const port = 8787;
// wrangler dev listens on 127.0.0.1 but hands the Worker `localhost` as the host, so the demo sign-in redirects
// there: the suite uses the same name, so its session cookie stays on one host.
const baseURL = `http://localhost:${port}`;
const out = "test-results";

export default defineConfig({
  testDir: "./e2e",
  timeout: 60_000,
  retries: 0,
  forbidOnly: Boolean(process.env.CI),
  fullyParallel: false,
  workers: 1,
  outputDir: `${out}/e2e`,
  reporter: [["list"], ["html", { outputFolder: "playwright-report", open: "never" }]],
  // CI never writes a missing baseline: a new screen's first image comes from the update-baselines run.
  updateSnapshots: process.env.CI ? "none" : "missing",
  // Font rendering differs by OS, so each baseline ends in its platform. Only Linux baselines are committed
  // (pr-gates refuses macOS and Windows ones).
  snapshotPathTemplate: "{testDir}/{testFilePath}-snapshots/{arg}-{platform}{ext}",
  // A shot fails past 100 changed pixels, a fixed count, so one missing icon fails even on a tall full-page shot.
  expect: {
    timeout: 15_000,
    toHaveScreenshot: { animations: "disabled", caret: "hide", maxDiffPixels: 100 },
  },
  use: {
    ...devices["Desktop Chrome"],
    baseURL,
    viewport: { width: 1440, height: 900 },
    reducedMotion: "reduce",
    locale: "en-US",
    timezoneId: "UTC",
    screenshot: "only-on-failure",
    trace: "retain-on-failure",
  },
  projects: [
    // Signs in one demo visitor and checks a 127.0.0.1 visit lands in the workspace, not /open.
    { name: "session", testMatch: /demo-session\.setup\.ts/ },
    { name: "desktop", testMatch: /\.spec\.ts/, dependencies: ["session"] },
  ],
  webServer: {
    command: "bash scripts/e2e-stack.sh",
    // Brain's health through the web Worker: up only once both Workers serve.
    url: `${baseURL}/api/health`,
    reuseExistingServer: false,
    timeout: 600_000,
    stdout: "pipe",
    stderr: "pipe",
  },
});
