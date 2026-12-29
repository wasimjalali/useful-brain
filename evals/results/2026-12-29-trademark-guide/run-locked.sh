#!/usr/bin/env bash
# One locked Brightwell run (120 questions, paid) on this checkout's commit, then the rule check. On a Mac, run it
# through the heavy lock. Usage: run-locked.sh <1|2>     output: verify/trademark-guide/locked/run-<n>/
#
# Its port and D1 state are its own; a fresh state is seeded by the harness. A turn with a failed model call or search
# stops the harness unscored: this waits out the minute and resumes, up to 8 times. The same command also resumes.
set -euo pipefail
case "${1:-}" in 1 | 2) RUN="run-$1" ;; *) echo "usage: run-locked.sh <1|2>" >&2; exit 2 ;; esac
HERE="$(cd "$(dirname "$0")" && pwd)"; ROOT="$(git -C "$HERE" rev-parse --show-toplevel)"
WORK="$ROOT/verify/trademark-guide/locked"; STATE="$WORK/state"; PORT="${PORT:-8799}"; URL="http://127.0.0.1:$PORT"
BIN="$ROOT/node_modules/.bin"; LIVE="$ROOT/eval-output/brightwell/locked"; LOG="$WORK/$RUN.brain.txt"
[ -d "$WORK/$RUN" ] && { echo "$RUN is done"; exec node "$HERE/check-locked.mjs" "$WORK/$RUN"; }
# Workers AI allows 20 DeepSeek calls a minute on the account, so two evals at once stop each other.
if pgrep -f "live-[a-z-]*eval.ts" > /dev/null; then echo "another live eval is running" >&2; exit 75; fi
if lsof -ti "tcp:$PORT" -sTCP:LISTEN > /dev/null 2>&1; then echo "port $PORT is in use" >&2; exit 75; fi
cd "$ROOT"
[ -z "$(git status --porcelain)" ] || { echo "uncommitted changes: the run must measure a commit" >&2; exit 1; }
mkdir -p "$STATE"
commit="$(git rev-parse HEAD)"
[ -f "$WORK/commit.txt" ] || echo "$commit" > "$WORK/commit.txt"
[ "$(cat "$WORK/commit.txt")" = "$commit" ] || { echo "the first run measured $(cat "$WORK/commit.txt"), this is $commit" >&2; exit 1; }

for db in corpus operations; do
  CI=true "$BIN/wrangler" d1 migrations apply "useful-brain-$db-development" --local --persist-to "$STATE" \
    -c workers/brain/wrangler.jsonc > "$WORK/migrate-$db.txt" 2>&1
done
"$BIN/wrangler" dev --config workers/brain/wrangler.jsonc --port "$PORT" --ip 127.0.0.1 --persist-to "$STATE" >> "$LOG" 2>&1 &
pid=$!
trap 'pkill -P $pid 2>/dev/null || true; kill $pid 2>/dev/null || true; wait $pid 2>/dev/null || true' EXIT
until curl -sf "$URL/health" > /dev/null 2>&1; do
  kill -0 "$pid" 2>/dev/null || { tail -20 "$LOG" >&2; exit 1; }
  sleep 1
done

# The harness always writes to the same folder, so only this run's own stopped files may be resumed.
if [ "$(cat "$WORK/current.txt" 2>/dev/null)" != "$RUN" ]; then rm -rf "$LIVE"; echo "$RUN" > "$WORK/current.txt"; fi
for try in 1 2 3 4 5 6 7 8; do
  flags=(); [ -d "$LIVE" ] && flags=(--resume)
  started="$(date -u +%FT%TZ)"; status=0
  "$BIN/jiti" src/lib/eval/live-brightwell-eval.ts --live "$URL" --effort high --pace 10 ${flags[@]+"${flags[@]}"} \
    > "$WORK/$RUN.stdout.json" 2>> "$WORK/$RUN.stderr.txt" || status=$?
  echo "$RUN commit=${commit:0:8} started=$started ended=$(date -u +%FT%TZ) status=$status" | tee -a "$WORK/runs.txt"
  [ "$status" -eq 0 ] && break
  tail -1 "$WORK/$RUN.stderr.txt" | cut -c1-300 >&2
  if [ "$try" -eq 8 ] || ! kill -0 "$pid" 2>/dev/null; then exit "$status"; fi
  sleep 75
done
mkdir "$WORK/$RUN.part"
cp "$LIVE"/live-summary*.json "$LIVE"/findings*.json "$WORK/$RUN.part/"
mv "$WORK/$RUN.part" "$WORK/$RUN"
node "$HERE/check-locked.mjs" "$WORK/$RUN"
