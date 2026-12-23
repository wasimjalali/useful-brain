"""How long Vectorize takes to show 1,000 new vectors, by how many requests carry them.

Three throwaway indexes, each seeded to about staging's size. Every round sends the
same 1,000 vectors three ways at once, one way per index, rotating between rounds.
A round ends when 21 ids spread over the write (first and last included) can be read back.

  python3 index-lag.py <work-dir> <rounds>     needs a signed-in wrangler
"""
import json, os, random, subprocess, sys, time
from concurrent.futures import ThreadPoolExecutor as Pool

WORK, ROUNDS = sys.argv[1], int(sys.argv[2])
INDEXES = [f"useful-brain-lag-test-{s}" for s in "abc"]
ARMS = {"50x20": 20, "5x200": 200, "1x1000": 1000}
SEED, NEW, DIMS = 18000, 1000, 1024
OUT = os.path.join(WORK, "runs.jsonl")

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

def run(arm, index, path, prefix, rnd):
    ids = [f"{prefix}-{i}" for i in range(0, NEW, 50)] + [f"{prefix}-{NEW - 1}"]
    start = time.time()
    wrangler("upsert", index, "--file", path, "--batch-size", str(ARMS[arm]))
    sent = time.time() - start
    first, every = wait_visible(index, ids, start)
    row = dict(round=rnd, arm=arm, index=index, sent_s=round(sent, 1),
               first_visible_s=first and round(first, 1), all_visible_s=every and round(every, 1))
    with open(OUT, "a") as f:
        f.write(json.dumps(row) + "\n")
    print(row, flush=True)

def seed(index, path):
    wrangler("create", index, "--dimensions", str(DIMS), "--metric", "cosine")
    wrangler("create-metadata-index", index, "--property-name", "acl_group", "--type", "string")
    start = time.time()
    wrangler("upsert", index, "--file", path, "--batch-size", "2000")
    _, took = wait_visible(index, ["seed-0", f"seed-{SEED // 2}", f"seed-{SEED - 1}"], start)
    print("seeded", index, took, flush=True)

base = write_file("seed.ndjson", "seed", SEED, 1)
with Pool(3) as pool:
    list(pool.map(lambda i: seed(i, base), INDEXES))
    for rnd in range(ROUNDS):
        path = write_file("new.ndjson", f"r{rnd}", NEW, 100 + rnd)
        jobs = [pool.submit(run, arm, INDEXES[(k + rnd) % 3], path, f"r{rnd}", rnd) for k, arm in enumerate(ARMS)]
        [j.result() for j in jobs]
