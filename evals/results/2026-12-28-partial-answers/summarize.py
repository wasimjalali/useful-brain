"""Prints what the gate needs from the runs in <out dir>: scores, partial answers, refusals and coverage additions.

python3 summarize.py <out dir>        (run.sh writes verify/partial-answers/out)
"""
import glob, json, os, re, sys

OUT = sys.argv[1]
SETS = {"partial": "tuning-partial-questions", "two": "tuning-two-document-questions", "tuning": "tuning-questions", "locked": "questions"}
REFUSAL = "I do not have enough retrieved evidence to answer that question."
MUST_REFUSE = {"unanswerable", "permission"}

def lines(path, tag):
    for line in open(path, encoding="utf8"):
        if line.startswith(tag + " {"):
            yield json.loads(line[len(tag) + 1:])

log = open(f"{OUT}/runs.txt", encoding="utf8").read().splitlines()
print("\n".join(line for line in log if line.startswith("base=")))
labels = {os.path.basename(folder) for folder in glob.glob(f"{OUT}/*-*-[0-9]")}
for line in log:
    if "STOPPED" in line and line.split()[0] not in labels:
        print(f"!! NOT FINISHED, don't read it: {line}")

for folder in sorted(glob.glob(f"{OUT}/*-*-[0-9]")):
    side, name, _ = os.path.basename(folder).rsplit("-", 2)
    questions = {q["id"]: q for q in json.load(open(f"content/brightwell/{SETS[name]}.json"))["questions"]}
    by_text = {q["query"]: q["id"] for q in questions.values()}
    summary = json.load(open(glob.glob(f"{folder}/live-summary*.json")[0]))
    results = {r["questionId"]: r for r in summary["results"]}
    trace = {by_text[t["question"]]: t for t in lines(f"{folder}/trace.txt", "TRACE")}
    raw = {by_text[t["question"]]: t["raw"] for t in lines(f"{folder}/trace.txt", "COVERRAW")}
    tally = {}
    for r in results.values():
        got = tally.setdefault(questions[r["questionId"]]["category"], [0, 0])
        got[0] += r["status"] == "pass"
        got[1] += 1
    passed = sum(r["status"] == "pass" for r in results.values())
    leaks = [i for i, r in results.items() if r["detail"].startswith("Retrieved forbidden")]
    print(f"\n===== {os.path.basename(folder)}: {passed}/{len(results)}, leaks {len(leaks)} {leaks}, p50 {summary['latency']['p50Ms']} ms")
    print("  " + ", ".join(f"{k} {p}/{n}" for k, (p, n) in sorted(tally.items())))
    stops = [line.split("STOPPED: ", 1)[1] for line in log if line.startswith(os.path.basename(folder) + " ") and "STOPPED" in line]
    print(f"  {summary['pipelineVersion'].split('|')[0]} {summary['pipelineVersion'].split('|')[-1]}, {summary['model']}, dirty {summary['harnessDirty']}")
    print(f"  !! MARKED: stopped {len(stops)} time(s) and resumed, no failed turn is scored" if stops else "  no failed model call")
    for stop in stops:
        print(f"     {stop[:230]}")
    asked = [t["question"] for t in lines(f"{folder}/trace.txt", "TRACE")]
    if len(asked) > len(set(asked)):
        print(f"  {len(asked) - len(set(asked))} turn(s) asked again; the last attempt is the one read here")
    broken = [i for i, t in trace.items() if t.get("coverError")]
    if broken:
        print(f"  !! coverage call failed in scored turns: {broken}")
    if len(trace) != len(results):
        print(f"  !! {len(trace)} traces for {len(results)} questions")
    for i, r in results.items():
        t, q = trace.get(i, {}), questions[i]
        partial = r.get("missingPart", False)
        draft = (t.get("rawFinal") or "").strip()
        found = [p for p in re.split(r"\n\s*\n", draft) if re.search(r"\[\d+\]", p)]
        lost = t.get("refusalFinal") and draft.endswith(REFUSAL) and len(found) >= 2 and not partial
        wrong = q["category"] in MUST_REFUSE and r["answerType"] != "insufficient_evidence"
        if partial or lost or wrong or r["status"] == "fail" or name == "partial":
            kind = "PARTIAL" if partial else "found facts refused" if lost else r["answerType"]
            print(f"  {i} {q['category']}: {r['status']}, {kind}{', MUST REFUSE' if wrong or (partial and q['category'] in MUST_REFUSE | {'trap'}) else ''}"
                  f"{', missing ' + str(r['missingFacts']) if r.get('missingFacts') else ''}; capped {t.get('refusalFinal')}; {r['detail'][:110]}")
            if partial or lost or wrong:
                print("     draft: " + draft.replace("\n", " / ")[:700])
        quotes = re.findall(r'"quote"\s*:\s*"((?:[^"\\]|\\.)*)"', raw.get(i, ""))
        if quotes:
            print(f"  {i} coverage returned {len(quotes)}: {q['query'][:200]}")
            print("     draft: " + (t.get("beforeCover") or "").replace("\n", " / ")[:500])
            kept, shown = (re.sub(r"\s+", " ", t.get(key) or "") for key in ("additions", "final"))
            for quote in quotes:
                text = re.sub(r"\s+", " ", json.loads(f'"{quote}"'))
                print(f"     {'DROPPED' if text not in kept else 'ADDED  ' if text in shown else 'REFUSED by the final check'} {text[:260]}")
