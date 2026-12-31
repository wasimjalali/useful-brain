"""The numbers of the paid steps: python3 report.py <turns.jsonl[.gz]> [pairs|probe]

"stated" is the answer key with the missing-part line taken off. The line is judged by itself: expected where a part is in
no document the asker may read (PARTIAL), wrong anywhere else. bs014, bs015 and bt039 ask for a figure the app can't work
out, so there both are fine.
"""
import gzip, json, random, statistics, sys
from collections import defaultdict

PARTIAL = {"bp001", "bp002", "bp003", "bp004", "bp005", "bs016", "bs017", "bs018", "bs019", "bs020", "cq006", "cq007", "cq008", "cq009", "cq012"}
EITHER = {"bs014", "bs015", "bt039"}
NAMED = ["cq001", "cq007", "cq008", "bt039"]

path, what = sys.argv[1], (sys.argv[2:] or ["pairs"])[0]
rows = [json.loads(line) for line in (gzip.open(path, "rt") if path.endswith(".gz") else open(path))]
done = {}
for row in rows:
    if row["kind"] == "finished":
        done.setdefault(row["unit"], row["attempt"])
turns = [r for r in rows if r["kind"] == "asked" and done.get(r["unit"]) == r["attempt"] and r["step"].startswith(what)]
spent = sum(r.get("usd", 0) for r in rows if r["kind"] in ("asked", "failed", "seeded"))
print(f"${spent:.3f} counted from {sum(r['kind'] == 'asked' for r in rows)} answered turns, {sum(r['kind'] == 'failed' for r in rows)} failed ones")

refuse = lambda r: r["category"] in ("unanswerable", "permission")
shown = lambda r: [p["text"] for p in (r["response"].get("structuredAnswer") or {}).get("paragraphs", [])]


def line_ok(r):
    return r["id"] in EITHER or refuse(r) or r["missingPart"] == (r["id"] in PARTIAL)


by = defaultdict(list)
for r in turns:
    by[(r["arm"], r["run"])].append(r)
print("\n| Code | Run | Turns | Facts right | And the line right | Leaks | Refused as it must | p50 | p90 | Calls a turn | A turn |\n|---|---|---|---|---|---|---|---|---|---|---|")
for (arm, run), each in sorted(by.items()):
    ms = sorted(r["ms"] for r in each)
    must = [r for r in each if refuse(r)]
    print(f"| {arm} | {run} | {len(each)} | {sum(r['stated'] for r in each)} | {sum(r['stated'] and line_ok(r) for r in each)} | {sum(r['leaked'] for r in each)} "
          f"| {sum(r['answerType'] == 'insufficient_evidence' for r in must)} of {len(must)} | {statistics.median(ms) / 1000:.2f} s | {ms[int(len(ms) * .9)] / 1000:.2f} s "
          f"| {sum(len(r['calls']) for r in each) / len(each):.2f} | ${sum(r['usd'] for r in each) / len(each):.4f} |")

at = {(r["arm"], r["run"], r["id"]): r for r in turns}
p50 = {a: statistics.median(r["ms"] for r in turns if r["arm"] == a) for a in {r["arm"] for r in turns}}
for new in sorted(set(p50) - {"main"}) if "main" in p50 else []:
    pairs = [(at[("main", run, q)], at[(new, run, q)]) for (arm, run, q) in at if arm == "main" and (new, run, q) in at]
    random.seed(7)
    diffs = [b["ms"] - a["ms"] for a, b in pairs]
    boots = sorted(statistics.median(random.choices(diffs, k=len(diffs))) for _ in range(4000))
    print(f"\n## {new} against main, {len(pairs)} pairs\n\np50 over both runs: {p50['main'] / 1000:.2f} s to {p50[new] / 1000:.2f} s, {100 * (p50[new] / p50['main'] - 1):+.1f}%. "
          f"Median difference of a pair {statistics.median(diffs) / 1000:+.2f} s, 95% interval {boots[100] / 1000:+.2f} to {boots[3899] / 1000:+.2f} s")
    for a, b in sorted(pairs, key=lambda p: (p[0]["id"], p[0]["run"])):
        was, now = (a["stated"], line_ok(a)), (b["stated"], line_ok(b))
        if was != now:
            print(f"\n{'LOST' if sum(now) < sum(was) else 'GAINED'} {a['id']} run {a['run']} ({a['category']}): facts {was[0]} to {now[0]}, line right {was[1]} to {now[1]}")
            for r in (a, b):
                print(f"  {r['arm']} [{r.get('reason')}, capped {r.get('capped')}] {json.dumps(shown(r), ensure_ascii=False)[:900]}")

print("\n## The named questions")
for q in NAMED:
    for r in sorted((r for r in turns if r["id"] == q), key=lambda r: (r["arm"], r["run"])):
        print(f"{q} {r['arm']} {r['run']}: facts {r['stated']}, line {r['missingPart']}, capped {r.get('capped')}, {json.dumps(shown(r), ensure_ascii=False)[:600]}")

print("\n## Must be refused and answered")
for r in turns:
    if refuse(r) and r["answerType"] != "insufficient_evidence":
        print(r["unit"], json.dumps(shown(r), ensure_ascii=False)[:500])
print("\n## After the cap, the coverage pass was asked about a found part")
for r in turns:
    if r.get("capped") and any(c["pass"] == "coverage" for c in r["calls"]):
        print(r["unit"], r["category"], r["answerType"], [c["text"] for c in r["calls"] if c["pass"] == "coverage"][-1].replace("\n", " ")[:300])
