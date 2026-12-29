"""Prints what the gate reads: python3 summarize.py <run dir> [...]   (a dir with live-summary*.json, and trace.txt when there is one)"""
import glob, json, os, sys

for d in sys.argv[1:]:
    s = json.load(open(glob.glob(f"{d}/live-summary*.json")[0])); r = s["results"]
    tally = {}
    for x in r:
        got = tally.setdefault(x["category"], [0, 0]); got[0] += x["status"] == "pass"; got[1] += 1
    leaks = [x["questionId"] for x in r if x["detail"].startswith("Retrieved forbidden")]
    print(f"== {os.path.basename(d.rstrip('/'))}: {sum(x['status'] == 'pass' for x in r)}/{len(r)}, leaks {len(leaks)}, p50 {s['latency']['p50Ms']} p95 {s['latency']['p95Ms']} ms, {s['pipelineVersion'].split('|')[0]}, set {s['questionSetDigest'][:10]}, dirty {s['harnessDirty']}")
    print("  " + ", ".join(f"{k} {a}/{b}" for k, (a, b) in sorted(tally.items())))
    for x in r:
        if x["status"] != "pass": print(f"  FAIL {x['questionId']} {x['category']}: {x['detail'][:170]}")
        if x.get("missingPart"): print(f"  LINE {x['questionId']}")
    if not os.path.exists(f"{d}/trace.txt"): continue
    last, repairs = {}, 0
    for line in open(f"{d}/trace.txt"):
        if line.startswith("TRACE "): t = json.loads(line[6:]); last[t["question"]] = t
        repairs += line.startswith("REPAIRRAW ")
    added = [t for t in last.values() if t["final"] != t["beforeCover"]]
    print(f"  coverage ran {sum(t['covers'] for t in last.values())}, added to {len(added)}; repair calls {repairs}")
