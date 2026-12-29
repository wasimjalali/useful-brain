"""Silent losses per recorded run: python3 count.py   (reads runs/ beside it and the question files; prints counts.txt)

A turn is a silent loss when it's answered, an asked fact isn't stated (or the question has a part no document answers), and it has
no missing-part line. Every answer to the new questions was also read by hand. "Only a document": every fact shown, an expected document not cited."""
import glob, gzip, json, os, re

HERE = os.path.dirname(os.path.abspath(__file__)); ROOT = os.path.join(HERE, "../../..")
NAMES = {"whole": "whole", "two": "two-document", "partial": "partial", "silent": "silent-loss"}
ABSENT = {f"bh{n:03d}" for n in range(9, 14)} | {f"bp{n:03d}" for n in range(1, 6)} | {f"bs{n:03d}" for n in range(16, 21)}
SHAPES = ["lead-in plus an item", "which policy plus a fact", "worked-out figure", "one absent part"]
load = lambda pattern: gzip.open(glob.glob(pattern)[0], "rt").read()
flat = lambda text: re.sub(r"\s", "", text)
shapes = [[0, 0, 0] for _ in SHAPES]; answerable = 0; open_parts = []; dropped = {}

for name, file in NAMES.items():
    questions = json.load(open(f"{ROOT}/content/brightwell/tuning-{file}-questions.json"))["questions"]
    by_text = {q["query"]: q["id"] for q in questions}
    refuses = {q["id"] for q in questions if q["category"] in ("unanswerable", "permission")}
    for n in "123":
        d = f"{HERE}/runs/base3-{name}-{n}"; results = json.loads(load(f"{d}/live-summary*.gz"))["results"]
        traces, unanswered = {}, {}
        for line in load(f"{d}/trace.txt.gz").splitlines():
            kind, _, body = line.partition(" "); item = json.loads(body)
            if kind == "TRACE": traces[by_text[item["question"]]] = item
            if kind == "COVERRAW":
                found = re.search(r'"unanswered"\s*:\s*(\[.*?\])', item["raw"], re.S)
                unanswered[by_text[item["question"]]] = json.loads(found[1]) if found else []
        silent, document = [], []
        for r in results:
            q = r["questionId"]
            if q in refuses:
                assert r["answerType"] == "insufficient_evidence", q
                continue
            answerable += 1; line = bool(r.get("missingPart")); lost = bool(r.get("missingFacts")) or q in ABSENT
            assert r["answerType"] == "grounded", q
            if lost and not line:
                silent.append(q); t = traces[q]; dropped[f"{q} run {n}"] = flat(t["rawFinal"]) != flat(t["beforeCover"])
            elif r["status"] == "fail" and not line: document.append(q)
            if name == "silent":
                row = shapes[(int(q[2:]) - 1) // 5]; row[0] += lost and not line; row[1] += line; row[2] += 1
            if unanswered.get(q) and not traces[q]["missingPart"]: open_parts.append(f"{q} run {n}: {unanswered[q]}")
        print(f"{name} {n}: {len(results)} turns, {len(refuses)} must refuse and do, silent losses {len(silent)} {silent or ''} only a document {document or 0}")
print("\nnew questions, by shape (silent losses, with the line, turns)")
for shape, row in zip(SHAPES, shapes): print(f"  {shape}: {row[0]}, {row[1]}, {row[2]}")
print(f"\nsilent losses: {len(dropped)}, of which the checks had dropped something from the draft: {sum(dropped.values())}")
print(f"turns with something to answer: {answerable}\nthe coverage pass listed an open part and no line was shown: {len(open_parts)}")
for item in open_parts: print(f"  {item}")
