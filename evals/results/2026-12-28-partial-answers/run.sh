#!/usr/bin/env bash
# Runs the gate of evals/system-evals/2026-12-28-partial-answers.md, one step at a time, from any directory.
# Usage: run.sh prepare | traps | tuning | locked | clean
# Two Brains take turns on port 8789, each from its own checkout inside this one (so it uses this node_modules) with
# trace.patch applied. They share one local D1 state, so the corpus is seeded once. The harness always runs from here.
set -euo pipefail
HERE="$(cd "$(dirname "$0")" && pwd)"
ROOT="$(git -C "$HERE" rev-parse --show-toplevel)"
WORK="$ROOT/verify/partial-answers"; STATE="$WORK/state"; OUT="$WORK/out"
WRANGLER="$ROOT/node_modules/.bin/wrangler"
MAIN_SHA=c47fcad9
cd "$ROOT"

prepare() {
  mkdir -p "$OUT"
  for side in main branch; do
    ref=$MAIN_SHA; [ "$side" = branch ] && ref=HEAD
    if [ -d "$WORK/brain-$side" ]; then
      [ "$(git -C "$WORK/brain-$side" rev-parse HEAD)" = "$(git rev-parse "$ref")" ] && continue
      echo "the $side Brain is an older commit: run 'run.sh clean' and move $OUT away first" >&2; exit 1
    fi
    git worktree add -q --detach "$WORK/brain-$side" "$ref"
    git -C "$WORK/brain-$side" apply "$HERE/trace.patch"
    echo "$side Brain: $(git -C "$WORK/brain-$side" rev-parse --short HEAD)" | tee -a "$OUT/runs.txt"
  done
}

stop_brain() {
  pkill -P "$1" 2>/dev/null || true
  kill "$1" 2>/dev/null || true
  wait "$1" 2>/dev/null || true
  lsof -ti tcp:8789 | xargs kill 2>/dev/null || true
  for _ in $(seq 1 30); do lsof -ti tcp:8789 > /dev/null 2>&1 || return 0; sleep 1; done
  echo "port 8789 is still in use" >&2; exit 1
}

# run <main|branch> <partial|two|tuning|locked> <n>
run() {
  local side=$1 set=$2 label="$1-$2-$3" questions=()
  case "$set" in
    partial) questions=(--questions content/brightwell/tuning-partial-questions.json) ;;
    two) questions=(--questions content/brightwell/tuning-two-document-questions.json) ;;
    tuning) questions=(--questions content/brightwell/tuning-questions.json) ;;
  esac
  [ -e "$OUT/$label" ] && { echo "$label is done, skipping"; return; }
  if lsof -ti tcp:8789 > /dev/null 2>&1; then echo "port 8789 is in use" >&2; exit 1; fi
  echo "=== $label $(date -u +%FT%TZ)"
  rm -rf eval-output/brightwell
  (cd "$WORK/brain-$side" && exec "$WRANGLER" dev --config workers/brain/wrangler.jsonc --port 8789 --ip 127.0.0.1 \
    --persist-to "$STATE") > "$OUT/$label.brain.txt" 2>&1 &
  local pid=$! status=0 started
  trap 'stop_brain '"$pid" EXIT
  for _ in $(seq 1 60); do curl -sf http://127.0.0.1:8789/health > /dev/null 2>&1 && break; sleep 2; done
  curl -sf http://127.0.0.1:8789/health > /dev/null
  started=$(date -u +%FT%TZ)
  npx jiti src/lib/eval/live-brightwell-eval.ts --live http://127.0.0.1:8789 ${questions[@]+"${questions[@]}"} \
    > "$OUT/$label.stdout.json" 2> "$OUT/$label.stderr.log" || status=$?
  echo "$label started=$started ended=$(date -u +%FT%TZ) exit=$status" | tee -a "$OUT/runs.txt"
  trap - EXIT
  stop_brain "$pid"
  [ "$status" -eq 0 ] || { tail -5 "$OUT/$label.stderr.log" >&2; exit "$status"; }
  mkdir "$OUT/$label"
  { grep -oE "(TRACE|COVERRAW) \{.*" "$OUT/$label.brain.txt" || true; } > "$OUT/$label/trace.txt"
  find eval-output/brightwell -name '*.json' ! -name 'live-checkpoint*' -exec cp {} "$OUT/$label/" \;
}

migrate() {
  [ -f "$STATE/migrated" ] && return
  for db in corpus operations; do
    (cd "$WORK/brain-main" && CI=true "$WRANGLER" d1 migrations apply "useful-brain-$db-development" --local \
      --persist-to "$STATE" -c workers/brain/wrangler.jsonc)
  done
  touch "$STATE/migrated"
}

case "${1:-}" in
  prepare) prepare ;;
  traps) prepare; migrate; for n in 1 2; do run branch partial $n; run main partial $n; done; run branch partial 3 ;;
  tuning) prepare; migrate; run branch two 1; run main two 1; run branch two 2; run branch tuning 1 ;;
  locked) prepare; migrate; for n in 1 2; do run main locked $n; run branch locked $n; done ;;
  clean)
    for side in main branch; do git worktree remove --force "$WORK/brain-$side" 2>/dev/null || true; done
    rm -rf "$STATE" ;;
  *) echo "usage: run.sh prepare | traps | tuning | locked | clean" >&2; exit 2 ;;
esac
