#!/usr/bin/env bash
# Runs the gate of evals/system-evals/2026-12-28-partial-answers.md, from any directory.
# Usage: run.sh prepare | tuning 1 | tuning 2 | locked 1 | locked 2 | clean
#
# Two Brains take turns on port 8789, each from its own checkout inside this one (so both use this node_modules):
#   base    PR #403 at BASE_SHA: the 1214 model id, effort high, and failed model calls reported
#   branch2 the same commit merged into this branch, locally only (merge-1214.patch resolves its two conflicts)
# The runs named "branch" are the first round, from before the repeat rule was removed. They ran at 580393e2, where this
# script also has their steps. base-two-1 is from that round too and is used again.
# Both have trace.patch committed, so the harness, which always runs from the branch checkout, reports a clean tree.
# They share one local D1 state, so the corpus is seeded once.
#
# The harness stops on a turn with a failed model call, unscored. Run the same command again to resume that run; runs
# that finished are skipped. Every stop stays in runs.txt, and summarize.py prints it.
set -euo pipefail
HERE="$(cd "$(dirname "$0")" && pwd)"
ROOT="$(git -C "$HERE" rev-parse --show-toplevel)"
WORK="$ROOT/verify/partial-answers"; STATE="$WORK/state"; OUT="$WORK/out"; LIVE="$WORK/brain-branch2/eval-output/brightwell"
WRANGLER="${WRANGLER:-$ROOT/node_modules/.bin/wrangler}"; JITI="${JITI:-$ROOT/node_modules/.bin/jiti}"
BASE_SHA=eec19c97
cd "$ROOT"

commit_trace() {
  git -C "$1" apply --index "$HERE/trace.patch"
  git -C "$1" commit -q -m "test: log drafts and coverage replies for a local eval" -m "Verified: nothing, a local throwaway commit"
}

prepare() {
  mkdir -p "$OUT" "$STATE"
  if [ -f "$WORK/feature" ]; then
    git diff --quiet "$(cat "$WORK/feature")" HEAD -- src workers content && return
    echo "src, workers or content changed since the Brains were made: run 'run.sh clean', and name the new runs differently from the ones in $OUT" >&2; exit 1
  fi
  git worktree add -q --detach "$WORK/brain-base" "$BASE_SHA"
  commit_trace "$WORK/brain-base"
  git worktree add -q --detach "$WORK/brain-branch2" HEAD
  (
    cd "$WORK/brain-branch2"
    git merge -q --no-ff --no-commit "$BASE_SHA" > /dev/null 2>&1 || true
    [ "$(git diff --name-only --diff-filter=U | xargs)" = "evals/README.md src/lib/brain/execute-turn.ts" ] ||
      { echo "the merge has other conflicts than merge-1214.patch resolves" >&2; exit 1; }
    git checkout -q HEAD -- evals/README.md src/lib/brain/execute-turn.ts
    git apply --index "$HERE/merge-1214.patch"
    git commit -q -m "merge: PR #403 for a local eval" -m "Verified: nothing, a local throwaway merge"
  )
  commit_trace "$WORK/brain-branch2"
  git rev-parse HEAD > "$WORK/feature"
  echo "base=$BASE_SHA branch2=$(git rev-parse --short HEAD)+$BASE_SHA" | tee -a "$OUT/runs.txt"
}

migrate() {
  [ -f "$STATE/migrated" ] && return
  for db in corpus operations; do
    (cd "$WORK/brain-base" && CI=true "$WRANGLER" d1 migrations apply "useful-brain-$db-development" --local \
      --persist-to "$STATE" -c workers/brain/wrangler.jsonc)
  done
  touch "$STATE/migrated"
}

stop_brain() {
  pkill -P "$1" 2>/dev/null || true
  kill "$1" 2>/dev/null || true
  wait "$1" 2>/dev/null || true
  for _ in $(seq 1 30); do lsof -ti tcp:8789 > /dev/null 2>&1 || return 0; sleep 1; done
  echo "port 8789 is still in use" >&2; exit 1
}

# run <base|branch2> <two|tuning|locked> <n>
run() {
  local side=$1 set=$2 label="$1-$2-$3" flags=() pace=10 status=0 pid started
  # Workers AI allows 20 requests a minute. A turn makes about 3, but up to 7 on questions with several parts.
  case "$set" in
    two) pace=20; flags=(--questions content/brightwell/tuning-two-document-questions.json) ;;
    tuning) flags=(--questions content/brightwell/tuning-questions.json) ;;
  esac
  [ -e "$OUT/$label" ] && { echo "$label is done, skipping"; return; }
  if lsof -ti tcp:8789 > /dev/null 2>&1; then echo "port 8789 is in use" >&2; exit 1; fi
  # A run the lock killed left its checkpoint in place.
  if [ -e "$LIVE" ]; then mv "$LIVE" "$OUT/$(cat "$OUT/running").stopped"; fi
  echo "$label" > "$OUT/running"
  if [ -e "$OUT/$label.stopped" ]; then
    mkdir -p "$(dirname "$LIVE")"; mv "$OUT/$label.stopped" "$LIVE"; flags+=(--resume)
  fi
  echo "=== $label pace=$pace ${flags[*]-}"
  (cd "$WORK/brain-$side" && exec "$WRANGLER" dev --config workers/brain/wrangler.jsonc --port 8789 --ip 127.0.0.1 \
    --persist-to "$STATE") >> "$OUT/$label.brain.txt" 2>&1 &
  pid=$!
  trap "stop_brain $pid" EXIT
  until curl -sf http://127.0.0.1:8789/health > /dev/null 2>&1; do
    kill -0 "$pid" 2>/dev/null || { echo "the Brain stopped before it was healthy: $OUT/$label.brain.txt" >&2; exit 1; }
    sleep 2
  done
  started=$(date -u +%FT%TZ)
  (cd "$WORK/brain-branch2" && "$JITI" src/lib/eval/live-brightwell-eval.ts --live http://127.0.0.1:8789 --effort high \
    --pace "$pace" ${flags[@]+"${flags[@]}"}) > "$OUT/$label.stdout.json" 2> "$OUT/$label.stderr.txt" || status=$?
  trap - EXIT
  stop_brain "$pid"
  if [ "$status" -ne 0 ]; then
    if [ -e "$LIVE" ]; then mv "$LIVE" "$OUT/$label.stopped"; fi
    echo "$label pace=$pace started=$started ended=$(date -u +%FT%TZ) STOPPED: $(tail -1 "$OUT/$label.stderr.txt")" | tee -a "$OUT/runs.txt" >&2
    exit "$status"
  fi
  echo "$label pace=$pace started=$started ended=$(date -u +%FT%TZ) finished" | tee -a "$OUT/runs.txt"
  { grep -oE "(TRACE|COVERRAW) \{.*" "$OUT/$label.brain.txt" || true; } > "$OUT/$label.trace.txt"
  mkdir "$OUT/$label"
  mv "$OUT/$label.trace.txt" "$OUT/$label/trace.txt"
  find "$LIVE" -name '*.json' ! -name 'live-checkpoint*' -exec cp {} "$OUT/$label/" \;
  rm -r "$LIVE"
}

case "$*" in
  prepare) prepare ;;
  "tuning 1") prepare; migrate; run branch2 two 1 ;;
  "tuning 2") prepare; migrate; run branch2 two 2; run branch2 tuning 1 ;;
  "locked 1" | "locked 2") prepare; migrate; run base locked "$2"; run branch2 locked "$2" ;;
  clean)
    for side in base branch2; do git worktree remove --force "$WORK/brain-$side" 2>/dev/null || true; done
    rm -rf "$STATE" "$WORK/feature" ;;
  *) echo "usage: run.sh prepare | tuning 1 | tuning 2 | locked 1 | locked 2 | clean" >&2; exit 2 ;;
esac
