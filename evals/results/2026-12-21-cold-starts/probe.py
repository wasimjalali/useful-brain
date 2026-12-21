"""Interleaved TTFB probe. usage: probe.py new|keep ROUNDS GAP path...  At most 60 requests a run."""
import http.client, json, re, ssl, sys, time
mode, rounds, gap, paths = sys.argv[1], int(sys.argv[2]), float(sys.argv[3]), sys.argv[4:]
assert rounds * len(paths) <= 60
host = re.search(r'"pattern": "(brain-app[^"]+)"', open("wrangler.jsonc").read()).group(1)
ctx = ssl.create_default_context(); conn = None; out = {p: [] for p in paths}
for r in range(rounds):
    t0 = time.time()
    for p in paths:
        if mode == "new" or conn is None:
            conn = http.client.HTTPSConnection(host, context=ctx, timeout=20); conn.connect()
        a = time.perf_counter(); conn.request("GET", p, headers={"User-Agent": "curl/8.7.1", "Accept": "*/*"})
        res = conn.getresponse(); ttfb = (time.perf_counter() - a) * 1000; res.read()
        out[p].append((round(ttfb), res.status, (res.getheader("cf-ray") or "-").split("-")[-1]))
        if mode == "new": conn.close(); conn = None
    time.sleep(max(0, gap - (time.time() - t0)))
print(mode, "gap", gap)
for p, v in out.items():
    ms = sorted(x[0] for x in v)
    print(f"{p[:44]:44} n={len(ms)} p50={ms[len(ms)//2]} max={ms[-1]} slow(>=250)={sum(m>=250 for m in ms)} status={sorted({x[1] for x in v})} colo={sorted({x[2] for x in v})}")
    print("   ", [x[0] for x in v])
