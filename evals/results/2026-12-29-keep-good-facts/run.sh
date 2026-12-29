#!/usr/bin/env bash
# Runs this branch's side of the gate in evals/system-evals/2026-12-29-keep-good-facts.md. From any directory:
#   HEAVY_MAX_SECONDS=3600 ~/.agents/tools/heavy-lock.sh evals/results/2026-12-29-keep-good-facts/run.sh tuning
#   ... then locked 1, then locked 2. `clean` removes the checkouts and the local state.
#
# The Brain runs from a checkout of this branch with trace.patch, which only logs. The questions and the scorer come
# from PR #455's own checkout (KEY_SHA), so both sides are scored with the same key and nothing is merged.
# The harness stops on a turn with a failed model call, unscored. The same command resumes that run.
set -euo pipefail
HERE="$(cd "$(dirname "$0")" && pwd)"
ROOT="$(git -C "$HERE" rev-parse --show-toplevel)"
WORK="$ROOT/verify/keep-good-facts"; STATE="$WORK/state"; OUT="$WORK/out"; KEY="$WORK/key"; BRAIN="$WORK/brain"
KEY_SHA=b85b2f73; PORT=8791; LIVE="$KEY/eval-output/brightwell"
WRANGLER="$ROOT/node_modules/.bin/wrangler"; JITI="$ROOT/node_modules/.bin/jiti"

prepare() {
  mkdir -p "$OUT" "$STATE"
  if [ -f "$WORK/feature" ]; then
    git -C "$ROOT" diff --quiet "$(cat "$WORK/feature")" HEAD -- src workers content && return
    echo "src, workers or content changed since the Brain was made: run 'run.sh clean' and name the new runs apart" >&2; exit 1
  fi
  git -C "$ROOT" worktree add -q --detach "$KEY" "$KEY_SHA"
  git -C "$ROOT" worktree add -q --detach "$BRAIN" HEAD
  git -C "$BRAIN" apply --index "$HERE/trace.patch"
  git -C "$BRAIN" commit -q -m "test: log drafts for a local eval" -m "Verified: nothing, a local throwaway commit"
  for db in corpus operations; do
    (cd "$BRAIN" && CI=true "$WRANGLER" d1 migrations apply "useful-brain-$db-development" --local --persist-to "$STATE" -c workers/brain/wrangler.jsonc)
  done
  git -C "$ROOT" rev-parse HEAD > "$WORK/feature"
}

stop_brain() {
  pkill -P "$1" 2>/dev/null || true
  kill "$1" 2>/dev/null || true
  wait "$1" 2>/dev/null || true
}

run() { # run <label> [harness flags]
  local label=$1 pid status=0 started; shift
  local flags=("$@")
  [ -e "$OUT/$label" ] && { echo "$label is done"; return; }
  # Workers AI allows 20 calls a minute per account, so two evals at once fail each other.
  if pgrep -f "live-brightwell-eval.ts" > /dev/null; then echo "another live eval is running" >&2; exit 3; fi
  if lsof -ti "tcp:$PORT" > /dev/null 2>&1; then echo "port $PORT is in use" >&2; exit 1; fi
  if [ -e "$OUT/$label.stopped" ]; then
    mkdir -p "$(dirname "$LIVE")"; rm -rf "$LIVE"; mv "$OUT/$label.stopped" "$LIVE"; flags+=(--resume)
  fi
  (cd "$BRAIN" && exec "$WRANGLER" dev --config workers/brain/wrangler.jsonc --port "$PORT" --ip 127.0.0.1 --persist-to "$STATE") >> "$OUT/$label.brain.txt" 2>&1 &
  pid=$!
  trap "stop_brain $pid" EXIT
  until curl -sf "http://127.0.0.1:$PORT/health" > /dev/null 2>&1; do
    kill -0 "$pid" 2>/dev/null || { echo "the Brain stopped before it was healthy: $OUT/$label.brain.txt" >&2; exit 1; }
    sleep 2
  done
  started=$(date -u +%FT%TZ)
  (cd "$KEY" && "$JITI" src/lib/eval/live-brightwell-eval.ts --live "http://127.0.0.1:$PORT" --effort high --pace 10 \
    ${flags[@]+"${flags[@]}"}) > "$OUT/$label.stdout.json" 2> "$OUT/$label.stderr.txt" || status=$?
  trap - EXIT
  stop_brain "$pid"
  if [ "$status" -ne 0 ]; then
    if [ -e "$LIVE" ]; then mv "$LIVE" "$OUT/$label.stopped"; fi
    echo "$label started=$started ended=$(date -u +%FT%TZ) STOPPED: $(tail -1 "$OUT/$label.stderr.txt")" | tee -a "$OUT/runs.txt" >&2
    exit "$status"
  fi
  echo "$label brain=$(git -C "$ROOT" rev-parse --short "$(cat "$WORK/feature")") key=$KEY_SHA started=$started ended=$(date -u +%FT%TZ) finished" | tee -a "$OUT/runs.txt"
  mkdir "$OUT/$label"
  { grep -oE "(TRACE|COVERRAW) \{.*" "$OUT/$label.brain.txt" || true; } > "$OUT/$label/trace.txt"
  find "$LIVE" -name '*.json' ! -name 'live-checkpoint*' -exec cp {} "$OUT/$label/" \;
  rm -r "$LIVE"
}

case "$*" in
  tuning) prepare; run tuning-1 --questions content/brightwell/tuning-questions.json ;;
  "locked 1" | "locked 2") prepare; run "locked-$2" ;;
  clean)
    for side in key brain; do git -C "$ROOT" worktree remove --force "$WORK/$side" 2>/dev/null || true; done
    rm -rf "$STATE" "$WORK/feature" ;;
  *) echo "usage: run.sh tuning | locked 1 | locked 2 | clean" >&2; exit 2 ;;
esac
