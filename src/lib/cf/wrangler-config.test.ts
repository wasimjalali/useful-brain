import { execFileSync } from "node:child_process";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

import { validatePublicJwk } from "../connectors/token-envelope";
import { assertWorkerStartup } from "./startup";

const ACCESS_NAMES = /ACCESS_TEAM_DOMAIN|ACCESS_AUD/;

/**
 * The Access values are secrets: their names may appear in a config only as
 * entries of a `secrets.required` list, never as a key or any other value.
 */
function expectAccessNamesOnlyAsRequiredSecrets(node: unknown, trail: string[]): void {
  if (typeof node === "string") {
    const asRequiredSecret = trail.at(-2) === "required" && trail.at(-3) === "secrets";
    if (ACCESS_NAMES.test(node)) {
      expect(asRequiredSecret, trail.join(".")).toBe(true);
    }
    return;
  }
  if (node && typeof node === "object") {
    for (const [key, value] of Object.entries(node)) {
      expect(key, trail.join(".")).not.toMatch(ACCESS_NAMES);
      expectAccessNamesOnlyAsRequiredSecrets(value, [...trail, key]);
    }
  }
}

function readJsonc(relativePath: string): Record<string, unknown> {
  const source = readFileSync(path.join(process.cwd(), relativePath), "utf8");
  const config = JSON.parse(source.replace(/^\s*\/\/.*$/gm, "")) as Record<string, unknown>;
  expectAccessNamesOnlyAsRequiredSecrets(config, []);
  return config;
}

/** The top level, then each named environment. */
function configBlocks(config: Record<string, unknown>): Array<[string, Record<string, unknown>]> {
  return [["top level", config], ...Object.entries((config.env ?? {}) as Record<string, Record<string, unknown>>)];
}

function expectInternalWorker(target: Record<string, unknown>): void {
  expect(target.workers_dev).toBe(false);
  expect(target.preview_urls).toBe(false);
  expect(target.route).toBeUndefined();
  expect(target.routes).toBeUndefined();
}

/** The host of a target's only public route, which must be a custom domain. Not a fixed name: a copy sets its own. */
function customDomainHost(target: Record<string, unknown>): string {
  expect(target.routes).toEqual([{ pattern: expect.any(String), custom_domain: true }]);
  const [{ pattern }] = target.routes as Array<{ pattern: string }>;
  // A plain host name: no wildcard, path or port, and nothing local or on workers.dev.
  expect(pattern).toMatch(/^([a-z0-9]([a-z0-9-]*[a-z0-9])?\.)+[a-z]{2,}$/);
  expect(pattern).not.toMatch(/(^|\.)(workers\.dev|localhost|local)$/);
  return pattern;
}

/** Every named Cloudflare resource a Wrangler target binds, prefixed with its kind. */
function resourceNames(target: Record<string, unknown>): string[] {
  const queues = (target.queues ?? {}) as {
    producers?: Array<{ queue: string }>;
    consumers?: Array<{ queue: string; dead_letter_queue?: string }>;
  };
  return [
    ...((target.d1_databases ?? []) as Array<{ database_name: string }>).map((db) => `d1:${db.database_name}`),
    ...((target.r2_buckets ?? []) as Array<{ bucket_name: string }>).map((bucket) => `r2:${bucket.bucket_name}`),
    ...((target.vectorize ?? []) as Array<{ index_name: string }>).map((index) => `vectorize:${index.index_name}`),
    ...(queues.producers ?? []).map((producer) => `queue:${producer.queue}`),
    ...(queues.consumers ?? []).flatMap((consumer) => [
      `queue:${consumer.queue}`,
      ...(consumer.dead_letter_queue ? [`queue:${consumer.dead_letter_queue}`] : []),
    ]),
    ...((target.workflows ?? []) as Array<{ name: string }>).map((workflow) => `workflow:${workflow.name}`),
    ...((target.services ?? []) as Array<{ service: string }>).map((service) => `service:${service.service}`),
  ];
}

describe("protected Worker configuration", () => {
  it("keeps Brain off workers.dev in every environment, including loopback", () => {
    const config = readJsonc("workers/brain/wrangler.jsonc");
    expect(config.dev).toEqual({ ip: "127.0.0.1" });
    expect(config.compatibility_flags).toEqual(
      expect.arrayContaining(["nodejs_compat", "global_fetch_strictly_public"]),
    );
    expectInternalWorker(config);
    const environments = config.env as Record<string, Record<string, unknown>>;
    for (const name of ["development", "staging", "preview", "production"]) {
      const env = environments[name];
      expectInternalWorker(env);
      const vars = env.vars as Record<string, string>;
      expect(vars).not.toHaveProperty("ACCESS_TEAM_DOMAIN");
      expect(vars).not.toHaveProperty("ACCESS_AUD");
      if (name === "development") {
        expect(vars.LOOPBACK_RUNTIME).toBe("true");
      } else {
        expect(vars.LOOPBACK_RUNTIME).not.toBe("true");
        expect(vars.LOOPBACK_SUBJECT ?? "").toBe("");
      }
      if (name === "staging") {
        expect(vars.IDENTITY_MODE).toBe("session");
        expect(vars.RESOURCES_PROVISIONED).toBe("true");
        const databases = env.d1_databases as Array<{ database_id: string; database_name: string }>;
        expect(databases.map((db) => db.database_name).sort()).toEqual([
          "useful-brain-corpus-staging",
          "useful-brain-operations-staging",
        ]);
        for (const db of databases) {
          expect(db.database_id).not.toMatch(/^00000000-/);
        }
      }
      if (name === "preview") {
        expect(vars.IDENTITY_MODE).toBe("session");
        expect(vars.RESOURCES_PROVISIONED).toBe("true");
        const databases = env.d1_databases as Array<{ database_name: string }>;
        expect(databases.map((db) => db.database_name).sort()).toEqual([
          "useful-brain-corpus-preview",
          "useful-brain-operations-preview",
        ]);
      }
    }
  });

  it("gives every approval-resume consumer a dedicated dead-letter queue", () => {
    const config = readJsonc("workers/brain/wrangler.jsonc");
    const inspect = (target: Record<string, unknown>) => {
      const queues = target.queues as {
        consumers?: Array<{ queue: string; dead_letter_queue?: string }>;
      };
      const consumers = queues.consumers ?? [];
      const primary = consumers.filter(
        (consumer) =>
          consumer.queue.includes("approval-resume") && !consumer.queue.includes("dlq"),
      );
      expect(primary.length).toBeGreaterThan(0);
      for (const consumer of primary) {
        expect(consumer.dead_letter_queue).toMatch(/^useful-brain-approval-resume-dlq-/);
        expect(consumer.dead_letter_queue).not.toBe(consumer.queue);
      }
      const deadLetters = consumers.filter((consumer) =>
        consumer.queue.includes("approval-resume-dlq"),
      );
      expect(deadLetters).toHaveLength(primary.length);
    };
    inspect(config);
    const environments = config.env as Record<string, Record<string, unknown>>;
    for (const name of ["development", "staging", "preview", "production"]) {
      inspect(environments[name]);
    }
  });

  it("schedules bounded approval-resume reconciliation everywhere but the demo, which has its own hourly clean-up", () => {
    const config = readJsonc("workers/brain/wrangler.jsonc");
    const source = readFileSync(path.join(process.cwd(), "workers/brain/src/index.ts"), "utf8");
    expect(source).toMatch(/async scheduled\(/);
    expect(source).toMatch(/enqueueRecoverableApprovalResumes/);
    const inspect = (target: Record<string, unknown>, crons: string[]) => {
      const triggers = target.triggers as { crons?: string[] };
      expect(triggers.crons).toEqual(crons);
    };
    inspect(config, ["*/5 * * * *"]);
    const environments = config.env as Record<string, Record<string, unknown>>;
    inspect(environments.development, ["*/5 * * * *"]);
    inspect(environments.staging, ["*/5 * * * *"]);
    inspect(environments.preview, ["*/5 * * * *"]);
    inspect(environments.demo, ["17 * * * *"]);
    inspect(environments.production, ["*/5 * * * *"]);
  });

  it("serves staging Web only on its custom host, keeps preview Web off public URLs, and keeps loopback off both", () => {
    const config = readJsonc("wrangler.jsonc");
    expectInternalWorker(config);
    const environments = config.env as Record<string, Record<string, unknown>>;
    expectInternalWorker(environments.development);
    expectInternalWorker(environments.production);
    expect(environments.demo.workers_dev).toBe(false);
    // Staging serves only its custom domain, where the sign-in guard runs; no workers.dev or preview URL.
    expect(environments.staging.workers_dev).toBe(false);
    expect(customDomainHost(environments.staging)).not.toBe(customDomainHost(environments.demo));
    // The preview runs real models behind session sign-in; it gets no public URL either.
    expect(environments.preview.workers_dev).toBe(false);
    expect(environments.preview.routes).toBeUndefined();
    for (const name of ["staging", "preview"]) {
      const target = environments[name];
      expect(target.preview_urls, name).toBe(false);
      expect(target.route, name).toBeUndefined();
      const vars = target.vars as Record<string, string>;
      expect(vars.IDENTITY_MODE, name).toBe("session");
      expect(vars.LOOPBACK_RUNTIME, name).toBe("false");
      expect(vars.WRANGLER_ACCESS_DEV, name).toBe("false");
      expect(vars.RESOURCES_PROVISIONED, name).toBe("true");
      expect(target.services, name).toEqual([
        { binding: "WORKER_SELF_REFERENCE", service: `useful-brain-${name}` },
        { binding: "BRAIN", service: `useful-brain-brain-${name}` },
      ]);
    }
    // Only staging and the demo have a committed route, and production gets its own at deploy, so no block that runs
    // loopback ever has one.
    const routed = configBlocks(config).filter(([, block]) => block.routes !== undefined || block.route !== undefined);
    expect(routed.map(([name]) => name)).toEqual(["staging", "demo"]);
    for (const [name, block] of routed) {
      expect((block.vars as Record<string, string>).LOOPBACK_RUNTIME, name).toBe("false");
    }
  });

  it("guards staging sign-in with Turnstile for its own host and a per-IP limit, and nowhere else half-configured", () => {
    const config = readJsonc("wrangler.jsonc");
    const environments = config.env as Record<string, Record<string, unknown>>;
    const staging = environments.staging;
    const vars = staging.vars as Record<string, string>;
    expect(vars.TURNSTILE_SITE_KEY).toMatch(/^0x[0-9A-Za-z_-]+$/);
    // Only the deployed host: a token minted on localhost must never pass staging's check.
    expect(vars.TURNSTILE_HOSTNAMES).toBe(customDomainHost(staging));
    expect(vars).not.toHaveProperty("TURNSTILE_SECRET_KEY");
    expect(staging.ratelimits).toEqual([
      { name: "AUTH_IP_LIMIT", namespace_id: "4102", simple: { limit: 10, period: 60 } },
      // Two uses a person, so an office of 50 can join within a minute.
      { name: "LINK_IP_LIMIT", namespace_id: "4104", simple: { limit: 120, period: 60 } },
    ]);
    for (const [name, block] of configBlocks(config)) {
      if (name === "staging") {
        continue;
      }
      const otherVars = (block.vars ?? {}) as Record<string, string>;
      expect(otherVars, name).not.toHaveProperty("TURNSTILE_SITE_KEY");
      expect(otherVars, name).not.toHaveProperty("TURNSTILE_HOSTNAMES");
      // Production has the limit without the keys, which come at deploy: sign-in is refused, not unguarded, without them.
      const limits = (block.ratelimits ?? []) as Array<{ name: string }>;
      for (const wanted of ["AUTH_IP_LIMIT", "LINK_IP_LIMIT"]) {
        expect(limits.some((limit) => limit.name === wanted), `${name} ${wanted}`).toBe(name === "production");
      }
    }
  });

  it("keeps production staging's twin, with no id, address or key of any company in it (decision 0030)", () => {
    type Block = Record<string, unknown> & { vars: Record<string, string> };
    for (const file of ["wrangler.jsonc", "workers/brain/wrangler.jsonc", "workers/ingestion/wrangler.jsonc"]) {
      const { staging, production } = readJsonc(file).env as Record<string, Block>;
      // Staging without what belongs to our own deployment. A binding or setting added to it must reach production too.
      const generic = JSON.parse(JSON.stringify(staging).replaceAll("staging-bge-m3", "production").replaceAll("staging", "production")) as Block;
      delete generic.routes;
      delete generic.kv_namespaces;
      delete generic.secrets;
      if (file.includes("ingestion")) generic.secrets = { required: ["OPENROUTER_API_KEY"] };
      for (const name of ["TURNSTILE_SITE_KEY", "TURNSTILE_HOSTNAMES", "PUBLIC_ORIGIN"]) delete generic.vars[name];
      if ("CONNECTOR_TOKEN_PUBLIC_KEY" in generic.vars) generic.vars.CONNECTOR_TOKEN_PUBLIC_KEY = "";
      for (const db of (generic.d1_databases ?? []) as Array<{ database_id?: string }>) delete db.database_id;
      const limitIds: Record<string, string> = { "4102": "4103", "4104": "4105" };
      for (const limit of (generic.ratelimits ?? []) as Array<{ namespace_id: string }>) limit.namespace_id = limitIds[limit.namespace_id];
      expect(production, file).toEqual(generic);
      // And nothing that looks like one: a hex or UUID id, a host, an address, a Turnstile key or a JWK.
      expect(JSON.stringify(production), file).not.toMatch(
        /[0-9a-f]{32}|[0-9a-f]{8}-[0-9a-f]{4}-|https?:|\.(com|dev|net|org|io|app|ai|co)\b|0x[0-9A-Za-z]|kty/,
      );
    }
  });

  it("starts Brain and Ingestion on the settings each environment commits", () => {
    for (const [file, deployed] of [
      ["workers/brain/wrangler.jsonc", "session"],
      ["workers/ingestion/wrangler.jsonc", "disabled"],
    ]) {
      for (const [name, block] of configBlocks(readJsonc(file))) {
        const { identityMode } = assertWorkerStartup(block.vars as Record<string, string>);
        expect(identityMode, `${file} ${name}`).toBe(["top level", "development"].includes(name) ? "loopback" : deployed);
      }
    }
  });

  it("tells each deployed Web and Brain which commit it is, for the deploy's health check", () => {
    for (const file of ["wrangler.jsonc", "workers/brain/wrangler.jsonc"]) {
      const environments = readJsonc(file).env as Record<string, Record<string, unknown>>;
      for (const name of ["staging", "preview", "demo", "production"]) {
        expect(environments[name].version_metadata, `${file} ${name}`).toEqual({ binding: "CF_VERSION_METADATA" });
      }
    }
  });

  it("commits a token store for connected apps only for staging, on the web app's own host", () => {
    const brain = readJsonc("workers/brain/wrangler.jsonc");
    const web = (readJsonc("wrangler.jsonc").env ?? {}) as Record<string, Record<string, unknown>>;
    for (const [name, block] of configBlocks(brain)) {
      const origin = (block.vars as Record<string, string>).PUBLIC_ORIGIN;
      const kv = (block.kv_namespaces ?? []) as Array<{ binding: string; id?: string }>;
      if (name !== "staging") {
        expect([origin, kv], name).toEqual([undefined, []]);
        continue;
      }
      expect(origin).toBe(`https://${customDomainHost(web.staging)}`);
      // Always bound by its id: without one, a deploy makes its own.
      expect(kv).toEqual([{ binding: "OAUTH_KV", id: expect.stringMatching(/^[0-9a-f]{32}$/) }]);
    }
    for (const [name, block] of configBlocks(readJsonc("wrangler.jsonc"))) expect(block.kv_namespaces, name).toBeUndefined();
  });

  it("leaves the first search to the model in every environment", () => {
    for (const [name, block] of configBlocks(readJsonc("workers/brain/wrangler.jsonc"))) {
      expect(block.vars ?? {}, name).not.toHaveProperty("FIRST_SEARCH");
    }
  });

  it("binds each deployed environment's own search index, and none on a developer's machine", () => {
    for (const file of ["workers/brain/wrangler.jsonc", "workers/ingestion/wrangler.jsonc"]) {
      const config = readJsonc(file);
      const environments = config.env as Record<string, Record<string, unknown>>;
      // Search goes by words there: Vectorize has no local version, and a laptop needs nothing of Cloudflare's.
      expect(config.vectorize, file).toBeUndefined();
      expect(environments.development.vectorize, file).toBeUndefined();
      // Only staging's index still has the name of the model it was made for.
      for (const [name, index] of [["staging", "staging-bge-m3"], ["preview", "preview"], ["production", "production"]]) {
        expect(environments[name].vectorize, `${file} ${name}`).toEqual([{ binding: "VECTORIZE", index_name: `useful-brain-${index}` }]);
      }
      expect(JSON.stringify(config), file).not.toMatch(/"remote":/);
    }
  });

  it("web health route probes Brain over the Service Binding without identity headers", () => {
    const source = readFileSync(path.join(process.cwd(), "src/app/api/health/route.ts"), "utf8");
    expect(source).toMatch(/brain\.internal\/health/);
    expect(source).toMatch(/getCloudflareContext/);
    expect(source).not.toMatch(/cf-access-jwt-assertion|x-useful-brain-principal|LOOPBACK/);
  });

  // What someone types into Search is in the request's address (`/search?q=`).
  it("keeps request addresses out of Cloudflare's logs in every Worker and environment, and our own lines in them", () => {
    for (const file of ["wrangler.jsonc", "workers/brain/wrangler.jsonc", "workers/ingestion/wrangler.jsonc"]) {
      const config = readJsonc(file);
      for (const [name, block] of configBlocks(config)) {
        // Wrangler hands `observability` down whole to an environment that sets none of its own.
        const inherited = block.observability === undefined;
        const observability = (inherited ? config : block).observability;
        const logs = inherited || name === "top level" ? { enabled: false } : { enabled: true, head_sampling_rate: 0.1 };
        expect(observability, `${file} ${name}`).toEqual({
          redact_query_string: true,
          logs: { ...logs, invocation_logs: false },
        });
      }
    }
  });

  it("gives ingestion 2 minutes of CPU in every environment: a long colour scan can need more than the default 30 s", () => {
    const config = readJsonc("workers/ingestion/wrangler.jsonc");
    // A draft's Workflow has one allowance of calls, and reads every vector back, 20 at a time, on each look at the
    // index. The default 10,000 is gone at about 10,000 chunks; this covers 100,000 and every look (decision 0029).
    expect(config.limits).toEqual({ cpu_ms: 120_000, subrequests: 200_000 });
    // Wrangler hands `limits` down to an environment that sets none of its own.
    for (const [name, block] of Object.entries(config.env as Record<string, Record<string, unknown>>)) {
      expect(block.limits, name).toBeUndefined();
    }
  });

  it("keeps Ingestion off workers.dev in every environment", () => {
    const config = readJsonc("workers/ingestion/wrangler.jsonc");
    expect(config.dev).toEqual({ ip: "127.0.0.1" });
    expect(config.compatibility_flags).toEqual(
      expect.arrayContaining(["nodejs_compat", "global_fetch_strictly_public"]),
    );
    expectInternalWorker(config);
    const environments = config.env as Record<string, Record<string, unknown>>;
    for (const name of ["development", "staging", "preview", "production"]) {
      const env = environments[name];
      expect(env.workers_dev).toBe(false);
      expect(env.preview_urls).toBe(false);
      expect(env.route).toBeUndefined();
      expect(env.routes).toBeUndefined();
      expect(env.services).toBeUndefined();
      const vars = env.vars as Record<string, string>;
      if (name === "staging") {
        expect(vars.IDENTITY_MODE).toBe("disabled");
        expect(vars.LOOPBACK_RUNTIME).toBe("false");
        expect(vars.RESOURCES_PROVISIONED).toBe("true");
        const databases = env.d1_databases as Array<{ database_id: string }>;
        expect(databases[0]?.database_id).not.toMatch(/^00000000-/);
      }
      if (name === "preview") {
        expect(vars.IDENTITY_MODE).toBe("disabled");
        expect(vars.LOOPBACK_RUNTIME).toBe("false");
        expect(vars.RESOURCES_PROVISIONED).toBe("true");
      }
    }
  });

  it("names the Vectorize index to list in every deployed Ingestion environment, equal to the binding's index", () => {
    const config = readJsonc("workers/ingestion/wrangler.jsonc");
    const environments = config.env as Record<string, Record<string, unknown>>;
    const targets: Array<[string, Record<string, unknown>]> = [
      ["top level", config],
      ...Object.entries(environments),
    ];
    expect(targets.map(([name]) => name)).toEqual([
      "top level",
      "development",
      "staging",
      "preview",
      "production",
    ]);
    for (const [name, target] of targets) {
      const vars = target.vars as Record<string, string>;
      const bindings = (target.vectorize ?? []) as Array<{ binding: string; index_name: string }>;
      expect(bindings, name).toHaveLength(vars.LOOPBACK_RUNTIME === "true" ? 0 : 1);
      expect(vars.VECTORIZE_INDEX_NAME, name).toBe(bindings[0]?.index_name);
      // The listing credentials are secrets (wrangler secret put), never vars.
      expect(vars, name).not.toHaveProperty("VECTORIZE_API_TOKEN");
      expect(vars, name).not.toHaveProperty("CLOUDFLARE_ACCOUNT_ID");
    }
  });

  it("makes every Ingestion block but production's require the connector private key, plus Access where it's used", () => {
    const blocks = configBlocks(readJsonc("workers/ingestion/wrangler.jsonc"));
    expect(blocks.map(([name]) => name)).toEqual(["top level", "development", "staging", "preview", "production"]);
    for (const [name, block] of blocks) {
      const vars = block.vars as Record<string, string>;
      expect(vars, name).not.toHaveProperty("CONNECTOR_TOKEN_PRIVATE_KEY");
      if (name === "production") {
        // Optional there: scripts/production-config.mjs checks the pair, and a first deploy without one goes through.
        expect(block.secrets).toEqual({ required: ["OPENROUTER_API_KEY"] });
        continue;
      }
      const required = (block.secrets as { required?: string[] } | undefined)?.required;
      expect(required, name).toContain("CONNECTOR_TOKEN_PRIVATE_KEY");
      for (const access of ["ACCESS_TEAM_DOMAIN", "ACCESS_AUD"]) {
        expect(required?.includes(access), `${name} ${access}`).toBe(vars.IDENTITY_MODE === "access");
      }
      // A deploy fails on any missing required secret, and the Drive key is optional, so only local
      // blocks list it: there the list decides which local secret-file keys load, and a missing one only warns.
      expect(required?.includes("GOOGLE_DRIVE_SERVICE_ACCOUNT_KEY"), name).toBe(vars.LOOPBACK_RUNTIME === "true");
      // Optional too, and of no use locally, where there's no index to list.
      for (const inventory of ["VECTORIZE_API_TOKEN", "CLOUDFLARE_ACCOUNT_ID"]) expect(required, name).not.toContain(inventory);
    }
  });

  it("uploads the connector private key to Ingestion alone, never for the demo, and all secrets before the migrations", () => {
    const deploy = readFileSync(path.join(process.cwd(), ".github/workflows/deploy.yml"), "utf8");
    const key = "CONNECTOR_TOKEN_PRIVATE_KEY";
    const uploads = deploy.split("\n").filter((line) => line.includes(`{${key}: env.${key}}`));
    expect(uploads).toHaveLength(1);
    expect(uploads[0]).toContain('env.TARGET != "demo"');
    const ingestionFile = deploy.slice(deploy.indexOf("jq -n '(if env.VECTORIZE_API_TOKEN"), deploy.indexOf('> "$RUNNER_TEMP/ingestion-secrets.json"'));
    expect(ingestionFile).toContain(uploads[0]);
    // A missing value has to stop the deploy while nothing has changed.
    const migrations = deploy.indexOf("- name: Apply D1 migrations");
    expect(deploy.indexOf("run: node scripts/production-config.mjs")).toBeGreaterThan(0);
    expect(deploy.indexOf("run: node scripts/production-config.mjs")).toBeLessThan(migrations);
    expect(deploy.indexOf("- name: Worker secrets from the Environment")).toBeLessThan(migrations);
  });

  it("keeps the Drive key on Ingestion alone, reached by Brain through its own environment's private entrypoint", () => {
    const key = "GOOGLE_DRIVE_SERVICE_ACCOUNT_KEY";
    for (const file of ["wrangler.jsonc", "workers/brain/wrangler.jsonc"]) {
      expect(readFileSync(path.join(process.cwd(), file), "utf8"), file).not.toContain(key);
    }
    const ingestion = new Map(configBlocks(readJsonc("workers/ingestion/wrangler.jsonc")));
    for (const [name, block] of ingestion) {
      expect(block.vars, name).not.toHaveProperty(key);
    }
    for (const [name, block] of configBlocks(readJsonc("workers/brain/wrangler.jsonc"))) {
      const service = name === "top level" ? "useful-brain-ingestion" : `useful-brain-ingestion-${name}`;
      expect(block.services, name).toEqual(
        name === "demo" ? undefined : [{ binding: "DRIVE_ACCESS", service, entrypoint: "DriveAccess" }],
      );
    }
    // The deploy uploads it in Ingestion's file only, never for the demo, and ships Ingestion before Brain, which binds to it.
    const deploy = readFileSync(path.join(process.cwd(), ".github/workflows/deploy.yml"), "utf8");
    const uploads = deploy.split("\n").filter((line) => line.includes(`{${key}: env.${key}}`));
    expect(uploads).toHaveLength(1);
    expect(uploads[0]).toMatch(/env\.TARGET != "demo".*ingestion-secrets\.json"$/);
    expect(deploy.indexOf("- name: Deploy Ingestion")).toBeGreaterThan(0);
    expect(deploy.indexOf("- name: Deploy Ingestion")).toBeLessThan(deploy.indexOf("- name: Deploy Brain"));
  });

  it("gives Brain only the connector public key, empty or public members alone", () => {
    for (const [name, block] of configBlocks(readJsonc("workers/brain/wrangler.jsonc"))) {
      const vars = block.vars as Record<string, string>;
      const publicKey = vars.CONNECTOR_TOKEN_PUBLIC_KEY;
      expect(typeof publicKey, name).toBe("string");
      if (publicKey !== "") {
        expect(Object.keys(JSON.parse(publicKey) as object).sort(), name).toEqual(["e", "kty", "n"]);
        expect(() => validatePublicJwk(publicKey), name).not.toThrow();
      }
    }
    for (const file of ["wrangler.jsonc", "workers/brain/wrangler.jsonc"]) {
      expect(readFileSync(path.join(process.cwd(), file), "utf8"), file).not.toMatch(/CONNECTOR_TOKEN_PRIVATE_KEY/);
    }
  });

  it("holds no model key and no setting that picks another backend in any config", () => {
    for (const file of ["wrangler.jsonc", "workers/brain/wrangler.jsonc", "workers/ingestion/wrangler.jsonc"]) {
      for (const [name, block] of configBlocks(readJsonc(file))) {
        for (const setting of ["OPENROUTER_API_KEY", "MODEL_BACKEND", "CHAT_BACKEND", "VERTEX_LOCATION"]) {
          expect(block.vars ?? {}, `${file} ${name} ${setting}`).not.toHaveProperty(setting);
        }
      }
    }
    // Ingestion is deployed first: without the key its deploy fails, and Brain's never starts.
    for (const [name, block] of configBlocks(readJsonc("workers/ingestion/wrangler.jsonc"))) {
      expect((block.secrets as { required: string[] }).required, name).toContain("OPENROUTER_API_KEY");
    }
  });

  it("has no `ai` binding in any Worker config of the repo, evals included", () => {
    const files = execFileSync("git", ["ls-files", "*wrangler*.json*", "*wrangler*.toml"], { encoding: "utf8" }).split("\n").filter(Boolean);
    expect(files).toEqual(expect.arrayContaining(["wrangler.jsonc", "workers/brain/wrangler.jsonc", "workers/ingestion/wrangler.jsonc"]));
    for (const file of files) {
      for (const [name, block] of configBlocks(readJsonc(file))) expect(block, `${file} ${name}`).not.toHaveProperty("ai");
    }
  });

  it("hands the OpenRouter key to one deploy step, never to the demo, and stops before anything changes without one", () => {
    const workflow = (name: string) => readFileSync(path.join(process.cwd(), ".github/workflows", name), "utf8");
    const deploy = workflow("deploy.yml");
    const uses = deploy.split("\n").filter((line) => line.includes("secrets.OPENROUTER_API_KEY"));
    // Two steps ask only whether it's set. One holds it.
    expect(uses.filter((line) => /: \$\{\{ secrets\.OPENROUTER_API_KEY != '' \}\}/.test(line))).toHaveLength(2);
    expect(uses.filter((line) => line.includes("OPENROUTER_API_KEY: ${{ env.TARGET != 'demo' && secrets.OPENROUTER_API_KEY || '' }}"))).toHaveLength(1);
    expect(uses).toHaveLength(3);
    const step = deploy.slice(deploy.indexOf("- name: Worker secrets from the Environment"), deploy.indexOf("- name: Apply D1 migrations"));
    expect(step).toContain("OPENROUTER_API_KEY: ${{");
    expect(step.match(/\{OPENROUTER_API_KEY: env\.OPENROUTER_API_KEY\}/g)).toHaveLength(2);
    // Staging and the preview are checked first of all, production with the company's own values.
    const setUp = deploy.slice(deploy.indexOf("- name: Environment is set up"), deploy.indexOf("- uses: actions/checkout", deploy.indexOf("- name: Environment is set up")));
    expect(setUp).toMatch(/staging \| preview\)\n.*HAS_MODEL_KEY.*OPENROUTER_API_KEY secret.*fail=1/);
    expect(deploy).toMatch(/HAS_OPENROUTER_API_KEY: .*\n\s+run: node scripts\/production-config\.mjs/);
    // No shell tracing, which would print it, and no other workflow ever sees it.
    expect(deploy).not.toMatch(/set -[a-z]*x|xtrace/);
    for (const other of readdirSync(path.join(process.cwd(), ".github/workflows"))) {
      if (other !== "deploy.yml") expect(workflow(other), other).not.toMatch(/secrets\.OPENROUTER_API_KEY/);
    }
    expect(deploy).not.toMatch(/AI_GATEWAY|VERTEX|MODEL_BACKEND/);
  });

  it("deploys the demo with its data on every push to main, after staging", () => {
    const deploy = readFileSync(path.join(process.cwd(), ".github/workflows/deploy.yml"), "utf8");
    expect(deploy).toContain("push::refs/heads/main) target=staging demo=true ;;");
    // On a push the demo waits for staging's deploy to pass, so one that breaks staging never reaches the public site.
    const demo = deploy.slice(deploy.indexOf("\n  deploy-demo:"));
    expect(demo).toMatch(/needs: \[gate, run-ci, deploy\]/);
    expect(demo).toMatch(/\(needs\.deploy\.result == 'success' \|\| \(github\.event_name == 'workflow_dispatch' && needs\.deploy\.result == 'skipped'\)\)/);
    expect(demo).toMatch(/steps: \*deploy-steps/);
    const data = deploy.indexOf("- name: Demo data\n        if: env.TARGET == 'demo'\n        uses: ./.github/actions/demo-data");
    expect(data).toBeGreaterThan(deploy.indexOf("- name: Apply D1 migrations"));
    expect(data).toBeLessThan(deploy.indexOf("- name: Deploy Brain"));
  });

  it("applies local D1 migrations before the Cloudflare preview", () => {
    const pkg = JSON.parse(readFileSync(path.join(process.cwd(), "package.json"), "utf8")) as {
      scripts: Record<string, string>;
    };
    expect(pkg.scripts["db:local"]).toMatch(/useful-brain-corpus-development/);
    expect(pkg.scripts["db:local"]).toMatch(/useful-brain-operations-development/);
    expect(pkg.scripts["db:local"]).toMatch(/--persist-to \.wrangler\/state/);
    expect(pkg.scripts["preview:cf"]).toMatch(/npm run db:local/);
    expect(pkg.scripts["preview:cf"]).toMatch(/--persist-to \.wrangler\/state/);
    expect(pkg.scripts["eval:northwind"]).toMatch(/live-northwind-eval/);
  });

  it("serves the demo on brain.usefulbuild.com with no model, no vectors and no uploads", () => {
    const web = (readJsonc("wrangler.jsonc").env as Record<string, Record<string, unknown>>).demo;
    expect(web.workers_dev).toBe(false);
    expect(web.preview_urls).toBe(false);
    expect(web.routes).toEqual([{ pattern: "brain.usefulbuild.com", custom_domain: true }]);
    const webVars = web.vars as Record<string, string>;
    expect(webVars).toMatchObject({ DEMO_MODE: "true", IDENTITY_MODE: "session", LOOPBACK_RUNTIME: "false" });
    expect(web.services).toEqual([
      { binding: "WORKER_SELF_REFERENCE", service: "useful-brain-demo" },
      { binding: "BRAIN", service: "useful-brain-brain-demo" },
    ]);

    const brain = (readJsonc("workers/brain/wrangler.jsonc").env as Record<string, Record<string, unknown>>).demo;
    expectInternalWorker(brain);
    const vars = brain.vars as Record<string, string>;
    expect(vars).toMatchObject({
      DEMO_MODE: "true",
      IDENTITY_MODE: "session",
      LOOPBACK_RUNTIME: "false",
      LOOPBACK_SUBJECT: "",
      RESOURCES_PROVISIONED: "true",
    });
    // No model of any kind can be reached from the demo, and nothing writes outside D1.
    for (const binding of ["ai", "vectorize", "r2_buckets", "queues", "workflows"]) {
      expect(brain[binding]).toBeUndefined();
    }
    // Brain runs beside the demo's databases, which are in Europe.
    expect(brain.placement).toEqual({ region: "aws:eu-central-1" });
    const databases = brain.d1_databases as Array<{ database_id: string; database_name: string }>;
    expect(databases.map((db) => db.database_name).sort()).toEqual([
      "useful-brain-corpus-demo",
      "useful-brain-operations-demo",
    ]);
    for (const db of databases) {
      expect(db.database_id).not.toMatch(/^00000000-/);
    }
    // Only the demo env sets DEMO_MODE, in Brain, Web and Ingestion alike.
    for (const file of ["wrangler.jsonc", "workers/brain/wrangler.jsonc", "workers/ingestion/wrangler.jsonc"]) {
      const config = readJsonc(file);
      expect((config.vars as Record<string, string> | undefined)?.DEMO_MODE).toBeUndefined();
      for (const [name, env] of Object.entries((config.env ?? {}) as Record<string, Record<string, unknown>>)) {
        if (name !== "demo") {
          expect((env.vars as Record<string, string> | undefined)?.DEMO_MODE).toBeUndefined();
        }
      }
    }
    // The web Worker rate-limits demo sign-ins per address.
    expect(web.ratelimits).toEqual([
      { name: "DEMO_SIGN_IN_LIMIT", namespace_id: "4101", simple: { limit: 10, period: 60 } },
    ]);
  });

  it("gives preview its own resources in every Worker, shared with no other environment", () => {
    for (const file of ["wrangler.jsonc", "workers/brain/wrangler.jsonc", "workers/ingestion/wrangler.jsonc"]) {
      const config = readJsonc(file);
      const environments = config.env as Record<string, Record<string, unknown>>;
      const preview = resourceNames(environments.preview);
      expect(preview.length, file).toBeGreaterThan(0);
      for (const name of preview) {
        expect(name, file).toMatch(/-preview$/);
      }
      const others: Array<[string, Record<string, unknown>]> = [
        ["top level", config],
        ...Object.entries(environments).filter(([name]) => name !== "preview"),
      ];
      for (const [name, target] of others) {
        const shared = resourceNames(target).filter((resource) => preview.includes(resource));
        expect(shared, `${file} preview and ${name}`).toEqual([]);
      }
    }
  });

  it("wires Brain and Ingestion to the same store and queue in staging and preview", () => {
    const brainEnvs = readJsonc("workers/brain/wrangler.jsonc").env as Record<string, Record<string, unknown>>;
    const ingestionEnvs = readJsonc("workers/ingestion/wrangler.jsonc").env as Record<
      string,
      Record<string, unknown>
    >;
    for (const name of ["staging", "preview"]) {
      const brain = resourceNames(brainEnvs[name]);
      const ingestion = ingestionEnvs[name];
      const corpus = (ingestion.d1_databases as Array<{ database_name: string }>)[0].database_name;
      expect(brain, name).toContain(`d1:${corpus}`);
      expect(brain, name).toContain(`r2:${(ingestion.r2_buckets as Array<{ bucket_name: string }>)[0].bucket_name}`);
      expect(brain, name).toContain(`vectorize:${(ingestion.vectorize as Array<{ index_name: string }>)[0].index_name}`);
      const ingestQueue = (brainEnvs[name].queues as { producers: Array<{ binding: string; queue: string }> }).producers.find(
        (producer) => producer.binding === "INGEST_QUEUE",
      )?.queue;
      const consumed = (ingestion.queues as { consumers: Array<{ queue: string }> }).consumers.map((consumer) => consumer.queue);
      expect(consumed, name).toContain(ingestQueue);
    }
  });

  it("never deploys a placeholder D1 id where resources are provisioned, and commits no preview id", () => {
    for (const file of ["workers/brain/wrangler.jsonc", "workers/ingestion/wrangler.jsonc"]) {
      const config = readJsonc(file);
      const targets: Array<[string, Record<string, unknown>]> = [
        ["top level", config],
        ...Object.entries(config.env as Record<string, Record<string, unknown>>),
      ];
      for (const [name, target] of targets) {
        const databases = (target.d1_databases ?? []) as Array<{ database_name?: string; database_id?: string }>;
        const label = `${file} ${name}`;
        // Without an id, Wrangler binds the database with this name at deploy (automatic provisioning).
        for (const db of databases) {
          expect(db.database_name, label).toMatch(/^useful-brain-/);
        }
        if ((target.vars as Record<string, string>).RESOURCES_PROVISIONED === "true") {
          for (const db of databases) {
            expect(db.database_id ?? "", label).not.toMatch(/^00000000-/);
          }
        }
        if (name === "preview") {
          expect(databases.length, label).toBeGreaterThan(0);
          for (const db of databases) {
            expect(db, label).not.toHaveProperty("database_id");
          }
        }
      }
    }
  });

  it("keeps no marketing landing page in this repo", () => {
    expect(existsSync(path.join(process.cwd(), "workers/public-hosts"))).toBe(false);
  });

  it("starts Cloud Agent terminals on Brain, not a Convex Next.js server", () => {
    const env = JSON.parse(
      readFileSync(path.join(process.cwd(), ".cursor/environment.json"), "utf8"),
    ) as { terminals: Array<{ name: string; command: string; description: string }> };
    expect(env.terminals.map((terminal) => terminal.name)).toEqual(["brain", "web"]);
    expect(env.terminals[0]?.command).toMatch(/brain-dev\.sh/);
    expect(JSON.stringify(env)).not.toMatch(/Convex/i);
  });
});
