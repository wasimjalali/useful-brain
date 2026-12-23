"""The same question in the order a real draft writes: the base copy, then the changed file (3 vectors).

Today the copy sends 50 requests of 20, 6 at a time. Uses the indexes index-lag.py seeded.


Three throwaway indexes, each seeded to about staging's size. Every round sends the
same 1,000 vectors three ways at once, one way per index, rotating between rounds.
A round ends when 21 ids spread over the write (first and last included) can be read back.

  python3 index-lag.py <work-dir> <rounds>     needs a signed-in wrangler
"""
import json, os, random, subprocess, sys, time
from concurrent.futures import ThreadPoolExecutor as Pool

WORK, ROUNDS = sys.argv[1], int(sys.argv[2])
INDEXES = [f"useful-brain-lag-test-{s}" for s in "abc"]
SEED, NEW, DIMS = 18000, 1000, 1024
OUT = os.path.join(WORK, "runs-real-order.jsonl")

def wrangler(*args, ok=True):
    r = subprocess.run(["npx", "wrangler", "vectorize", *args], capture_output=True, text=True, timeout=900)
    if ok and r.returncode:
        raise RuntimeError(f"{args[0]} failed: {(r.stderr or r.stdout)[-400:]}")
    return r.stdout

def write_file(name, prefix, count, seed):
    rng, path = random.Random(seed), os.path.join(WORK, name)
    with open(path, "w") as f:
        for i in range(count):
            v = ",".join(f"{rng.uniform(-1, 1):.2f}" for _ in range(DIMS))
            f.write(f'{{"id":"{prefix}-{i}","namespace":"{prefix}","metadata":{{"acl_group":"public"}},"values":[{v}]}}\n')
    return path

def visible(index, ids):
    # 20 ids per read, the binding's own limit when values come back.
    seen = 0
    for at in range(0, len(ids), 20):
        out = wrangler("get-vectors", index, "--ids", *ids[at:at + 20], ok=False)
        seen += sum(f'"{i}"' in out for i in ids[at:at + 20])
    return seen

def wait_visible(index, ids, start, limit=1500):
    first = None
    while time.time() - start < limit:
        seen = visible(index, ids)
        now = time.time() - start
        if seen and first is None:
            first = now
        if seen == len(ids):
            return first, now
        time.sleep(3)
    return first, None

def run(arm, index, rnd):
    prefix = f"o{rnd}"
    ids = [f"{prefix}-{i}" for i in range(0, NEW, 50)] + [f"{prefix}-{NEW - 1}"]
    start = time.time()
    if arm.startswith("50x20"):
        with Pool(6) as pool:
            list(pool.map(lambda p: wrangler("upsert", index, "--file", p), PARTS[rnd]))
    else:
        wrangler("upsert", index, "--file", os.path.join(WORK, f"o{rnd}.ndjson"), "--batch-size", "1000")
    copied = time.time() - start
    if arm.endswith("+file"):
        wrangler("upsert", index, "--file", os.path.join(WORK, f"o{rnd}-file.ndjson"))
        ids += [f"{prefix}f-{i}" for i in range(3)]
    sent = time.time() - start
    first, every = wait_visible(index, ids, start)
    row = dict(round=rnd, arm=arm, index=index, copied_s=round(copied, 1), sent_s=round(sent, 1),
               first_visible_s=first and round(first, 1), all_visible_s=every and round(every, 1))
    with open(OUT, "a") as f:
        f.write(json.dumps(row) + "\n")
    print(row, flush=True)

PARTS = {}
for rnd in range(ROUNDS):
    lines = open(write_file(f"o{rnd}.ndjson", f"o{rnd}", NEW, 200 + rnd)).readlines()
    write_file(f"o{rnd}-file.ndjson", f"o{rnd}f", 3, 300 + rnd)
    PARTS[rnd] = []
    for at in range(0, NEW, 20):
        PARTS[rnd].append(os.path.join(WORK, f"o{rnd}-part{at}.ndjson"))
        open(PARTS[rnd][-1], "w").writelines(lines[at:at + 20])
ORDER = ["50x20+file", "1x1000+file", "1x1000"]
with Pool(3) as pool:
    for rnd in range(ROUNDS):
        jobs = [pool.submit(run, arm, INDEXES[(k + rnd) % 3], rnd) for k, arm in enumerate(ORDER)]
        [j.result() for j in jobs]
