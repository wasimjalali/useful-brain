#!/usr/bin/env bash
# Runs the Brightwell battery once per given label on one persisted Brain state.
# Usage: run-battery.sh <state dir> <out root> <label> [<label> ...]  (QUESTIONS=<file> for a tuning set)
set -euo pipefail
STATE="$1"; OUT="$2"; shift 2
cd "$(git rev-parse --show-toplevel)"
mkdir -p "$OUT"
if [ ! -d "$STATE" ]; then
  CI=true npx wrangler d1 migrations apply useful-brain-corpus-development --local --persist-to "$STATE" -c workers/brain/wrangler.jsonc
  CI=true npx wrangler d1 migrations apply useful-brain-operations-development --local --persist-to "$STATE" -c workers/brain/wrangler.jsonc
fi
for label in "$@"; do
  if lsof -ti tcp:8789 > /dev/null 2>&1; then echo "port 8789 is in use" >&2; exit 1; fi
  echo "=== $label $(date -u +%FT%TZ)"
  npx wrangler dev --config workers/brain/wrangler.jsonc --port 8789 --ip 127.0.0.1 \
    --persist-to "$STATE" > "$OUT/$label.brain.txt" 2>&1 &
  WPID=$!
  for _ in $(seq 1 90); do
    curl -sf http://127.0.0.1:8789/health > /dev/null 2>&1 && break
    sleep 2
  done
  curl -sf http://127.0.0.1:8789/health > /dev/null
  rm -rf eval-output/brightwell
  started=$(date -u +%FT%TZ)
  set +e
  npx jiti src/lib/eval/live-brightwell-eval.ts --live http://127.0.0.1:8789 ${QUESTIONS:+--questions "$QUESTIONS"} > "$OUT/$label.stdout.json" 2> "$OUT/$label.stderr.log"
  status=$?
  set -e
  ended=$(date -u +%FT%TZ)
  echo "$label started=$started ended=$ended exit=$status load=$(sysctl -n vm.loadavg | tr -d '{}' | xargs)" | tee -a "$OUT/runs.txt"
  mkdir -p "$OUT/$label"; { grep -oE "(TRACE|COVERRAW) \{.*" "$OUT/$label.brain.txt" || true; } > "$OUT/$label/trace.txt"
  cp -R eval-output/brightwell/. "$OUT/$label/" 2>/dev/null || true
  pkill -P "$WPID" 2>/dev/null || true
  kill "$WPID" 2>/dev/null || true
  wait "$WPID" 2>/dev/null || true
  # Leave nothing listening on the port before the next Brain starts.
  lsof -ti tcp:8789 | xargs kill 2>/dev/null || true
  for _ in $(seq 1 30); do lsof -ti tcp:8789 > /dev/null 2>&1 || break; sleep 1; done
  [ "$status" -eq 0 ] || exit "$status"
done
