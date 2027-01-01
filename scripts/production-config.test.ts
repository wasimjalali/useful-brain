// @vitest-environment node
import { generateKeyPairSync } from "node:crypto";
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

import { fillProduction, valueProblems } from "./production-config.mjs";

const pair = () => {
  const { privateKey, publicKey } = generateKeyPairSync("rsa", { modulusLength: 3072 });
  const { kty, n, e } = publicKey.export({ format: "jwk" });
  return { shared: JSON.stringify({ kty, n, e }), own: JSON.stringify(privateKey.export({ format: "jwk" })) };
};
const keys = pair();
const REQUIRED = {
  APP_URL: "https://brain.brightwell.example",
  TURNSTILE_SITE_KEY: "0x4MADEUPSITEKEY",
  TURNSTILE_SECRET_KEY: "made-up",
  HAS_OPENROUTER_API_KEY: "true",
};
const STORE = "0123456789abcdef0123456789abcdef";
const read = (file: string) => JSON.parse(readFileSync(file, "utf8"));
const committed = () => ({ web: read("wrangler.jsonc"), brain: read("workers/brain/wrangler.jsonc") });

describe("a company's values", () => {
  it("names every missing one at once", () => {
    const problems = valueProblems({}).join("\n");
    for (const name of Object.keys(REQUIRED)) expect(problems).toContain(name.replace(/^HAS_/, ""));
    // GitHub hands over an unset variable as an empty string.
    expect(valueProblems({ APP_URL: "", TURNSTILE_SITE_KEY: "", TURNSTILE_SECRET_KEY: "", HAS_OPENROUTER_API_KEY: "false", OAUTH_KV_ID: "" })).toHaveLength(4);
  });

  it("needs only the required ones", () => {
    expect(valueProblems(REQUIRED)).toEqual([]);
    expect(valueProblems({ ...REQUIRED, APP_URL: "https://brain.brightwell.example/" })).toEqual([]);
  });

  it.each([
    "brain.brightwell.example",
    "http://brain.brightwell.example",
    "https://brain.brightwell.example/chat",
    "https://brain.brightwell.example:8443",
    "https://useful-brain.brightwell.workers.dev",
    "https://localhost",
  ])("refuses %s as the app's address", (APP_URL) => {
    expect(valueProblems({ ...REQUIRED, APP_URL })).toEqual([expect.stringContaining("APP_URL must be")]);
  });

  it("refuses Cloudflare's test site keys, which let every bot through, and a store that isn't an id", () => {
    expect(valueProblems({ ...REQUIRED, TURNSTILE_SITE_KEY: "1x00000000000000000000AA" })).toHaveLength(1);
    expect(valueProblems({ ...REQUIRED, OAUTH_KV_ID: "useful-brain-connected-apps" })).toHaveLength(1);
  });

  it("takes both halves of one connector key pair or neither, and never repeats a key", () => {
    const check = (CONNECTOR_TOKEN_PUBLIC_KEY: string, CONNECTOR_TOKEN_PRIVATE_KEY: string) =>
      valueProblems({ ...REQUIRED, CONNECTOR_TOKEN_PUBLIC_KEY, CONNECTOR_TOKEN_PRIVATE_KEY });
    expect(check(keys.shared, keys.own)).toEqual([]);
    const refused = [check(keys.shared, ""), check("", keys.own), check(keys.own, keys.own), check(keys.shared, keys.shared), check(pair().shared, keys.own)];
    for (const problems of refused) {
      expect(problems).toHaveLength(1);
      expect(problems[0]).not.toContain(JSON.parse(keys.own).n);
    }
  });
});

describe("the filled configs", () => {
  it("puts the address, the sign-in guard and both options where the Workers read them", () => {
    const before = committed();
    const { web, brain } = fillProduction(before, { ...REQUIRED, CONNECTOR_TOKEN_PUBLIC_KEY: keys.shared, OAUTH_KV_ID: STORE });
    expect(web.env.production.routes).toEqual([{ pattern: "brain.brightwell.example", custom_domain: true }]);
    expect(web.env.production.vars).toEqual({
      ...before.web.env.production.vars,
      TURNSTILE_SITE_KEY: REQUIRED.TURNSTILE_SITE_KEY,
      TURNSTILE_HOSTNAMES: "brain.brightwell.example",
    });
    expect(brain.env.production.vars).toEqual({
      ...before.brain.env.production.vars,
      PUBLIC_ORIGIN: "https://brain.brightwell.example",
      CONNECTOR_TOKEN_PUBLIC_KEY: keys.shared,
    });
    expect(brain.env.production.kv_namespaces).toEqual([{ binding: "OAUTH_KV", id: STORE }]);
    // Nothing else moves, no other environment included.
    expect({ ...web.env, production: null }).toEqual({ ...before.web.env, production: null });
    expect({ ...brain.env, production: null }).toEqual({ ...before.brain.env, production: null });
    expect(JSON.stringify([web, brain])).not.toContain(REQUIRED.TURNSTILE_SECRET_KEY);
  });

  it("leaves GitHub sync and connected apps off without their values", () => {
    const { brain } = fillProduction(committed(), { ...REQUIRED, CONNECTOR_TOKEN_PUBLIC_KEY: "", OAUTH_KV_ID: "" });
    expect(brain.env.production.vars.CONNECTOR_TOKEN_PUBLIC_KEY).toBe("");
    expect(brain.env.production).not.toHaveProperty("kv_namespaces");
  });
});
