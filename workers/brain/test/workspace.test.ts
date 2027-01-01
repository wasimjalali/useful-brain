import { createExecutionContext, waitOnExecutionContext } from "cloudflare:test";
import { env } from "cloudflare:workers";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";

import worker from "../src";
import { DEMO_READ_ONLY_MESSAGE } from "../../../src/lib/demo/demo-mode";
import { SAMPLE_WORKSPACE_BRANDING } from "../../../src/lib/workspace-branding";
import { seedPersonas, seedPrincipals, type PersonaId } from "./seed";

const IncomingRequest = Request<unknown, IncomingRequestCfProperties>;

const sessionEnv = {
  ...env,
  IDENTITY_MODE: "session",
  LOOPBACK_RUNTIME: "false",
  LOOPBACK_SUBJECT: "",
} as typeof env;

/** A company's own install. */
const companyEnv = { ...sessionEnv, RUNTIME_ENV: "production", RESOURCES_PROVISIONED: "true", MODELS: {} } as unknown as typeof env;

const demoEnv = { ...sessionEnv, DEMO_MODE: "true" } as typeof env;

async function call(
  path: string,
  init: { cookie?: string; method?: string; body?: string; workerEnv?: typeof env } = {},
): Promise<Response> {
  const ctx = createExecutionContext();
  const response = await worker.fetch(
    new IncomingRequest(`https://brain.internal${path}`, {
      method: init.method ?? "GET",
      headers: {
        ...(init.cookie ? { cookie: init.cookie } : {}),
        ...(init.body === undefined ? {} : { "content-type": "application/json" }),
      },
      body: init.body,
    }),
    init.workerEnv ?? sessionEnv,
    ctx,
  );
  await waitOnExecutionContext(ctx);
  return response;
}

function put(body: unknown, cookie?: string, workerEnv?: typeof env) {
  return call("/admin/workspace", {
    cookie,
    method: "PUT",
    body: typeof body === "string" ? body : JSON.stringify(body),
    workerEnv,
  });
}

async function stored() {
  return env.OPERATIONS_DB.prepare(`SELECT * FROM workspace_settings`).all<Record<string, unknown>>();
}

let cookies: Record<PersonaId, string>;

beforeAll(async () => {
  await seedPrincipals();
  cookies = await seedPersonas();
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe("workspace names", () => {
  it("GET /workspace serves the defaults before sign-in and before any admin saves", async () => {
    const response = await call("/workspace");
    expect(response.status).toBe(200);
    expect(response.headers.get("cache-control")).toBe("no-store");
    expect(await response.json()).toEqual(SAMPLE_WORKSPACE_BRANDING);
    expect((await stored()).results).toEqual([]);
  });

  it("a company's own install names nobody until its admin does, on sign-in and in the app", async () => {
    const unnamed = { companyName: null, productName: "Useful Brain", sample: false };
    expect(await (await call("/workspace", { workerEnv: companyEnv })).json()).toEqual(unnamed);
    const shell = await call("/shell", { cookie: cookies["member-maya"], workerEnv: companyEnv });
    expect(((await shell.json()) as { workspace: unknown }).workspace).toEqual(unnamed);
  });

  it("PUT /admin/workspace: no cookie is 401, members are 403, and nothing is stored", async () => {
    const body = { companyName: "Acme", productName: "Acme Brain" };
    expect((await put(body)).status).toBe(401);
    expect((await put(body, cookies["member-maya"])).status).toBe(403);
    expect((await put(body, cookies["member-priya"])).status).toBe(403);
    expect((await stored()).results).toEqual([]);
  });

  it.each([
    ["not JSON", "{"],
    ["an empty name", { companyName: "  ", productName: "Brain" }],
    ["a name over 60 characters", { companyName: "A".repeat(61), productName: "Brain" }],
    ["a control character", { companyName: "Acme\u0000", productName: "Brain" }],
    ["a bidi override", { companyName: "Acme", productName: "Brain\u202e" }],
    ["an extra field", { companyName: "Acme", productName: "Brain", updatedBy: "member-maya" }],
    ["a missing field", { companyName: "Acme" }],
  ])("an admin's PUT with %s is 400 and stores nothing", async (_label, body) => {
    const response = await put(body, cookies["member-jordan"]);
    expect(response.status).toBe(400);
    expect(((await response.json()) as { code: string }).code).toBe("VALIDATION_FAILED");
    expect((await stored()).results).toEqual([]);
  });

  it("an admin saves trimmed names; everyone reads them, without who saved them, and the log never names them", async () => {
    const log = vi.spyOn(console, "log");
    const response = await put({ companyName: "  Acme Corp ", productName: "Acme Brain" }, cookies["member-jordan"]);
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ companyName: "Acme Corp", productName: "Acme Brain", sample: true });

    const [row] = (await stored()).results;
    expect(row).toMatchObject({ id: 1, company_name: "Acme Corp", product_name: "Acme Brain", updated_by: "member-jordan" });
    expect(typeof row.updated_at).toBe("number");

    const logged = log.mock.calls.map((args) => args.join(" ")).join("\n");
    expect(logged).toContain("admin-workspace-update");
    expect(logged).not.toContain("Acme");

    for (const cookie of [undefined, cookies["member-maya"], cookies["member-jordan"]]) {
      const read = await call("/workspace", { cookie });
      expect(await read.json()).toEqual({ companyName: "Acme Corp", productName: "Acme Brain", sample: true });
    }
  });

  it("a second save replaces the one row", async () => {
    expect((await put({ companyName: "Globex", productName: "Useful Brain" }, cookies["member-jordan"])).status).toBe(200);
    const rows = (await stored()).results;
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ company_name: "Globex", product_name: "Useful Brain" });
  });

  it("each save that changes a name writes one audit row, and saving the same names again writes none", async () => {
    const audits = async () =>
      (
        await env.OPERATIONS_DB.prepare(
          `SELECT admin_principal_id, before_json, after_json FROM admin_audit WHERE action = 'workspace.rename' ORDER BY rowid`,
        ).all<{ admin_principal_id: string; before_json: string; after_json: string }>()
      ).results;
    const names = { companyName: "Globex", productName: "Globex Brain" };
    const before = (await audits()).length;
    expect((await put(names, cookies["member-jordan"])).status).toBe(200);
    expect((await put(names, cookies["member-jordan"])).status).toBe(200);
    expect((await put({ ...names, companyName: "" }, cookies["member-jordan"])).status).toBe(400);
    const rows = (await audits()).slice(before);
    expect(rows).toHaveLength(1);
    expect(rows[0].admin_principal_id).toBe("member-jordan");
    expect(JSON.parse(rows[0].before_json)).toEqual({ companyName: "Globex", productName: "Useful Brain" });
    expect(JSON.parse(rows[0].after_json)).toEqual(names);
    await put({ companyName: "Globex", productName: "Useful Brain" }, cookies["member-jordan"]);
  });

  it("the first name a company saves is recorded as its first, not as a change from ours", async () => {
    const { results } = await stored();
    await env.OPERATIONS_DB.prepare(`DELETE FROM workspace_settings`).run();
    const saved = await put({ companyName: "Initech", productName: "Useful Brain" }, cookies["member-jordan"], companyEnv);
    expect(await saved.json()).toEqual({ companyName: "Initech", productName: "Useful Brain", sample: false });
    const audit = await env.OPERATIONS_DB.prepare(
      `SELECT before_json FROM admin_audit WHERE action = 'workspace.rename' ORDER BY rowid DESC LIMIT 1`,
    ).first<{ before_json: string }>();
    expect(JSON.parse(audit!.before_json)).toEqual({ companyName: null, productName: "Useful Brain" });
    await put({ companyName: String(results[0].company_name), productName: String(results[0].product_name) }, cookies["member-jordan"]);
  });

  it("the demo serves the names and refuses a change, even from its own admin visitor", async () => {
    const before = (await stored()).results;
    const visitor = await call("/auth/demo", { method: "POST", body: "{}", workerEnv: demoEnv });
    expect(visitor.status).toBe(201);
    const { sessionToken } = (await visitor.json()) as { sessionToken: string };
    const cookie = `usefulbrain.session=${sessionToken}`;

    const read = await call("/workspace", { workerEnv: demoEnv });
    expect(read.status).toBe(200);
    expect(await read.json()).toEqual({ companyName: "Globex", productName: "Useful Brain", sample: true });

    const refused = await put({ companyName: "Demo Co", productName: "Brain" }, cookie, demoEnv);
    expect(refused.status).toBe(403);
    expect(((await refused.json()) as { message: string }).message).toBe(DEMO_READ_ONLY_MESSAGE);
    expect((await stored()).results).toEqual(before);
  });
});
