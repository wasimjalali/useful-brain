"""Lists each turn whose final answer differs between two replays, grouped when the texts are the same.
  python3 evals/results/2026-12-29-coverage-additions/compare.py verify/main.jsonl verify/<other>.jsonl
"""
import json, sys

before, after = ([json.loads(line) for line in open(path)] for path in sys.argv[1:3])
groups = {}
for a, b in zip(before, after, strict=True):
    assert (a["run"], a["question"], a["draft"]) == (b["run"], b["question"], b["draft"])
    if (a["final"], a["missingPart"]) != (b["final"], b["missingPart"]):
        groups.setdefault((a["set"], a["id"], a["question"], a["draft"], a["final"], b["final"]), []).append(a["run"].split("/")[-1])
for (name, qid, question, draft, was, now), runs in sorted(groups.items()):
    print(f"## {name} {qid}, {len(runs)}x: {', '.join(runs)}\nQ: {question}\nDRAFT\n{draft}\nBEFORE\n{was}\nAFTER\n{now}\n")
print(f"{len(before)} turns, {sum(map(len, groups.values()))} answers differ")
