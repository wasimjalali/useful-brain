import type { OperationsDatabase } from "../src/lib/store/conversations";
import { createFirstAdminInvite, InviteRequestError } from "../src/lib/store/invites";
import { createAdminResetLink } from "../src/lib/store/password-resets";

const USAGE = `Usage:
  npm run admin:link -- first <email> --url <https://your-app>   the first admin, on an install with none
  npm run admin:link -- reset <email> --url <https://your-app>   a new password for an admin who is locked out
It runs against production. Add --env staging for staging.`;

/** Never the demo: it has no passwords. */
const ENVIRONMENTS = ["production", "staging"] as const;
type Environment = (typeof ENVIRONMENTS)[number];

export type AdminLinkArgs = { kind: "first" | "reset"; email: string; origin: string; env: Environment };

/** The app's own address, or null when a link built on it couldn't work or would travel unencrypted. */
function appOrigin(raw: string | undefined): string | null {
  if (!raw || !URL.canParse(raw)) return null;
  const url = new URL(raw);
  return url.protocol === "https:" && url.href === `${url.origin}/` ? url.origin : null;
}

export function parseArgs(argv: string[]): AdminLinkArgs {
  const [kind, email, ...rest] = argv;
  const options = new Map<string, string | undefined>();
  for (let i = 0; i < rest.length; i += 2) {
    if ((rest[i] !== "--url" && rest[i] !== "--env") || options.has(rest[i])) {
      throw new Error(`Unknown or repeated option ${rest[i]}.\n${USAGE}`);
    }
    options.set(rest[i], rest[i + 1]);
  }
  if ((kind !== "first" && kind !== "reset") || !email || email.startsWith("--")) {
    throw new Error(USAGE);
  }
  const env = ENVIRONMENTS.find((name) => name === (options.has("--env") ? options.get("--env") : "production"));
  if (!env) {
    throw new Error(`--env is production or staging.\n${USAGE}`);
  }
  const origin = appOrigin(options.get("--url"));
  if (!origin) {
    throw new Error(`--url is the app's own https address with no path, such as https://brain.example.com.\n${USAGE}`);
  }
  return { kind, email, origin, env };
}

/** The link is a way into an admin's account, so it only ever goes to a terminal someone is looking at. */
export function assertPrivateTerminal({ ci, isTTY }: { ci: boolean; isTTY: boolean }): void {
  if (ci || !isTTY) {
    throw new Error("Run this in a terminal on your own machine, never in CI or into a file: it prints a link that opens an admin's account.");
  }
}

function literal(value: unknown): string {
  if (value === null) return "NULL";
  if (typeof value === "number" && Number.isSafeInteger(value)) return String(value);
  if (typeof value === "string" && !value.includes("\0")) return `'${value.replaceAll("'", "''")}'`;
  throw new Error("The script can only send text, whole numbers and NULL to the database.");
}

/** Wrangler takes SQL as text with no bound values, so each `?` becomes its value as a quoted SQL literal. */
function withValues(sql: string, values: unknown[]): string {
  const parts = sql.split("?");
  if (parts.length !== values.length + 1) {
    throw new Error("A statement's values don't match its placeholders.");
  }
  return parts.map((part, index) => (index === 0 ? part : `${literal(values[index - 1])}${part}`)).join("");
}

/** One result for each statement, as D1 answers. */
export type ExecuteSql = (statements: string[]) => Promise<Array<{ results?: unknown[]; meta?: { changes?: number } }>>;

type Statement = ReturnType<OperationsDatabase["prepare"]>;
type TextStatement = Statement & { text: () => string };

/** D1's own calls over `wrangler d1 execute`, so the script runs the same store code as the app. */
export function databaseOver(execute: ExecuteSql): OperationsDatabase {
  const statement = (sql: string, values: unknown[]): TextStatement => {
    const text = () => withValues(sql, values);
    const rows = async <T>() => ((await execute([text()]))[0]?.results ?? []) as T[];
    return {
      text,
      bind: (...bound) => statement(sql, bound),
      run: async () => (await execute([text()]))[0] ?? {},
      first: async <T>() => (await rows<T>())[0] ?? null,
      all: async <T>() => ({ results: await rows<T>() }),
    };
  };
  return {
    prepare: (sql) => statement(sql, []),
    batch: (statements) => execute(statements.map((item) => (item as TextStatement).text())),
  };
}

/** Makes the link and returns what to print. */
export async function makeAdminLink(db: OperationsDatabase, { kind, email, origin }: AdminLinkArgs, now = Date.now()): Promise<string> {
  const input = { email, requestId: `operator-${crypto.randomUUID()}` };
  const useReset = "If an admin can't get in, run this with reset and their email.";
  const link =
    kind === "first"
      ? await createFirstAdminInvite(db, input, now).catch((error: unknown) => {
          throw error instanceof InviteRequestError ? new Error(`${error.message} ${useReset}`) : error;
        })
      : await createAdminResetLink(db, input, now);
  if (!link) {
    throw new Error(
      kind === "first"
        ? `There's an admin already, and they can invite people in People. ${useReset}`
        : "No admin who can sign in has that email. Nothing was changed.",
    );
  }
  return [
    "",
    kind === "first" ? `The first admin's link, for ${email}:` : `A password reset link, for ${email}:`,
    "",
    `  ${origin}${link.url}`,
    "",
    `It works once, until ${new Date(link.expiresAt).toLocaleString()}. Give it only to them. Run this again for a new one, which replaces it.`,
  ].join("\n");
}
