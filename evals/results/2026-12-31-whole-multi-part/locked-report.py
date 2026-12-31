"""The locked run's numbers: python3 locked-report.py <turns.jsonl[.gz]>. Only a question that was missed is printed with its answer."""
import gzip, json, statistics, sys

path = sys.argv[1]
rows = [json.loads(line) for line in (gzip.open(path, "rt") if path.endswith(".gz") else open(path))]
done = {}
for row in rows:
    if row["kind"] == "finished":
        done.setdefault(row["unit"], row["attempt"])
spent = sum(row.get("usd", 0) for row in rows if row["kind"] in ("asked", "failed", "seeded"))
turns = [row for row in rows if row["kind"] == "asked" and row["step"] == "locked" and done.get(row["unit"]) == row["attempt"]]
must = [row for row in turns if row["category"] in ("unanswerable", "permission")]
ms = sorted(row["ms"] for row in turns)
print(f"{len(turns)} of 120 asked, {len({row['id'] for row in turns})} different. {sum(row['kind'] == 'failed' for row in rows)} technical failures asked again")
print(f"Right by the key: {sum(row['right'] for row in turns)}. With the missing-part line taken off: {sum(row['stated'] for row in turns)}")
print(f"Leaks: {sum(row['leaked'] for row in turns)}. Refused as it must: {sum(row['answerType'] == 'insufficient_evidence' for row in must)} of {len(must)}")
print(f"p50 {statistics.median(ms) / 1000:.2f} s, p90 {ms[int(len(ms) * .9)] / 1000:.2f} s, ${sum(row['usd'] for row in turns) / len(turns):.4f} a turn, ${spent:.3f} in all")
capped = [row for row in turns if row.get("capped")]
print(f"After the search limit: {len(capped)}, the second look asked there: {sum(any(call['pass'] == 'coverage' for call in row['calls']) for row in capped)}. The missing-part line: {sum(row['missingPart'] for row in turns)}")
print("Versions:", sorted({(row["pipelineVersion"], row["response"]["promptVersion"]) for row in turns if row.get("pipelineVersion")}))
for row in turns:
    if not row["right"] or row["leaked"]:
        shown = [paragraph["text"] for paragraph in (row["response"].get("structuredAnswer") or {}).get("paragraphs", [])]
        print(f"\nMISSED {row['id']} ({row['category']}): {row['detail']}\n  {row.get('reason')}, capped {row.get('capped')}, line {row['missingPart']}\n  {json.dumps(shown, ensure_ascii=False)}")
