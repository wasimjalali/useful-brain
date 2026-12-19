// Usage (Aside REPL, signed in to the target): define BASE, PATHS and N, then paste this file. Prints one JSON line per path.
const tabsNow = await listBrowserTabs();
for (const x of tabsNow.filter(x => x.url.includes('brain-app.usefulbuild.com'))) { try { await closeTab(await attachBrowserTab(x.targetId)); } catch {} }
const out = {};
for (const p of PATHS) {
  const rows = [];
  for (let i = 0; i < N; i++) {
    const t0 = performance.now();
    const res = await fetch(BASE + p + (p.includes('?') ? '&' : '?') + 'bench=' + Date.now(), { headers: { accept: 'text/html' } });
    const t1 = performance.now();
    const body = await res.text();
    const t2 = performance.now();
    rows.push({ status: res.status, url: res.url.replace(BASE, ''), ttfb: t1 - t0, total: t2 - t0, bytes: body.length, login: body.includes('Sign in to') });
  }
  const tot = rows.map(r => r.total).sort((a, b) => a - b);
  const q = f => Math.round(tot[Math.min(tot.length - 1, Math.floor(f * tot.length))]);
  out[p] = { status: rows[0].status, landed: rows[0].url.split('?')[0], login: rows.some(r => r.login), statuses: [...new Set(rows.map(r => r.status))], landedAll: [...new Set(rows.map(r => r.url.split('?')[0]))], bytesRange: [Math.min(...rows.map(r => r.bytes)), Math.max(...rows.map(r => r.bytes))], p50: q(0.5), p90: q(0.9), min: Math.round(tot[0]), max: Math.round(tot.at(-1)), over400: tot.filter(x => x > 400).length, bytes: rows[0].bytes, all: tot.map(Math.round) };
  console.log(p, JSON.stringify(out[p]));
}
