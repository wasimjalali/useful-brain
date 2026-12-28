#!/usr/bin/env bash
# Runs Brightwell question sets on one Brain and one persisted state, one after another.
# Usage: run-battery.sh <state dir> <out root> <effort>:<set>:<label> [...]
#   effort: high, low or none. set: tuning, two-doc, locked or follow-up.
#   PACE=<seconds between turn starts, default 10>. RESUME=1 continues the first label from its checkpoint.
# A state dir that doesn't exist yet is created and migrated, and the first run seeds Brightwell into it.
set -euo pipefail
STATE="$1"; OUT="$2"; shift 2
PACE="${PACE:-10}"; RESUME="${RESUME:-}"
cd "$(git rev-parse --show-toplevel)"
LIVE=eval-output/brightwell
mkdir -p "$OUT" eval-output
if [ -n "$(find "$LIVE" -type f 2>/dev/null)" ]; then echo "$LIVE holds another run's results: move them away first" >&2; exit 1; fi
# The unit tests leave empty folders here.
if [ -d "$LIVE" ]; then find "$LIVE" -depth -type d -empty -delete; fi
if lsof -ti tcp:8789 > /dev/null 2>&1; then echo "port 8789 is in use" >&2; exit 1; fi
if [ ! -d "$STATE" ]; then
  for db in corpus operations; do
    CI=true npx wrangler d1 migrations apply "useful-brain-$db-development" --local --persist-to "$STATE" -c workers/brain/wrangler.jsonc
  done
fi
npx wrangler dev --config workers/brain/wrangler.jsonc --port 8789 --ip 127.0.0.1 --persist-to "$STATE" >> "$OUT/brain.log" 2>&1 &
WPID=$!
trap 'pkill -P "$WPID" 2>/dev/null || true; kill "$WPID" 2>/dev/null || true; wait "$WPID" 2>/dev/null || true' EXIT
until curl -sf http://127.0.0.1:8789/health > /dev/null 2>&1; do
  kill -0 "$WPID" 2>/dev/null || { echo "the Brain stopped before it was healthy, see $OUT/brain.log" >&2; exit 1; }
  sleep 2
done
for run in "$@"; do
  IFS=: read -r effort set label <<< "$run"
  harness=live-brightwell-eval.ts; flags=()
  case "$set" in
    tuning) flags=(--questions content/brightwell/tuning-questions.json) ;;
    two-doc) flags=(--questions content/brightwell/tuning-two-document-questions.json) ;;
    locked) ;;
    follow-up) harness=live-follow-up-eval.ts ;;
    *) echo "unknown set $set in $run" >&2; exit 2 ;;
  esac
  if [ -n "$RESUME" ]; then
    mv "$OUT/$label" "$LIVE"; flags+=(--resume); RESUME=""
  elif [ -e "$OUT/$label" ]; then
    echo "$OUT/$label already has results: pick another label, or RESUME=1" >&2; exit 1
  fi
  started=$(date -u +%FT%TZ)
  status=0
  npx jiti "src/lib/eval/$harness" --live http://127.0.0.1:8789 --effort "$effort" --pace "$PACE" ${flags[@]+"${flags[@]}"} \
    > "$OUT/$label.stdout.json" 2>> "$OUT/$label.stderr.log" || status=$?
  echo "$label effort=$effort set=$set pace=$PACE started=$started ended=$(date -u +%FT%TZ) exit=$status load=$(sysctl -n vm.loadavg | tr -d '{}' | xargs)" | tee -a "$OUT/runs.txt"
  if [ -e "$LIVE" ]; then mv "$LIVE" "$OUT/$label"; fi
  if [ "$status" -ne 0 ]; then tail -3 "$OUT/$label.stderr.log" >&2; exit "$status"; fi
done
