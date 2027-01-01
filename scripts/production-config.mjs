// Fills the generic `production` block of the three Wrangler configs with a company's own values (decision 0030). CI runs
// it in its own checkout, before the preflight, so every later step reads one complete config, as staging's does. The
// result is never committed: a company's values live in its GitHub Environment `production`, listed in docs/install.md.
//   APP_URL=... TURNSTILE_SITE_KEY=... node scripts/production-config.mjs
//
// It checks every value first and names all that are missing or wrong at once. It never prints a value.
import { readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { validatePrivateJwk, validatePublicJwk } from "../src/lib/connectors/token-envelope.ts";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const WEB = "wrangler.jsonc";
const BRAIN = "workers/brain/wrangler.jsonc";

/** The app's address, or null when it isn't a bare https address a Worker can have as its custom domain. */
function appAddress(raw) {
  if (!URL.canParse(raw)) return null;
  const url = new URL(raw);
  const bare = url.href === `${url.origin}/` && url.protocol === "https:" && url.port === "";
  const ownDomain = url.hostname.includes(".") && !/(^|\.)(workers\.dev|localhost|local)$/.test(url.hostname);
  return bare && ownDomain ? url : null;
}

/** What's wrong with the connector key pair, or null. Both halves or neither: one alone takes tokens nobody can open. */
function keyPairProblem(publicKey, privateKey) {
  if (!publicKey && !privateKey) return null;
  if (!privateKey) return "CONNECTOR_TOKEN_PUBLIC_KEY is set but the CONNECTOR_TOKEN_PRIVATE_KEY secret isn't. GitHub sync needs both, or neither.";
  if (!publicKey) return "The CONNECTOR_TOKEN_PRIVATE_KEY secret is set but the CONNECTOR_TOKEN_PUBLIC_KEY variable isn't. GitHub sync needs both, or neither.";
  let ours, theirs;
  try {
    ours = validatePublicJwk(publicKey);
  } catch {
    return "CONNECTOR_TOKEN_PUBLIC_KEY isn't an RSA public key of 3072 bits or more, written as JSON with only kty, n and e.";
  }
  try {
    theirs = validatePrivateJwk(privateKey);
  } catch {
    return "The CONNECTOR_TOKEN_PRIVATE_KEY secret isn't the private half of an RSA key of 3072 bits or more, written as JSON.";
  }
  return ours.n === theirs.n && ours.e === theirs.e ? null : "CONNECTOR_TOKEN_PUBLIC_KEY and the CONNECTOR_TOKEN_PRIVATE_KEY secret aren't from the same key pair.";
}

/** Every problem with the values, in words the person setting them up can act on. */
export function valueProblems(values) {
  const problems = [];
  if (!values.APP_URL) problems.push("The APP_URL variable is missing: the app's own address, such as https://brain.example.com.");
  else if (!appAddress(values.APP_URL)) problems.push("APP_URL must be a bare https address on your own domain, such as https://brain.example.com, with no path or port.");
  if (!values.TURNSTILE_SITE_KEY) problems.push("The TURNSTILE_SITE_KEY variable is missing: the site key of your Turnstile widget.");
  // Cloudflare's test keys start with 1x, 2x or 3x. They let every bot through.
  else if (!/^0x[0-9A-Za-z_-]+$/.test(values.TURNSTILE_SITE_KEY)) problems.push("TURNSTILE_SITE_KEY isn't a real Turnstile site key: one starts with 0x.");
  if (!values.TURNSTILE_SECRET_KEY) problems.push("The TURNSTILE_SECRET_KEY secret is missing: the secret key of the same Turnstile widget.");
  // Only whether it's set: the key goes to the step that hands it to the Workers and to no other.
  if (values.HAS_OPENROUTER_API_KEY !== "true") problems.push("The OPENROUTER_API_KEY secret is missing: the company's OpenRouter key, which every model runs on.");
  if (values.OAUTH_KV_ID && !/^[0-9a-f]{32}$/.test(values.OAUTH_KV_ID)) problems.push("OAUTH_KV_ID isn't a KV namespace id: 32 characters, 0 to 9 and a to f.");
  const keyPair = keyPairProblem(values.CONNECTOR_TOKEN_PUBLIC_KEY, values.CONNECTOR_TOKEN_PRIVATE_KEY);
  if (keyPair) problems.push(keyPair);
  return problems;
}

/** The web and Brain configs with the values in their `production` blocks. Ingestion's block has nothing to fill. */
export function fillProduction({ web, brain }, values) {
  const { origin, hostname } = appAddress(values.APP_URL);
  const filled = structuredClone({ web, brain });
  const webBlock = filled.web.env.production;
  webBlock.routes = [{ pattern: hostname, custom_domain: true }];
  webBlock.vars.TURNSTILE_SITE_KEY = values.TURNSTILE_SITE_KEY;
  webBlock.vars.TURNSTILE_HOSTNAMES = hostname;
  const brainBlock = filled.brain.env.production;
  brainBlock.vars.PUBLIC_ORIGIN = origin;
  // Left out, these two keep GitHub sync and Claude and ChatGPT access off.
  if (values.CONNECTOR_TOKEN_PUBLIC_KEY) brainBlock.vars.CONNECTOR_TOKEN_PUBLIC_KEY = values.CONNECTOR_TOKEN_PUBLIC_KEY;
  if (values.OAUTH_KV_ID) brainBlock.kv_namespaces = [{ binding: "OAUTH_KV", id: values.OAUTH_KV_ID }];
  return filled;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const problems = valueProblems(process.env);
  if (problems.length > 0) {
    for (const problem of problems) console.log(`::error::${problem}`);
    console.log("Nothing was changed. Set these in the GitHub Environment `production` (docs/install.md, step 7).");
    process.exit(1);
  }
  const read = (file) => JSON.parse(readFileSync(path.join(ROOT, file), "utf8"));
  const write = (file, config) => writeFileSync(path.join(ROOT, file), `${JSON.stringify(config, null, 2)}\n`);
  const { web, brain } = fillProduction({ web: read(WEB), brain: read(BRAIN) }, process.env);
  write(WEB, web);
  write(BRAIN, brain);
  console.log(`Filled the production configs in this checkout. GitHub sync: ${process.env.CONNECTOR_TOKEN_PUBLIC_KEY ? "on" : "off"}. Claude and ChatGPT access: ${process.env.OAUTH_KV_ID ? "available" : "off"}.`);
}
