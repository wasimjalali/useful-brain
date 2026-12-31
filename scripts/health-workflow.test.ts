// @vitest-environment node
// Runs the scripts of .github/workflows/health.yml as GitHub would, with curl, gh and sleep faked on the PATH.
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

const workflow = readFileSync(join(__dirname, "../.github/workflows/health.yml"), "utf8");
const today = new Date().toISOString().slice(0, 10);

/** The `run: |` block of the step with this name. */
function script(step: string): string {
  const block = workflow.split(`- name: ${step}\n`)[1].split("run: |\n")[1];
  return /^(?: {10}.*\n|\n)+/.exec(block)![0];
}

let dir: string;
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "health-"));
  mkdirSync(join(dir, "bin"));
  mkdirSync(join(dir, "answers"));
  fake("sleep", "exit 0");
  // Answers from answers/<host><path>: the status on the first line, the body after it. No file: nothing answers.
  fake(
    "curl",
    `for last; do case "$last" in https://*) url=$last ;; esac; done
case "$*" in *"--header @-"*) cat > "$ROOT/sent" ;; esac
echo "$url" >> "$ROOT/asked"
answer="$ROOT/answers/$(echo "\${url#https://}" | tr / _)"
[ -f "$answer" ] || { printf 000; exit 7; }
tail -n +2 "$answer" > body
head -n 1 "$answer" | tr -d '\\n'`,
  );
});
afterEach(() => rmSync(dir, { recursive: true, force: true }));

function fake(name: string, body: string): void {
  writeFileSync(join(dir, "bin", name), `#!/bin/bash\n${body}\n`, { mode: 0o755 });
}

function answer(url: string, [status, body]: readonly [number, string]): void {
  writeFileSync(join(dir, "answers", url.replaceAll("/", "_")), `${status}\n${body}`);
}

function run(step: string, env: Record<string, string> = {}) {
  const result = spawnSync("bash", ["-e", "-c", script(step)], {
    cwd: dir,
    encoding: "utf8",
    env: { PATH: `${join(dir, "bin")}:${process.env.PATH}`, ROOT: dir, NODE_ENV: "test", ...env },
  });
  return { status: result.status, output: result.stdout + result.stderr };
}

const STAGING = { HEALTH_CHECKS: "staging", STAGING_URL: "https://app.example/", PRODUCTION_URL: "", TOKEN: "t0ken" };
const problems = () => readFileSync(join(dir, "problems"), "utf8");

describe("Check", () => {
  it("finds nothing at a healthy address, and sends the token to the deep check", () => {
    answer("app.example/api/health", [200, "ok"]);
    answer("app.example/api/health/deep", [200, '{"ok":true,"codes":[]}']);
    expect(run("Check", STAGING)).toEqual({ status: 0, output: "staging: healthy\n" });
    expect(problems()).toBe("");
    expect(readFileSync(join(dir, "sent"), "utf8")).toBe("authorization: Bearer t0ken\n");
  });

  it.each([
    ["nothing answers", null, null, "APP_DOWN"],
    ["the app redirects", [301, ""], null, "APP_DOWN"],
    ["the token is refused", [200, "ok"], [404, "not found"], "CHECK_REFUSED"],
    ["the check crashes", [200, "ok"], [500, "secret stack trace"], "CHECK_FAILED"],
    ["a 503 isn't Brain's", [200, "ok"], [503, "<html>secret host</html>"], "CHECK_FAILED"],
    ["a 200 isn't Brain's", [200, "ok"], [200, "<html></html>"], "CHECK_FAILED"],
    ["an answer holds more than codes", [200, "ok"], [503, '{"ok":false,"codes":["3 secret files"]}'], "CHECK_FAILED"],
  ] as const)("prints one code when %s", (_name, plain, deep, code) => {
    if (plain) answer("app.example/api/health", plain);
    if (deep) answer("app.example/api/health/deep", deep);
    expect(run("Check", STAGING)).toEqual({ status: 0, output: `staging: ${code}\n` });
    expect(problems()).toBe(`${today} staging ${code}\n`);
  });

  it("asks three times before it believes a problem", () => {
    run("Check", STAGING);
    expect(readFileSync(join(dir, "asked"), "utf8").trim().split("\n")).toHaveLength(3);
  });

  it("checks each environment that's on, and names the one with the problems", () => {
    answer("app.example/api/health", [200, "ok"]);
    answer("app.example/api/health/deep", [503, '{"ok":false,"codes":["UPLOAD_STUCK","DRAFT_STUCK"]}']);
    const { output } = run("Check", { ...STAGING, HEALTH_CHECKS: "staging production" });
    expect(output).toBe("staging: UPLOAD_STUCK DRAFT_STUCK\nproduction: NOT_SET_UP\n");
    expect(problems()).toBe(`${today} staging UPLOAD_STUCK\n${today} staging DRAFT_STUCK\n${today} production NOT_SET_UP\n`);
  });

  it("lists a misspelled environment like any other problem, so it's reported once a day", () => {
    expect(run("Check", { ...STAGING, HEALTH_CHECKS: "prod" })).toEqual({ status: 0, output: "prod: NOT_SET_UP\n" });
    expect(problems()).toBe(`${today} prod NOT_SET_UP\n`);
  });
});

describe("Fail on a new problem", () => {
  const compare = (last: string, now: string) => {
    mkdirSync(join(dir, "last"), { recursive: true });
    writeFileSync(join(dir, "last/problems"), last);
    writeFileSync(join(dir, "problems"), now);
    return run("Fail on a new problem").status;
  };
  const line = (code: string, day = today) => `${day} staging ${code}\n`;

  it("fails for a problem the last run didn't have, and stays quiet about one it did", () => {
    expect(compare("", "")).toBe(0);
    expect(compare("", line("APP_DOWN"))).toBe(1);
    expect(compare(line("APP_DOWN"), line("APP_DOWN"))).toBe(0);
    expect(compare(line("APP_DOWN"), line("APP_DOWN") + line("SYNC_STUCK"))).toBe(1);
    expect(compare(line("APP_DOWN"), "")).toBe(0);
  });

  it("fails again for the same problem on a new day", () => {
    expect(compare(line("APP_DOWN", "2026-01-01"), line("APP_DOWN"))).toBe(1);
  });
});

describe("Read what the last run found", () => {
  it.each([
    ["the runs can't be listed", "exit 1"],
    ["there's no earlier run", "exit 0"],
    ["the last run left no list", '[ "$1 $2" = "run list" ] && echo 42 || exit 1'],
  ])("compares with an empty list when %s", (_name, gh) => {
    fake("gh", gh);
    expect(run("Read what the last run found", { EVENT: "schedule" }).status).toBe(0);
    expect(readFileSync(join(dir, "last/problems"), "utf8")).toBe("");
  });

  it("gives a scheduled run the last scheduled run's list, and a manual run none, so its green means healthy", () => {
    fake("gh", `[ "$1 $2" = "run list" ] && { case "$*" in *"--event schedule"*) echo 42 ;; esac; exit; }
mkdir -p last && echo "$3" > last/problems`);
    run("Read what the last run found", { EVENT: "workflow_dispatch" });
    expect(readFileSync(join(dir, "last/problems"), "utf8")).toBe("");
    run("Read what the last run found", { EVENT: "schedule" });
    expect(readFileSync(join(dir, "last/problems"), "utf8")).toBe("42\n");
  });
});

it("never names a GitHub Environment, which would wait for a reviewer and count as a deploy", () => {
  expect(workflow).not.toMatch(/^\s*environment:/m);
});
