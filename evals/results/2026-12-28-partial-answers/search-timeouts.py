"""Shows which call was waiting each time Workers AI ran past a deadline, from Brain's local state. Free, reads only.

python3 search-timeouts.py verify/partial-answers

A search embeds the query, asks Vectorize, loads the passages from D1, then reranks them, all within 10 s. The local
trace store times each D1 read, so a search whose passages were loaded was waiting on the reranker.
"""
import calendar, collections, glob, re, sqlite3, sys, time

WORK = sys.argv[1]
READS = {"FROM chunks_fts": "start", "SELECT c.chunk_id, c.document_id, c.heading": "loaded", "SELECT document_id, title FROM document_catalog": "done"}

def database(kind):
    path = next(f for f in glob.glob(f"{WORK}/state/v3/{kind}/*.sqlite") if "metadata" not in f and (kind[:2] != "d1" or tables(f)))
    return sqlite3.connect(f"file:{path}?mode=ro", uri=True)

def tables(path):
    return sqlite3.connect(f"file:{path}?mode=ro", uri=True).execute("SELECT 1 FROM sqlite_master WHERE name = 'service_health_events'").fetchone()

events = [at for (at,) in database("d1/miniflare-D1DatabaseObject").execute("SELECT at FROM service_health_events WHERE code = 'timeout' ORDER BY at")]
turns = collections.defaultdict(lambda: {"reads": [], "slowest": 0})
for trace, start, took, name, attributes in database("observability/miniflare-wobs-trace-store").execute(
    "SELECT trace_id, start_ms, coalesce(duration_ms, 0), name, cast(attributes AS blob) FROM spans WHERE kind IN ('d1', 'http') ORDER BY start_ms"):
    turn, text = turns[trace], (attributes or b"").decode("latin1")
    if name == "POST":
        turn["from"], turn["to"] = start, start + took
    for sql, step in READS.items():
        if sql in text:
            turn["reads"].append((step, start))
            turn["slowest"] = max(turn["slowest"], took)

def ms(text):
    return calendar.timegm(time.strptime(text, "%Y-%m-%dT%H:%M:%SZ")) * 1000

for line in open(f"{WORK}/out/runs.txt", encoding="utf8"):
    run = re.match(r"(\S+) pace=\d+ started=(\S+) ended=(\S+)", line)
    if not run:
        continue
    first, last = ms(run[2]), ms(run[3]) + 1000
    mine = [t for t in turns.values() if t["reads"] and first <= t.get("from", 0) <= last]
    waiting, together, sent = collections.Counter(), 0, []
    for at in (e for e in events if first <= e <= last):
        turn = next((t for t in mine if t["from"] <= at <= t["to"]), None)
        starts = [s for step, s in turn["reads"] if step == "start" and 9000 < at - s < 11000] if turn else []
        if not starts:
            waiting["not in a search"] += 1
            continue
        loaded = sum(step == "loaded" and starts[0] <= s < at for step, s in turn["reads"])
        waiting["reranker" if loaded >= len(starts) else "embedding or Vectorize"] += 1
        together += len(starts) > 1
        sent.append(time.strftime("%H:%M", time.gmtime(starts[0] / 1000)))
    print(f"{run[1]}: {len(mine)} turns, {sum(waiting.values())} timeouts {dict(waiting)}, {together} in searches sent together, "
          f"slowest D1 read in a search {max((t['slowest'] for t in mine), default=0)} ms, at {' '.join(sent) or '-'}")
