"""What changes between two replays: python3 compare.py <before.jsonl> <after.jsonl>. Spacing before a label doesn't count."""
import json, re, sys
before, after = ([json.loads(l) for l in open(p)] for p in sys.argv[1:3])
assert len(before) == len(after)
norm = lambda text: re.sub(r"\s*(\[\d+\])", r"\1", text)
groups, judged, refusals = {}, 0, 0
for b, a in zip(before, after):
    assert (b["run"], b["id"], b["draft"]) == (a["run"], a["id"], a["draft"])
    must = a["category"] in ("unanswerable", "permission")
    refusals += must
    judged += a["capped"] and "coverage" in a["calls"]
    if (norm(b["final"]), b["missingPart"], b["sum"]) != (norm(a["final"]), a["missingPart"], a["sum"]):
        key = (a["id"], "MUST REFUSE" if must else a["category"], "capped" if a["capped"] else "", norm(b["final"]), b["missingPart"], norm(a["final"]), a["missingPart"])
        groups.setdefault(key, []).append(a["run"])
print(f"{len(after)} turns, {refusals} must be refused. {sum(map(len, groups.values()))} answers change. The new question to the coverage pass after a cap: {judged} turns")
print(f"Model calls after the draft: {sum(len(b['calls']) for b in before)} before, {sum(len(a['calls']) for a in after)} after")
for (qid, category, capped, was, line_was, now, line_now), runs in sorted(groups.items()):
    print(f"\n## {qid} ({category}) {capped} x{len(runs)}: {', '.join(sorted(set(runs)))}\nBEFORE (line {line_was}):\n{was}\nAFTER (line {line_now}):\n{now}")
