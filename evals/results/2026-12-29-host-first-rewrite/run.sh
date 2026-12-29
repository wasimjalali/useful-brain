#!/usr/bin/env bash
# Runs model and host mode against one local Brain, a pair at a time, on the 100 tuning questions, and stops at the
# first pair that misses the gate (score.ts). Local only: the Brain runs on loopback identity. Run it from the repo:
#   HEAVY_MAX_SECONDS=10800 ~/.agents/tools/heavy-lock.sh evals/results/2026-12-29-host-first-rewrite/run.sh 1
#   ... run.sh 2 3
# Finished runs are skipped and a stopped one goes on where it stopped, so the same command resumes. The first call
# makes a throwaway checkout in verify/host-first-rewrite/brain: 76c5088d (or COMMIT=<sha>) with app-and-harness.patch,
# which holds host mode's rewrite and the eval's switch, and trace.patch. Every pair must measure that same commit.
# The runs kept here measured 0417706f, the same code before it was taken out of the branch.
set -euo pipefail
[ $# -gt 0 ] || { echo "usage: run.sh <pair> [<pair> ...]" >&2; exit 2; }
HERE="$(cd "$(dirname "$0")" && pwd)"; ROOT="$(git -C "$HERE" rev-parse --show-toplevel)"
WORK="$ROOT/verify/host-first-rewrite"; BRAIN="$WORK/brain"; OUT="$WORK/out"; STATE="$WORK/state"
BIN="$ROOT/node_modules/.bin"; PORT="${PORT:-8798}"; URL="http://127.0.0.1:$PORT"; LOG="$OUT/brain.txt"
COMMIT="$(git -C "$ROOT" rev-parse "${COMMIT:-76c5088d}^{commit}")"
mkdir -p "$OUT/questions" "$STATE"
# Workers AI allows 20 DeepSeek calls a minute on the account, so two evals at once stop each other.
if pgrep -f "live-[a-z-]*eval.ts" > /dev/null; then echo "another live eval is running" >&2; exit 75; fi
if lsof -ti "tcp:$PORT" -sTCP:LISTEN > /dev/null 2>&1; then echo "port $PORT is in use" >&2; exit 1; fi

if [ ! -d "$BRAIN" ]; then
  git -C "$ROOT" worktree add -q --detach "$BRAIN" "$COMMIT"
  git -C "$BRAIN" apply --index "$HERE/app-and-harness.patch"
  git -C "$BRAIN" apply --index "$HERE/trace.patch"
  git -C "$BRAIN" commit -q -m "test: trace each turn for a local eval" -m "Verified: nothing, a local throwaway commit"
fi
if [ "$(git -C "$BRAIN" rev-parse HEAD~1)" != "$COMMIT" ]; then
  echo "$BRAIN measures $(git -C "$BRAIN" rev-parse --short HEAD~1), not ${COMMIT:0:8}: set COMMIT to it, or start over without $WORK" >&2; exit 1
fi

cd "$BRAIN"
for db in corpus operations; do
  CI=true "$BIN/wrangler" d1 migrations apply "useful-brain-$db-development" --local --persist-to "$STATE" \
    -c workers/brain/wrangler.jsonc > "$OUT/migrate-$db.txt" 2>&1
done
# Early paragraphs give the time to the first word. Both modes run with them on.
"$BIN/wrangler" dev --config workers/brain/wrangler.jsonc --port "$PORT" --ip 127.0.0.1 --persist-to "$STATE" \
  --var EARLY_PARAGRAPHS:on > "$LOG" 2>&1 &
pid=$!; tracing=""; from=1
save_trace() { # what the Brain logged since the last save, into the current run's trace
  [ -n "$tracing" ] || return 0
  tail -n "+$from" "$LOG" | grep -oE "TRACE \{.*\}" >> "$tracing" || true
  from=$(($(wc -l < "$LOG") + 1))
}
trap 'save_trace; pkill -P $pid 2>/dev/null || true; kill $pid 2>/dev/null || true; wait $pid 2>/dev/null || true' EXIT
until curl -sf "$URL/health" > /dev/null 2>&1; do
  kill -0 "$pid" 2>/dev/null || { tail -20 "$LOG" >&2; exit 1; }
  sleep 1
done

run() { # <label> <question file> <mode>: one set in one mode, into $OUT/<label>
  local label="$1" mode="$3" tries=0 started status
  local questions="$OUT/questions/$label.json" live="$BRAIN/eval-output/brightwell/tuning/$label"
  [ -d "$OUT/$label" ] && { echo "$label is done, skipping"; return 0; }
  # A file name of its own gives each run its own checkpoint, so --resume never picks up another run's.
  cp "$2" "$questions"
  from=$(($(wc -l < "$LOG") + 1)); tracing="$OUT/$label.trace.txt"
  while :; do
    started=$(date -u +%FT%TZ); status=0
    "$BIN/jiti" src/lib/eval/live-brightwell-eval.ts --live "$URL" --effort high --first-search "$mode" --pace 10 \
      --questions "$questions" --resume > "$OUT/$label.stdout.json" 2>> "$OUT/$label.stderr.txt" || status=$?
    save_trace
    [ "$status" -eq 0 ] && break
    echo "$label started=$started ended=$(date -u +%FT%TZ) STOPPED: $(tail -1 "$OUT/$label.stderr.txt" | cut -c1-300)" | tee -a "$OUT/runs.txt" >&2
    tries=$((tries + 1))
    # A failed model call is mostly the per-minute limit: let the minute pass, then resume.
    if [ "$tries" -ge 8 ] || ! kill -0 "$pid" 2>/dev/null; then exit "$status"; fi
    sleep 75
  done
  echo "$label commit=${COMMIT:0:8} started=$started ended=$(date -u +%FT%TZ) finished" | tee -a "$OUT/runs.txt"
  mkdir "$OUT/$label.part"
  for kind in live-checkpoint live-summary findings; do cp "$live/$kind".*.json "$OUT/$label.part/$kind.json"; done
  mv "$tracing" "$OUT/$label.part/trace.txt"; tracing=""
  mv "$OUT/$label.part" "$OUT/$label"
}

# Four questions a mode, never scored: they seed and warm a fresh Brain and prove both modes run before the real spend.
for mode in model host; do run "warm-$(date +%s)-$mode" "$HERE/warm-questions.json" "$mode"; done
grep -q '"thin":true' "$OUT"/warm-*-host/trace.txt || { echo "the warm-up never took the thin path" >&2; exit 1; }

two=content/brightwell/tuning-two-document-questions.json; tuning=content/brightwell/tuning-questions.json
for pair in "$@"; do
  # Each mode goes first on one set, and the order flips every pair, so drift favours neither.
  if [ $((pair % 2)) -eq 1 ]; then a=model; b=host; else a=host; b=model; fi
  run "$a-two-$pair" "$two" "$a"; run "$b-two-$pair" "$two" "$b"
  run "$b-tuning-$pair" "$tuning" "$b"; run "$a-tuning-$pair" "$tuning" "$a"
  "$BIN/jiti" "$HERE/score.ts" "$OUT" "$pair" || { echo "pair $pair misses the gate: stopping" >&2; exit 3; }
done
