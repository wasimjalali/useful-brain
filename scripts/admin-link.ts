/**
 * Makes a one-time link for the first admin of an empty install, or for an admin who is locked out. It runs on the
 * company's own machine with Wrangler signed in to its Cloudflare account, and prints the link in that terminal only.
 * Only the link's hash is sent and stored. Steps: docs/runbooks/operations.md, "The first admin".
 *   npm run admin:link -- first ana@example.com --url https://brain.example.com
 *   npm run admin:link -- reset ana@example.com --url https://brain.example.com
 */
import { execFileSync } from "node:child_process";

import { assertPrivateTerminal, databaseOver, makeAdminLink, parseArgs, type AdminLinkArgs, type ExecuteSql } from "./admin-link-command";

/** Wrangler's own words for what went wrong. With --json they're on stdout, and the thrown message is the whole command. */
function wranglerProblem(error: unknown): string {
  const stdout = String((error as { stdout?: unknown }).stdout ?? "");
  try {
    const { error: problem } = JSON.parse(stdout) as { error?: { text?: string; notes?: Array<{ text?: string }> } };
    return [problem?.text, ...(problem?.notes ?? []).map((note) => note.text)].filter(Boolean).join(" ") || stdout;
  } catch {
    return stdout;
  }
}

function wranglerExecute(env: AdminLinkArgs["env"]): ExecuteSql {
  return async (statements) => {
    let output: string;
    try {
      output = execFileSync(
        "npx",
        [
          "wrangler", "d1", "execute", "OPERATIONS_DB", "--remote", "--env", env,
          "-c", "workers/brain/wrangler.jsonc", "--json", "--command", statements.join(";\n"),
        ],
        { encoding: "utf8", stdio: ["ignore", "pipe", "inherit"] },
      );
    } catch (error) {
      throw new Error(`Wrangler couldn't finish on the ${env} database, so there's no link to use. Run this again once it's sorted. ${wranglerProblem(error)}`);
    }
    return JSON.parse(output) as Awaited<ReturnType<ExecuteSql>>;
  };
}

async function main(): Promise<void> {
  const args = parseArgs(process.argv.slice(2));
  assertPrivateTerminal({ ci: Boolean(process.env.CI || process.env.GITHUB_ACTIONS), isTTY: process.stdout.isTTY === true });
  console.log(await makeAdminLink(databaseOver(wranglerExecute(args.env)), args));
}

main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : String(error));
  process.exit(1);
});
