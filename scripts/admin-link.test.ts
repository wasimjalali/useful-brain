// @vitest-environment node
import { describe, expect, it } from "vitest";

import { assertPrivateTerminal, databaseOver, parseArgs } from "./admin-link-command";

const URL_ARGS = ["--url", "https://brain.example.com"];

describe("admin:link arguments", () => {
  it("runs against production unless told staging", () => {
    expect(parseArgs(["first", "ana@example.com", ...URL_ARGS])).toEqual({
      kind: "first",
      email: "ana@example.com",
      origin: "https://brain.example.com",
      env: "production",
    });
    expect(parseArgs(["reset", "ana@example.com", "--env", "staging", "--url", "https://brain.example.com/"]).env).toBe("staging");
  });

  it.each([
    ["no command", []],
    ["an unknown command", ["make", "ana@example.com", ...URL_ARGS]],
    ["no email", ["first", ...URL_ARGS]],
    ["no address", ["first", "ana@example.com"]],
    ["an address without https", ["first", "ana@example.com", "--url", "http://brain.example.com"]],
    ["an address with a path", ["first", "ana@example.com", "--url", "https://brain.example.com/chat"]],
    ["the demo", ["first", "ana@example.com", "--env", "demo", ...URL_ARGS]],
    ["an empty environment", ["first", "ana@example.com", ...URL_ARGS, "--env"]],
    ["an unknown option", ["first", "ana@example.com", ...URL_ARGS, "--force", "yes"]],
  ])("refuses %s", (_case, argv) => {
    expect(() => parseArgs(argv)).toThrow("npm run admin:link");
  });
});

describe("where the link may be printed", () => {
  it("only a terminal outside CI", () => {
    expect(() => assertPrivateTerminal({ ci: false, isTTY: true })).not.toThrow();
    expect(() => assertPrivateTerminal({ ci: true, isTTY: true })).toThrow("never in CI");
    expect(() => assertPrivateTerminal({ ci: false, isTTY: false })).toThrow("never in CI");
  });
});

describe("the SQL text handed to Wrangler", () => {
  const sentBy = async (sql: string, ...values: unknown[]) => {
    const sent: string[] = [];
    const db = databaseOver(async (statements) => {
      sent.push(...statements);
      return [];
    });
    await db.batch([db.prepare(sql).bind(...values)]);
    return sent[0];
  };

  it("quotes every value, so an email can't end its own string", async () => {
    expect(await sentBy("SELECT ?, ?, ?", "x'; DROP TABLE roles; --", 5, null)).toBe("SELECT 'x''; DROP TABLE roles; --', 5, NULL");
    expect(await sentBy("SELECT ?, ?", "why?", "ok")).toBe("SELECT 'why?', 'ok'");
  });

  it("refuses a value it can't write and a value too many or too few", async () => {
    await expect(sentBy("SELECT ?", 1.5)).rejects.toThrow("only send text");
    await expect(sentBy("SELECT ?", undefined)).rejects.toThrow("only send text");
    await expect(sentBy("SELECT ?")).rejects.toThrow("don't match");
    await expect(sentBy("SELECT 1", 1)).rejects.toThrow("don't match");
  });
});
