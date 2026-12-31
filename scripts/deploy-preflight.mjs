/**
 * Deploy preflight for one target (preview, staging, demo or production). The deploy workflow runs it before any
 * migration or deploy (docs/plans/2026-12-10-e2e-and-ship.md §2, steps 3 and 4).
 *   node scripts/deploy-preflight.mjs <target>          run the checks against Cloudflare
 *   node scripts/deploy-preflight.mjs <target> --list   print the checks, touch nothing
 *
 * 1. Every resource the target's Brain and Ingestion configs bind already exists: D1 databases, R2
 *    buckets, KV namespaces, queues (dead-letter queues included) and Vectorize indexes with their
 *    acl_group metadata index. A real deploy creates a database, bucket or namespace that's bound and
 *    missing (automatic provisioning), so a missing one fails here instead. Resources come only from the runbooks.
 * 2. Forward-only: every migration a target database records as applied is still a file in this commit.
 *    A database ahead of the commit (a dropped fleet on the preview) fails with the runbook step.
 *
 * Resource names come from the Wrangler configs, never from a list kept here. Workflows aren't checked:
 * they're registered when their Worker deploys.
 */
import { execFileSync } from "node:child_process";
import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
export const TARGETS = ["preview", "staging", "demo", "production"];
const CONFIGS = ["workers/brain/wrangler.jsonc", "workers/ingestion/wrangler.jsonc"];
const RUNBOOK = {
  preview: "docs/runbooks/preview.md",
  staging: "docs/runbooks/operations.md",
  demo: "docs/runbooks/demo.md",
  production: "docs/install.md",
};
const METADATA_INDEX = "acl_group";

/** The target's block of one Wrangler config, or undefined when that Worker doesn't exist there. */
function targetBlock(configPath, target) {
  const config = JSON.parse(readFileSync(path.join(ROOT, configPath), "utf8"));
  return config.env?.[target];
}

/** Every resource one Worker's target block binds. */
export function blockResources(block, configPath) {
  const resources = [];
  for (const db of block.d1_databases ?? []) {
    resources.push({
      kind: "d1",
      name: db.database_name,
      config: configPath,
      migrationsDir: path.join(path.dirname(configPath), db.migrations_dir),
    });
  }
  for (const bucket of block.r2_buckets ?? []) {
    resources.push({ kind: "r2", name: bucket.bucket_name, jurisdiction: bucket.jurisdiction });
  }
  // A namespace has no name in a config, only its id.
  for (const namespace of block.kv_namespaces ?? []) resources.push({ kind: "kv", name: namespace.binding, id: namespace.id });
  for (const producer of block.queues?.producers ?? []) resources.push({ kind: "queue", name: producer.queue });
  for (const consumer of block.queues?.consumers ?? []) {
    resources.push({ kind: "queue", name: consumer.queue });
    if (consumer.dead_letter_queue) resources.push({ kind: "queue", name: consumer.dead_letter_queue });
  }
  for (const index of block.vectorize ?? []) resources.push({ kind: "vectorize", name: index.index_name });
  return resources;
}

/** Every named resource the target binds, deduplicated, with the config that binds it. */
export function targetResources(target) {
  if (!TARGETS.includes(target)) {
    throw new Error(`unknown target "${target}"; expected one of ${TARGETS.join(", ")}`);
  }
  const resources = new Map();
  for (const configPath of CONFIGS) {
    const block = targetBlock(configPath, target);
    if (!block) continue;
    for (const resource of blockResources(block, configPath)) {
      const key = `${resource.kind}:${resource.name}`;
      if (!resources.has(key)) resources.set(key, resource);
    }
  }
  if (resources.size === 0) {
    throw new Error(`no resources found for "${target}"; check the Wrangler configs`);
  }
  return [...resources.values()];
}

/** The wrangler argv that proves a resource exists. */
export function existenceCheck(resource, target) {
  switch (resource.kind) {
    case "d1":
      return ["d1", "info", resource.name, "--env", target, "-c", resource.config];
    case "r2":
      return ["r2", "bucket", "info", resource.name, ...(resource.jurisdiction ? ["--jurisdiction", resource.jurisdiction] : [])];
    case "kv":
      return ["kv", "namespace", "list"];
    case "queue":
      return ["queues", "info", resource.name];
    case "vectorize":
      return ["vectorize", "get", resource.name];
    default:
      throw new Error(`no existence check for ${resource.kind}`);
  }
}

/** Whether the account's namespaces include the bound one. A binding with no id would be created by the deploy. */
export function hasNamespace(resource, namespaces) {
  return typeof resource.id === "string" && namespaces.some((namespace) => namespace.id === resource.id);
}

function wrangler(args, { capture = false } = {}) {
  return execFileSync("npx", ["wrangler", ...args], {
    cwd: ROOT,
    env: { ...process.env, CI: "true" },
    encoding: "utf8",
    stdio: capture ? ["ignore", "pipe", "inherit"] : "inherit",
  });
}

function d1Query(resource, target, sql) {
  const output = wrangler(
    ["d1", "execute", resource.name, "--remote", "--env", target, "-c", resource.config, "--json", "--command", sql],
    { capture: true },
  );
  const [first] = JSON.parse(output);
  if (!first?.success || !Array.isArray(first.results)) {
    throw new Error(`unexpected d1 execute output for ${resource.name}`);
  }
  return first.results;
}

/** Applied migration names the database records that this commit has no file for. */
function migrationsAhead(resource, target) {
  const hasTable = d1Query(resource, target, "SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'd1_migrations'");
  if (hasTable.length === 0) return [];
  const applied = d1Query(resource, target, "SELECT name FROM d1_migrations ORDER BY id").map((row) => row.name);
  const files = new Set(readdirSync(path.join(ROOT, resource.migrationsDir)));
  return applied.filter((name) => !files.has(name));
}

function run(target) {
  const failures = [];
  const resources = targetResources(target);
  for (const resource of resources) {
    console.log(`\n== ${resource.kind} ${resource.name}`);
    try {
      const check = existenceCheck(resource, target);
      if (resource.kind !== "kv") wrangler(check);
      else if (!hasNamespace(resource, JSON.parse(wrangler(check, { capture: true })))) throw new Error("no such namespace");
    } catch {
      failures.push(`${resource.kind} ${resource.name} is missing or unreadable. Create it from ${RUNBOOK[target]}.`);
      continue;
    }
    if (resource.kind === "vectorize") {
      const indexes = JSON.parse(wrangler(["vectorize", "list-metadata-index", resource.name, "--json"], { capture: true }));
      if (!indexes.some((index) => index.propertyName === METADATA_INDEX)) {
        failures.push(`vectorize ${resource.name} has no ${METADATA_INDEX} metadata index. Create it from ${RUNBOOK[target]}.`);
      }
    }
    if (resource.kind === "d1") {
      const ahead = migrationsAhead(resource, target);
      if (ahead.length > 0) {
        const fix =
          target === "preview"
            ? `A dropped fleet left it ahead: recreate the preview databases from ${RUNBOOK.preview}, then re-run this deploy.`
            : "Migrations are forward-only: restore the missing files instead of deploying past them.";
        failures.push(`d1 ${resource.name} records migrations this commit doesn't have: ${ahead.join(", ")}. ${fix}`);
      }
    }
  }
  if (failures.length > 0) {
    for (const failure of failures) console.log(`::error::${failure}`);
    process.exit(1);
  }
  console.log(`\nPreflight passed for ${target}: ${resources.length} resources exist and no database is ahead of this commit.`);
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const [target, flag] = process.argv.slice(2);
  if (!TARGETS.includes(target) || (flag !== undefined && flag !== "--list")) {
    console.error(`usage: node scripts/deploy-preflight.mjs <${TARGETS.join("|")}> [--list]`);
    process.exit(2);
  }
  if (flag === "--list") {
    for (const resource of targetResources(target)) console.log(`wrangler ${existenceCheck(resource, target).join(" ")}`);
  } else {
    run(target);
  }
}
