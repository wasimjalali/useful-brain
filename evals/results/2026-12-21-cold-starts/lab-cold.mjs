// First-request cost on a brand-new workerd process per sample, variants interleaved so drift hits all alike.
import { spawn } from "node:child_process";
import { copyFileSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import { gzipSync } from "node:zlib";
const L = "test-results/lab"; const D = "/tmp/lab-cold"; mkdirSync(D, { recursive: true });
const req = createRequire(createRequire(import.meta.url).resolve("wrangler/package.json"));
const workerd = join(dirname(req.resolve("workerd/package.json")), "bin/workerd");
const files = { "web-a": "web-a/worker.js", "web-b": "web-b/worker.js", "web-c": "web-c/worker.js", "web-d": "web-d/worker.js", "brain-a": "brain-a/index.js", "brain-b": "brain-b/index.js", "brain-c": "brain-c/index.js", "brain-d": "brain-d/index.js" };
for (const [n, f] of Object.entries(files)) { copyFileSync(join(L, f), join(D, `${n}.js`)); const b = readFileSync(join(L, f)); console.log(n, "bytes", b.length, "gzip", gzipSync(b).length); }
writeFileSync(join(D, "empty.js"), `export default { fetch: () => new Response("ok") }`);
writeFileSync(join(D, "stub.js"), `export default { fetch: (r) => new URL(r.url).pathname === "/workspace" ? Response.json({ companyName: "Brightwell", productName: "Useful Brain" }) : new Response("ok") }`);
const vars = { RUNTIME_ENV: "staging", IDENTITY_MODE: "session", RESOURCES_PROVISIONED: "true", LOOPBACK_RUNTIME: "false", WRANGLER_ACCESS_DEV: "false" };
const cfg = (name) => { const text = Object.entries(vars).map(([k, v]) => `(name = "${k}", text = "${v}")`).join(", ");
  writeFileSync(join(D, `${name}.capnp`), `using Workerd = import "/workerd/workerd.capnp";
const config :Workerd.Config = (services = [(name = "main", worker = .main), (name = "stub", worker = .stub)], sockets = [(name = "http", address = "127.0.0.1:0", http = (), service = "main")]);
const main :Workerd.Worker = (modules = [(name = "${name}.js", esModule = embed "${name}.js")], compatibilityDate = "2026-08-26", compatibilityFlags = ["nodejs_compat", "global_fetch_strictly_public"], bindings = [${text}, (name = "BRAIN", service = "stub"), (name = "ASSETS", service = "stub")]);
const stub :Workerd.Worker = (modules = [(name = "stub.js", esModule = embed "stub.js")], compatibilityDate = "2026-08-26");`); };
[...Object.keys(files), "empty"].forEach(cfg);
const cases = [["empty", "/"], ...["a", "b", "c", "d"].flatMap((v) => [[`web-${v}`, "/login"], [`web-${v}`, "/api/health"]]), ...["a", "b", "c", "d"].map((v) => [`brain-${v}`, "/health"])];
const out = new Map(cases.map((c) => [c.join(" "), { up: [], first: [], third: [], status: new Set() }]));
async function sample([name, path]) {
  const t0 = performance.now(); const p = spawn(workerd, ["serve", join(D, `${name}.capnp`), "--control-fd=3"], { stdio: ["ignore", "ignore", "inherit", "pipe"] });
  const port = await new Promise((ok, no) => { let s = ""; p.stdio[3].on("data", (d) => { s += d; const m = /"port":\s*(\d+)/.exec(s); if (m) ok(m[1]); }); p.on("exit", (c) => no(new Error(`${name} exited ${c}`))); });
  const up = performance.now() - t0; const o = out.get(`${name} ${path}`); const t = [];
  for (let i = 0; i < 3; i++) { const a = performance.now(); const r = await fetch(`http://127.0.0.1:${port}${path}`); const body = await r.text(); t.push(performance.now() - a); if (!o.status.has(r.status)) { o.status.add(r.status); if (r.status >= 400) console.log(name, path, r.status, body.slice(0, 200)); } }
  o.up.push(up); o.first.push(t[0]); o.third.push(t[2]); p.removeAllListeners("exit"); const gone = new Promise((r) => p.on("exit", r)); p.kill("SIGKILL"); await gone;
}
for (let i = 0; i < 15; i++) for (const c of i % 2 ? cases : [...cases].reverse()) await sample(c);
const mid = (v) => { const s = [...v].sort((a, b) => a - b); return `p50 ${s[s.length >> 1].toFixed(0)} (${s[0].toFixed(0)} to ${s.at(-1).toFixed(0)})`.padEnd(24); };
for (const [n, v] of out) console.log(n.padEnd(20), "up", mid(v.up), "first request", mid(v.first), "third", mid(v.third), "status", [...v.status].join());
